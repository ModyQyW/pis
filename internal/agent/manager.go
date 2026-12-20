package agent

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"pis/internal/guard"
	"pis/internal/sandbox"
	"pis/internal/sessions"
	"pis/internal/settings"
	"pis/internal/shellpath"
)

type session struct {
	info       SessionInfo
	proc       *process
	rootsFile  string
	toolsToken string
	settledSeq uint64
	// runCost and runTokens accumulate the current run's reported usage.
	// They reset on agent_start and are written to the usage ledger on
	// agent_settled.
	runCost   float64
	runTokens int
	// capHit stops one abort per run when the spend cap is crossed.
	capHit bool
	// roles holds repository role overrides for this session. Nil uses the
	// manager's user roles.
	roles map[string]settings.Role
}

// Manager owns one pi RPC process per open session.
type Manager struct {
	mu              sync.Mutex
	sessions        map[string]*session
	executable      string
	bridgePath      string
	planDir         string
	guardPolicy     string
	permissionRules string
	grantsPath      string
	sandbox         bool
	roles           map[string]settings.Role
	spendCap        float64
	usagePath       string
	memoryPath      string
	memoryEnabled   bool
	agentsURL       string
	agentsToken     string
	toolsURL        string
	toolsToken      string
	webSearch       bool
	features        RuntimeFeatures
	sessionResolver func(cwd string, trusted bool, detected []guard.GuardPackage) SessionSettings
	emit            func(Event)
	coalesce        *coalescer
	usageMu         sync.Mutex
}

// RuntimeFeatures carries settings that the bridge reads when a session starts.
// Model values are JSON objects with provider, model, and thinking fields.
type RuntimeFeatures struct {
	PrewalkTarget       string
	PrewalkEnabled      bool
	PrewalkInto         string
	PrewalkExternal     bool
	RoleModels          string
	Advisor             string
	CompactionThreshold int
	CompactionMidTurn   bool
	StreamRules         string
	ComputerDisabled    bool
	BrowserDisabled     bool
}

// SessionSettings carries settings that depend on the session workspace and
// trust state. The manager asks the resolver when a session starts.
type SessionSettings struct {
	Features      RuntimeFeatures
	MemoryEnabled bool
	GuardPolicy   string
}

// SetSessionSettingsResolver installs a resolver for settings that depend on
// the session workspace and trust state. It overrides the snapshot values from
// SetFeatures, SetMemory, and the base guard policy for new sessions.
func SetSessionSettingsResolver(m *Manager, fn func(cwd string, trusted bool, detected []guard.GuardPackage) SessionSettings) {
	m.mu.Lock()
	m.sessionResolver = fn
	m.mu.Unlock()
}

// SetFeatures replaces the bridge feature configuration for new sessions.
// It is a package function so the bound Manager does not expose it to the page.
func SetFeatures(m *Manager, f RuntimeFeatures) {
	m.mu.Lock()
	m.features = f
	m.mu.Unlock()
}

// SessionLogs returns the stderr tail of each live session. Diagnostics uses
// it; it is not an IPC method on the bound Manager.
func SessionLogs(m *Manager) map[string]string {
	if m == nil {
		return map[string]string{}
	}
	type entry struct {
		id   string
		proc *process
	}
	m.mu.Lock()
	list := make([]entry, 0, len(m.sessions))
	for id, s := range m.sessions {
		if s.proc != nil {
			list = append(list, entry{id: id, proc: s.proc})
		}
	}
	m.mu.Unlock()
	out := map[string]string{}
	for _, item := range list {
		if tail := item.proc.StderrTail(); tail != "" {
			out[item.id] = tail
		}
	}
	return out
}

// NewManager creates a manager. emit receives every UI event, including
// coalesced deltas and extension UI requests.
func NewManager(emit func(Event)) *Manager {
	m := &Manager{
		sessions: map[string]*session{},
		emit:     emit,
	}
	m.coalesce = newCoalescer(emit)
	return m
}

// SetGuardPolicy sets the bridge approval policy for new sessions.
func (m *Manager) SetGuardPolicy(policy string) {
	switch policy {
	case "smart", "ask", "allow", "off":
	default:
		policy = "off"
	}
	m.mu.Lock()
	m.guardPolicy = policy
	m.mu.Unlock()
}

// SetBridgePath sets the bundled extension loaded into every new session.
func (m *Manager) SetBridgePath(path string) {
	m.mu.Lock()
	m.bridgePath = path
	m.mu.Unlock()
}

// SetPlanDir sets where plan mode keeps its draft, one file per session.
// It stays outside the project so a plan never becomes a project file.
func (m *Manager) SetPlanDir(dir string) {
	m.mu.Lock()
	m.planDir = dir
	m.mu.Unlock()
}

// SetPermissionRules sets the one-rule-per-line text for new sessions.
// Existing sessions keep the rules they started with.
func (m *Manager) SetPermissionRules(rules string) {
	m.mu.Lock()
	m.permissionRules = rules
	m.mu.Unlock()
}

// SetGrantsPath sets the file the bridge appends to when the user chooses
// "Always allow".
func (m *Manager) SetGrantsPath(path string) {
	m.mu.Lock()
	m.grantsPath = path
	m.mu.Unlock()
}

// SetSandbox confines new pi processes to their project folder.
func (m *Manager) SetSandbox(on bool) {
	m.mu.Lock()
	m.sandbox = on
	m.mu.Unlock()
}

// SetRoles replaces the model roles used for new sessions and ApplyRole.
func (m *Manager) SetRoles(roles map[string]settings.Role) {
	copied := make(map[string]settings.Role, len(roles))
	for id, role := range roles {
		role.Fallbacks = append([]settings.ModelChoice(nil), role.Fallbacks...)
		copied[id] = role
	}
	m.mu.Lock()
	m.roles = copied
	m.mu.Unlock()
}

// SetSpendCap sets the per-run cost limit in USD. Zero disables it.
func (m *Manager) SetSpendCap(cap float64) {
	if cap < 0 {
		cap = 0
	}
	m.mu.Lock()
	m.spendCap = cap
	m.mu.Unlock()
}

// SetUsagePath sets the JSONL ledger that records settled run costs.
func (m *Manager) SetUsagePath(path string) {
	m.mu.Lock()
	m.usagePath = path
	m.mu.Unlock()
}

// SetMemory configures the bridge's local memory store for new sessions.
func (m *Manager) SetMemory(path string, enabled bool) {
	m.mu.Lock()
	m.memoryPath = path
	m.memoryEnabled = enabled
	m.mu.Unlock()
}

// SetToolsBridge sets the loopback endpoint the bridge uses for web reads and
// document text. It is a package function so the bound Manager does not expose
// the endpoint to the page. The endpoint uses a random token per app process.
func SetToolsBridge(m *Manager, url, token string) {
	m.mu.Lock()
	m.toolsURL = url
	m.toolsToken = token
	m.mu.Unlock()
}

// SetWebSearch enables the opt-in pis_web_search bridge tool for new sessions.
// It is a package function so the bound Manager does not expose the switch.
func SetWebSearch(m *Manager, on bool) {
	m.mu.Lock()
	m.webSearch = on
	m.mu.Unlock()
}

// WebSearchEnabled reports whether new sessions can use pis_web_search.
func WebSearchEnabled(m *Manager) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.webSearch
}

// SetAgentsBridge gives the bridge the loopback endpoint for subagents.
func (m *Manager) SetAgentsBridge(url, token string) {
	m.mu.Lock()
	m.agentsURL = url
	m.agentsToken = token
	m.mu.Unlock()
}

// SetExecutable sets the pi binary used for new sessions.
func (m *Manager) SetExecutable(path string) {
	m.mu.Lock()
	m.executable = path
	m.mu.Unlock()
}

// confine wraps pi in the OS sandbox. Writes are allowed in the project, pi's
// configuration and sessions, the plan file, and temp storage; reads stay open.
func (m *Manager) confine(on bool, exe string, args []string, cwd string, trusted bool, planFile string, roots []string) (string, []string, func(), error) {
	if !on {
		return exe, args, func() {}, nil
	}
	agentDir := sessions.AgentDir()
	dirs := []string{}
	if agentDir != "" {
		dirs = append(dirs, filepath.Join(agentDir, "sessions"))
	}
	for _, dir := range sessions.SessionDirs(cwd, trusted) {
		dirs = append(dirs, dir)
	}
	return sandbox.Wrap(exe, args, sandbox.Writes{
		Project:     cwd,
		ExtraRoots:  roots,
		AgentDir:    agentDir,
		SessionDirs: dirs,
		PlanFile:    planFile,
	})
}

// Executable returns the configured binary, or resolves pi from PATH.
func (m *Manager) Executable() string {
	m.mu.Lock()
	path := m.executable
	m.mu.Unlock()
	if path != "" {
		return path
	}
	if p, err := exec.LookPath("pi"); err == nil {
		return p
	}
	return ""
}

// Shutdown closes every session.
func (m *Manager) Shutdown() {
	m.mu.Lock()
	procs := make([]*process, 0, len(m.sessions))
	for _, s := range m.sessions {
		if s.proc != nil {
			procs = append(procs, s.proc)
		}
	}
	m.sessions = map[string]*session{}
	m.mu.Unlock()
	for _, proc := range procs {
		proc.close()
	}
	m.coalesce.Close()
}

// Start opens a pi session and waits until its state is readable.
func boolFlag(v bool) string {
	if v {
		return "1"
	}
	return "0"
}

func (m *Manager) Start(ctx context.Context, req StartRequest) (SessionInfo, error) {
	shellpath.Apply()
	exe := m.Executable()
	if exe == "" {
		return SessionInfo{}, errors.New("pi was not found; set its path in Settings")
	}
	cwd := strings.TrimSpace(req.Cwd)
	path := strings.TrimSpace(req.Path)
	if path != "" {
		abs, err := filepath.Abs(path)
		if err != nil {
			return SessionInfo{}, err
		}
		path = abs
		if _, err := os.Stat(path); err != nil {
			return SessionInfo{}, fmt.Errorf("session file: %w", err)
		}
		if cwd == "" {
			cwd = readSessionCwd(path)
		}
	}
	if cwd == "" {
		return SessionInfo{}, errors.New("a working directory is required")
	}
	absCwd, err := filepath.Abs(cwd)
	if err != nil {
		return SessionInfo{}, err
	}
	info, err := os.Stat(absCwd)
	if err != nil || !info.IsDir() {
		return SessionInfo{}, fmt.Errorf("%s is not a directory", absCwd)
	}
	cwd = absCwd

	id := strings.TrimSpace(req.ID)
	if path == "" {
		if id == "" {
			id = newID()
		}
		if !validSessionID(id) {
			return SessionInfo{}, fmt.Errorf("invalid session id %q", id)
		}
	} else {
		id = newID()
	}

	args := []string{"--mode", "rpc"}
	if path != "" {
		args = append(args, "--session", path)
	} else {
		args = append(args, "--session-id", id)
		if req.Name != "" {
			args = append(args, "--name", req.Name)
		}
	}
	if req.Trusted {
		args = append(args, "--approve")
	}
	if req.SystemPrompt != "" {
		args = append(args, "--append-system-prompt", req.SystemPrompt)
	}
	if len(req.Tools) > 0 {
		args = append(args, "--tools", strings.Join(req.Tools, ","))
	}
	if req.Model != nil && req.Model.Provider != "" && req.Model.Model != "" {
		args = append(args, "--model", req.Model.Provider+"/"+req.Model.Model)
		if req.Model.Thinking != "" {
			args = append(args, "--thinking", req.Model.Thinking)
		}
	}
	bridgePath := req.BridgePath
	m.mu.Lock()
	if bridgePath == "" {
		bridgePath = m.bridgePath
	}
	guardPolicy := m.guardPolicy
	permissionRules := m.permissionRules
	grantsPath := m.grantsPath
	planDir := m.planDir
	confined := m.sandbox
	memoryPath := m.memoryPath
	memoryEnabled := m.memoryEnabled
	agentsURL := m.agentsURL
	agentsToken := m.agentsToken
	toolsURL := m.toolsURL
	toolsToken := newToolsToken()
	webSearch := m.webSearch
	features := m.features
	resolver := m.sessionResolver
	roles := cloneRoles(m.roles)
	m.mu.Unlock()
	detected := guard.Detected(sessions.AgentDir(), cwd, req.Trusted)
	if resolver != nil {
		resolved := resolver(cwd, req.Trusted, detected)
		features = resolved.Features
		memoryEnabled = resolved.MemoryEnabled
		if resolved.GuardPolicy != "" {
			guardPolicy = resolved.GuardPolicy
		}
	}
	guardPolicy, permissionRules, confined, repoRoots := applyRepoConfig(
		cwd, req.Trusted, guardPolicy, permissionRules, confined, detected,
	)
	var sessionRoles map[string]settings.Role
	if req.Trusted {
		if repo, exists, _ := settings.LoadRepo(cwd); exists {
			if repo.Roles != nil {
				merged := cloneRoles(roles)
				for id, role := range repo.Roles {
					merged[id] = role
				}
				roles = merged
				sessionRoles = merged
			}
			features = applyRepoFeatures(features, repo, roles)
		}
	}
	if req.GuardPolicy == "off" || req.GuardPolicy == "smart" || req.GuardPolicy == "ask" || req.GuardPolicy == "allow" {
		guardPolicy = req.GuardPolicy
	}
	roots := mergeRoots(cwd, repoRoots)
	rootsFile := m.rootsPath(id)
	if guardPolicy == "" {
		guardPolicy = "off"
	}
	if bridgePath == "" && guardPolicy != "off" {
		return SessionInfo{}, errors.New("the bundled bridge extension is not available; check the app data directory and restart PiS")
	}
	if bridgePath != "" {
		args = append(args, "-e", bridgePath)
	}
	planFile := filepath.Join(os.TempDir(), "pis-plan-"+id+".md")
	if planDir != "" {
		if err := os.MkdirAll(planDir, 0o700); err == nil {
			planFile = filepath.Join(planDir, id+".md")
		}
	}
	memoryFlag := "0"
	if memoryEnabled {
		memoryFlag = "1"
	}
	env := append(os.Environ(),
		"PIS=1",
		"PIS_SESSION_ID="+id,
		"PIS_GUARD="+guardPolicy,
		"PIS_RULES="+permissionRules,
		"PIS_GRANTS_FILE="+grantsPath,
		"PIS_WORKSPACE="+cwd,
		"PIS_PLAN_FILE="+planFile,
		"PIS_MEMORY="+memoryFlag,
		"PIS_MEMORY_FILE="+memoryPath,
		"PIS_AGENTS_URL="+agentsURL,
		"PIS_AGENTS_TOKEN="+agentsToken,
		"PIS_TOOLS_URL="+toolsURL,
		"PIS_TOOLS_TOKEN="+toolsToken,
		"PIS_ENFORCE_RULES="+boolFlag(req.EnforceRules),
		"PIS_WEB_SEARCH="+boolFlag(webSearch),
		"PIS_PARENT_SESSION="+req.Parent,
		"PIS_AGENT="+req.Agent,
		"PIS_PREWALK_TARGET="+features.PrewalkTarget,
		"PIS_ROLE_MODELS="+features.RoleModels,
		"PIS_ADVISOR="+features.Advisor,
		"PIS_COMPUTER_CONTROL="+boolFlag(!features.ComputerDisabled),
		"PIS_BROWSER_CONTROL="+boolFlag(!features.BrowserDisabled),
		"PIS_COMPACT_THRESHOLD="+strconv.Itoa(features.CompactionThreshold),
		"PIS_COMPACT_MIDTURN="+boolFlag(features.CompactionMidTurn),
		"PIS_STREAM_RULES="+features.StreamRules,
		"PIS_ROOTS_FILE="+rootsFile,
	)

	s := &session{rootsFile: rootsFile, toolsToken: toolsToken, roles: sessionRoles, info: SessionInfo{
		ID:          id,
		PiSessionID: id,
		File:        path,
		Cwd:         cwd,
		Name:        req.Name,
		StartedAt:   time.Now(),
		Internal:    req.Internal,
		Parent:      req.Parent,
		Agent:       req.Agent,
		Roots:       roots,
		Sandboxed:   confined,
	}}
	m.mu.Lock()
	if path != "" {
		for _, existing := range m.sessions {
			if sameFile(existing.info.File, path) {
				if existing.proc == nil {
					m.mu.Unlock()
					return SessionInfo{}, errors.New("session is already starting")
				}
				info := existing.info
				m.mu.Unlock()
				return info, nil
			}
		}
	}
	if existing := m.sessions[id]; existing != nil {
		m.mu.Unlock()
		return SessionInfo{}, fmt.Errorf("session id %q is already in use", id)
	}
	if err := writeRootsFile(rootsFile, roots); err != nil {
		m.mu.Unlock()
		return SessionInfo{}, err
	}
	m.sessions[id] = s
	m.mu.Unlock()
	exe, args, cleanup, err := m.confine(confined, exe, args, cwd, req.Trusted, planFile, roots)
	if err != nil {
		m.mu.Lock()
		owned := m.sessions[id] == s
		if owned {
			delete(m.sessions, id)
		}
		m.mu.Unlock()
		if owned {
			_ = os.Remove(rootsFile)
		}
		return SessionInfo{}, err
	}
	proc, err := startProcess(processOptions{
		executable: exe,
		cwd:        cwd,
		args:       args,
		env:        env,
		cleanup:    cleanup,
		onRecord: func(raw []byte) {
			m.observe(id, raw)
			m.coalesce.Push(id, raw)
		},
		onUI: func(raw []byte) {
			m.emit(Event{SessionID: id, Kind: "extension-ui", Raw: RawJSON(raw)})
		},
		onExit: func(err error, tail string) {
			m.mu.Lock()
			owned := m.sessions[id] == s
			if owned {
				delete(m.sessions, id)
			}
			m.mu.Unlock()
			if owned {
				_ = os.Remove(s.rootsFile)
			}
			msg := ""
			if err != nil {
				msg = err.Error()
			}
			if tail != "" {
				msg = strings.TrimSpace(msg + "\n" + tail)
			}
			m.emit(Event{SessionID: id, Kind: "status", Status: "exited", Error: msg})
		},
	})
	if err != nil {
		m.mu.Lock()
		if m.sessions[id] == s {
			delete(m.sessions, id)
		}
		m.mu.Unlock()
		_ = os.Remove(rootsFile)
		return SessionInfo{}, err
	}
	m.mu.Lock()
	if m.sessions[id] != s {
		m.mu.Unlock()
		proc.close()
		_ = os.Remove(rootsFile)
		return SessionInfo{}, ErrNoSession
	}
	s.proc = proc
	m.mu.Unlock()
	m.emit(Event{SessionID: id, Kind: "status", Status: "starting"})

	state, err := m.fetchState(ctx, id, 20*time.Second)
	if err != nil {
		proc.close()
		m.mu.Lock()
		owned := m.sessions[id] == s
		if owned {
			delete(m.sessions, id)
		}
		m.mu.Unlock()
		if owned {
			_ = os.Remove(rootsFile)
		}
		return SessionInfo{}, err
	}
	m.mu.Lock()
	alive := m.sessions[id] == s
	m.mu.Unlock()
	if !alive {
		return SessionInfo{}, ErrNoSession
	}
	m.applyState(id, state)
	infoOut := m.Info(id)
	if infoOut.ID == "" {
		return SessionInfo{}, ErrNoSession
	}
	// A new session starts on pi's default model. Apply the requested model
	// or role; a resume keeps the model stored in the session.
	if path == "" {
		if err := m.applyStartModel(ctx, id, req); err != nil {
			m.emit(Event{SessionID: id, Kind: "status", Status: "role-error", Error: err.Error()})
		}
		infoOut = m.Info(id)
	}
	m.emit(Event{SessionID: id, Kind: "status", Status: "ready"})
	return infoOut, nil
}

// liveSessionForFile returns the open session that already uses path. One pi
// process must own a session file: a second process would append to the same
// file and leave the first one unreachable.
func (m *Manager) liveSessionForFile(path string) (SessionInfo, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, s := range m.sessions {
		if sameFile(s.info.File, path) {
			return s.info, true
		}
	}
	return SessionInfo{}, false
}

// sameFile reports whether two paths name the same file. It compares the
// cleaned text first and falls back to the file identity, so /tmp and
// /private/tmp match on macOS.
func sameFile(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	if filepath.Clean(a) == filepath.Clean(b) {
		return true
	}
	ia, errA := os.Stat(a)
	ib, errB := os.Stat(b)
	return errA == nil && errB == nil && os.SameFile(ia, ib)
}

func newToolsToken() string {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return newID() + newID()
	}
	return hex.EncodeToString(buf)
}

// SessionWorkspace returns the workspace of a live session. It is a package
// function so the bound Manager does not expose it to the page.
func SessionWorkspace(m *Manager, id string) (string, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.sessions[id]
	if s == nil || s.info.Cwd == "" {
		return "", false
	}
	return s.info.Cwd, true
}

// SessionByToolsToken resolves a per-session tools bearer token to the owning
// session's ID and workspace using a constant-time comparison.
func SessionByToolsToken(m *Manager, token string) (string, string, bool) {
	if token == "" {
		return "", "", false
	}
	tb := []byte(token)
	m.mu.Lock()
	defer m.mu.Unlock()
	var matchedID, matchedCwd string
	for id, s := range m.sessions {
		if s == nil || s.toolsToken == "" || s.info.Cwd == "" {
			continue
		}
		if subtle.ConstantTimeCompare([]byte(s.toolsToken), tb) == 1 {
			matchedID = id
			matchedCwd = s.info.Cwd
		}
	}
	if matchedID == "" {
		return "", "", false
	}
	return matchedID, matchedCwd, true
}

// LiveSessionByFile returns the live session that owns a session file. It is
// a package function so the bound Manager does not expose it to the page.
func LiveSessionByFile(m *Manager, path string) (SessionInfo, error) {
	info, ok := m.liveSessionForFile(path)
	if !ok {
		return SessionInfo{}, errors.New("session is not open")
	}
	return info, nil
}

// IsFileOpen reports whether a live session owns a session file. It is a
// package function so the bound Manager does not expose it to the page.
func IsFileOpen(m *Manager, path string) bool {
	_, ok := m.liveSessionForFile(path)
	return ok
}

// applyStartModel applies an explicit model, a requested role, or the
// default role to a new session. A missing role leaves pi's model alone.
func (m *Manager) applyStartModel(ctx context.Context, id string, req StartRequest) error {
	if req.Model != nil && req.Model.Provider != "" && req.Model.Model != "" {
		model, err := m.SetModel(ctx, id, req.Model.Provider, req.Model.Model)
		if err != nil {
			return err
		}
		if req.Model.Thinking != "" {
			if err := m.SetThinking(ctx, id, req.Model.Thinking); err != nil {
				return fmt.Errorf("%s %s, thinking %s: %w", model.Provider, model.ID, req.Model.Thinking, err)
			}
		}
		return nil
	}
	role := req.Role
	if role == "" {
		role = "default"
	}
	_, configured := m.rolesFor(id)[role]
	if !configured {
		return nil
	}
	_, err := m.ApplyRole(ctx, id, role)
	return err
}

func readSessionCwd(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	buf := make([]byte, 64*1024)
	n, _ := f.Read(buf)
	line := strings.SplitN(string(buf[:n]), "\n", 2)[0]
	var head struct {
		Cwd string `json:"cwd"`
	}
	if json.Unmarshal([]byte(line), &head) == nil {
		return head.Cwd
	}
	return ""
}

func (m *Manager) fetchState(ctx context.Context, id string, timeout time.Duration) (SessionState, error) {
	m.mu.Lock()
	s := m.sessions[id]
	m.mu.Unlock()
	if s == nil || s.proc == nil {
		return SessionState{}, ErrNoSession
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	resp, err := s.proc.call(cctx, map[string]any{"type": "get_state", "_timeout": timeout})
	if err != nil {
		return SessionState{}, err
	}
	return decodeData[SessionState](resp)
}

func (m *Manager) applyState(id string, state SessionState) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.sessions[id]
	if s == nil {
		return
	}
	if state.Model != nil {
		model := *state.Model
		s.info.Model = &model
	}
	s.info.Thinking = state.ThinkingLevel
	s.info.Streaming = state.IsStreaming
	s.info.Compacting = state.IsCompacting
	s.info.AutoCompaction = state.AutoCompaction
	s.info.MessageCount = state.MessageCount
	if state.SessionFile != "" {
		s.info.File = state.SessionFile
	}
	if state.SessionID != "" {
		s.info.PiSessionID = state.SessionID
	}
	if state.SessionName != "" {
		s.info.Name = state.SessionName
	}
}

// rolesFor returns the session's repository role overrides or the user roles.
func (m *Manager) rolesFor(id string) map[string]settings.Role {
	m.mu.Lock()
	defer m.mu.Unlock()
	if s := m.sessions[id]; s != nil && s.roles != nil {
		return s.roles
	}
	return m.roles
}

func cloneRoles(in map[string]settings.Role) map[string]settings.Role {
	out := make(map[string]settings.Role, len(in))
	for id, role := range in {
		role.Fallbacks = append([]settings.ModelChoice(nil), role.Fallbacks...)
		out[id] = role
	}
	return out
}

// applyRepoFeatures applies trusted repository settings to the bridge
// environment of a new session.
func applyRepoFeatures(base RuntimeFeatures, repo settings.RepoConfig, roles map[string]settings.Role) RuntimeFeatures {
	out := base
	if repo.Roles != nil {
		roleModels := map[string]settings.ModelChoice{}
		for name, role := range roles {
			if !role.Model.Empty() {
				roleModels[name] = role.Model
			}
		}
		if len(roleModels) > 0 {
			if payload, err := json.Marshal(roleModels); err == nil {
				out.RoleModels = string(payload)
			}
		} else {
			out.RoleModels = ""
		}
		if out.Advisor != "" {
			var payload map[string]any
			if json.Unmarshal([]byte(out.Advisor), &payload) == nil {
				role, _ := payload["role"].(string)
				if role == "" {
					role = "advisor"
				}
				choice, ok := resolveRoleModel(roles, role)
				if !ok {
					choice, ok = resolveRoleModel(roles, "slow")
				}
				if ok {
					payload["model"] = choice
					if data, err := json.Marshal(payload); err == nil {
						out.Advisor = string(data)
					}
				}
			}
		}
	}
	if base.PrewalkExternal {
		out.PrewalkTarget = ""
	} else {
		enabled, into := base.PrewalkEnabled, base.PrewalkInto
		if repo.Prewalk != nil {
			enabled = repo.Prewalk.Enabled
			into = repo.Prewalk.Into
		}
		if enabled {
			if into == "" {
				into = "smol"
			}
			if choice, ok := resolveRoleModel(roles, into); ok {
				out.PrewalkTarget = encodeRoleModel(choice)
			} else {
				out.PrewalkTarget = ""
			}
		} else if repo.Prewalk != nil {
			out.PrewalkTarget = ""
		}
	}
	if repo.Compaction != nil {
		out.CompactionThreshold = repo.Compaction.ThresholdTokens
		out.CompactionMidTurn = repo.Compaction.MidTurn
	}
	if repo.StreamRules != nil {
		if len(*repo.StreamRules) == 0 {
			out.StreamRules = ""
		} else if payload, err := json.Marshal(*repo.StreamRules); err == nil {
			out.StreamRules = string(payload)
		}
	}
	return out
}

func resolveRoleModel(roles map[string]settings.Role, ref string) (settings.ModelChoice, bool) {
	if role, ok := roles[ref]; ok && !role.Model.Empty() {
		return role.Model, true
	}
	if ref == "" || strings.Contains(ref, " ") {
		return settings.ModelChoice{}, false
	}
	thinking := ""
	if idx := strings.LastIndex(ref, ":"); idx > 0 {
		if settings.ValidThinking(ref[idx+1:]) {
			thinking = ref[idx+1:]
			ref = ref[:idx]
		}
	}
	provider, model, ok := strings.Cut(ref, "/")
	if !ok || provider == "" || model == "" {
		return settings.ModelChoice{}, false
	}
	return settings.ModelChoice{Provider: provider, Model: model, Thinking: thinking}, true
}

func encodeRoleModel(choice settings.ModelChoice) string {
	payload, _ := json.Marshal(choice)
	return string(payload)
}

// ErrRoleUnset reports a role that the user did not assign a model to.
var ErrRoleUnset = errors.New("no model is assigned to this role")

// ApplyRole switches the session to a role's model and thinking level. It
// tries the role's fallbacks when set_model fails and returns the last error.
func (m *Manager) ApplyRole(ctx context.Context, id, role string) (Model, error) {
	configured, ok := m.rolesFor(id)[role]
	if !ok || configured.Model.Empty() {
		return Model{}, fmt.Errorf("%w: %s", ErrRoleUnset, role)
	}
	chain := append([]settings.ModelChoice{configured.Model}, configured.Fallbacks...)
	var last error
	for _, choice := range chain {
		model, err := m.SetModel(ctx, id, choice.Provider, choice.Model)
		if err != nil {
			last = err
			continue
		}
		if choice.Thinking != "" {
			if err := m.SetThinking(ctx, id, choice.Thinking); err != nil {
				last = fmt.Errorf("%s %s: thinking %s: %w", model.Provider, model.ID, choice.Thinking, err)
				continue
			}
		}
		return model, nil
	}
	if last == nil {
		last = ErrRoleUnset
	}
	return Model{}, last
}

// observe updates session bookkeeping from pi's event stream. It never logs
// event contents.
func (m *Manager) observe(id string, raw []byte) {
	var head struct {
		Type string `json:"type"`
		Name string `json:"name"`
	}
	if json.Unmarshal(raw, &head) != nil {
		return
	}
	var abort *process
	var capCost float64
	var settled *usageRecord
	m.mu.Lock()
	s := m.sessions[id]
	if s == nil {
		m.mu.Unlock()
		return
	}
	switch head.Type {
	case "agent_start":
		// A steer can start another agent turn before the run settles. Keep
		// the usage that the earlier turns already reported.
		if !s.info.Streaming {
			s.runCost = 0
			s.runTokens = 0
			s.capHit = false
		}
		s.info.Streaming = true
	case "turn_start":
		s.info.Streaming = true
	case "agent_settled":
		s.settledSeq++
		s.info.Streaming = false
		if s.runCost > 0 || s.runTokens > 0 {
			settled = &usageRecord{
				At:        time.Now(),
				SessionID: id,
				File:      s.info.File,
				Cost:      s.runCost,
				Tokens:    s.runTokens,
			}
		}
		s.runCost = 0
		s.runTokens = 0
		s.capHit = false
	case "compaction_start":
		s.info.Compacting = true
	case "compaction_end":
		s.info.Compacting = false
	case "session_info_changed":
		s.info.Name = head.Name
	case "model_select":
		// The next get_state fills the full model. A short refresh is enough
		// for the UI to stop showing a stale name after a switch.
		var ev struct {
			Model *Model `json:"model"`
		}
		if json.Unmarshal(raw, &ev) == nil && ev.Model != nil {
			model := *ev.Model
			s.info.Model = &model
		}
	case "thinking_level_changed":
		var ev struct {
			Level string `json:"level"`
		}
		if json.Unmarshal(raw, &ev) == nil {
			s.info.Thinking = ev.Level
		}
	case "message_end":
		cost, tokens := AssistantUsage(raw)
		if cost > 0 || tokens > 0 {
			s.runCost += cost
			s.runTokens += tokens
		}
		if m.spendCap > 0 && !s.capHit && s.runCost >= m.spendCap {
			s.capHit = true
			abort = s.proc
			capCost = s.runCost
		}
	}
	usagePath := m.usagePath
	m.mu.Unlock()
	if abort != nil {
		go func() {
			msg := fmt.Sprintf("Spend cap reached at $%.4f. The run was stopped.", capCost)
			if err := abort.write(map[string]any{"type": "abort"}); err != nil {
				msg = fmt.Sprintf("Spend cap reached at $%.4f, but abort failed: %v", capCost, err)
			}
			m.emit(Event{
				SessionID: id,
				Kind:      "status",
				Status:    "spend-cap",
				Error:     msg,
			})
		}()
	}
	if settled != nil && usagePath != "" {
		m.usageMu.Lock()
		_ = appendUsage(usagePath, *settled)
		m.usageMu.Unlock()
	}
}

// usageRecord is one settled run in the local usage ledger.
type usageRecord struct {
	At        time.Time `json:"at"`
	SessionID string    `json:"sessionId"`
	File      string    `json:"file,omitempty"`
	Cost      float64   `json:"cost"`
	Tokens    int       `json:"tokens"`
}

// UsageToday is the local spend summary for the current day.
type UsageToday struct {
	Date   string  `json:"date"`
	Cost   float64 `json:"cost"`
	Tokens int     `json:"tokens"`
	Runs   int     `json:"runs"`
}

// UsageDay is the sum of settled runs on one local date.
type UsageDay struct {
	Date   string  `json:"date"`
	Cost   float64 `json:"cost"`
	Tokens int     `json:"tokens"`
	Runs   int     `json:"runs"`
}

// UsageHistory returns daily totals for the last days that have records.
func (m *Manager) UsageHistory(days int) []UsageDay {
	m.mu.Lock()
	path := m.usagePath
	m.mu.Unlock()
	if days <= 0 || days > 365 {
		days = 30
	}
	cutoff := time.Now().AddDate(0, 0, -(days - 1)).Format("2006-01-02")
	out := []UsageDay{}
	if path == "" {
		return out
	}
	m.usageMu.Lock()
	defer m.usageMu.Unlock()
	f, err := os.Open(path)
	if err != nil {
		return out
	}
	defer f.Close()
	byDate := map[string]*UsageDay{}
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 64*1024), 1024*1024)
	for scanner.Scan() {
		var rec usageRecord
		if json.Unmarshal(scanner.Bytes(), &rec) != nil {
			continue
		}
		date := rec.At.Local().Format("2006-01-02")
		if date < cutoff {
			continue
		}
		day := byDate[date]
		if day == nil {
			day = &UsageDay{Date: date}
			byDate[date] = day
		}
		day.Cost += rec.Cost
		day.Tokens += rec.Tokens
		day.Runs++
	}
	for _, day := range byDate {
		out = append(out, *day)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Date > out[j].Date })
	return out
}

// TodayUsage sums the ledger entries recorded since local midnight.
func (m *Manager) TodayUsage() UsageToday {
	m.mu.Lock()
	path := m.usagePath
	m.mu.Unlock()
	now := time.Now()
	out := UsageToday{Date: now.Format("2006-01-02")}
	if path == "" {
		return out
	}
	m.usageMu.Lock()
	defer m.usageMu.Unlock()
	f, err := os.Open(path)
	if err != nil {
		return out
	}
	defer f.Close()
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 64*1024), 1024*1024)
	for scanner.Scan() {
		var rec usageRecord
		if json.Unmarshal(scanner.Bytes(), &rec) != nil {
			continue
		}
		if rec.At.Local().Format("2006-01-02") != out.Date {
			continue
		}
		out.Cost += rec.Cost
		out.Tokens += rec.Tokens
		out.Runs++
	}
	return out
}

// AssistantUsage reads the cost and total tokens from a message_end record.
// A non-assistant message or a missing usage block returns zeros.
func AssistantUsage(raw []byte) (float64, int) {
	var ev struct {
		Message struct {
			Role  string `json:"role"`
			Usage struct {
				TotalTokens int `json:"totalTokens"`
				Cost        struct {
					Total float64 `json:"total"`
				} `json:"cost"`
			} `json:"usage"`
		} `json:"message"`
	}
	if json.Unmarshal(raw, &ev) != nil || ev.Message.Role != "assistant" {
		return 0, 0
	}
	return ev.Message.Usage.Cost.Total, ev.Message.Usage.TotalTokens
}

// appendUsage adds one record to the ledger and keeps the file bounded.
func appendUsage(path string, rec usageRecord) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.Marshal(rec)
	if err != nil {
		return err
	}
	data = append(data, '\n')
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return trimUsage(path)
}

// trimUsage keeps the ledger small. Usage is a local summary, not an
// accounting record.
func trimUsage(path string) error {
	info, err := os.Stat(path)
	if err != nil || info.Size() < 2<<20 {
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	lines := strings.Split(strings.TrimRight(string(data), "\n"), "\n")
	if len(lines) > 2000 {
		lines = lines[len(lines)-2000:]
	}
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".usage-*.jsonl")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.WriteString(strings.Join(lines, "\n") + "\n"); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(name, path)
}

// Info returns one session.
func (m *Manager) Info(id string) SessionInfo {
	m.mu.Lock()
	defer m.mu.Unlock()
	if s := m.sessions[id]; s != nil {
		out := s.info
		out.Roots = append([]string(nil), s.info.Roots...)
		return out
	}
	return SessionInfo{}
}

// applyRepoConfig applies repository overrides only for a trusted project.
// A repository permission override follows the same detected-guard rule as
// user settings: an installed approval extension keeps PiS prompts off unless
// the repository sets Force.
func applyRepoConfig(cwd string, trusted bool, policy, rules string, sandboxOn bool, detected []guard.GuardPackage) (string, string, bool, []string) {
	if !trusted {
		return policy, rules, sandboxOn, nil
	}
	repoCfg, _, _ := settings.LoadRepo(cwd)
	if repoCfg.Sandbox != nil {
		sandboxOn = *repoCfg.Sandbox
	}
	if repoCfg.Permissions != nil {
		rules = repoCfg.Permissions.Rules
		if repoCfg.Permissions.Disabled || repoCfg.Permissions.Policy == settings.PolicyAllow {
			policy = "off"
		} else {
			policy = string(repoCfg.Permissions.Policy)
			if !repoCfg.Permissions.Force {
				for _, pkg := range detected {
					if pkg.Kind == guard.KindApproval {
						policy = "off"
						break
					}
				}
			}
		}
	}
	if len(repoCfg.ExtraRoots) == 0 {
		return policy, rules, sandboxOn, nil
	}
	return policy, rules, sandboxOn, settings.ResolveRoots(cwd, repoCfg.ExtraRoots)
}

// SetSessionRoots replaces the extra workspace roots of a live unconfined
// session. A sandboxed session fixes its roots at start, so changing them
// requires a new chat. The bridge reads the roots file on its next check.
func SetSessionRoots(m *Manager, id string, roots []string) (SessionInfo, error) {
	cwd := ""
	path := ""
	m.mu.Lock()
	s := m.sessions[id]
	if s != nil {
		if s.info.Sandboxed {
			m.mu.Unlock()
			return SessionInfo{}, errors.New("sandboxed session roots are fixed; open a new chat")
		}
		cwd = s.info.Cwd
		path = s.rootsFile
	}
	m.mu.Unlock()
	if s == nil {
		return SessionInfo{}, ErrNoSession
	}
	clean := mergeRoots(cwd, roots, nil)
	if path == "" {
		path = m.rootsPath(id)
	}
	if err := writeRootsFile(path, clean); err != nil {
		return SessionInfo{}, err
	}
	m.mu.Lock()
	if cur := m.sessions[id]; cur != nil {
		if cur.info.Sandboxed {
			m.mu.Unlock()
			return SessionInfo{}, errors.New("sandboxed session roots are fixed; open a new chat")
		}
		cur.info.Roots = clean
		cur.rootsFile = path
		out := cur.info
		out.Roots = append([]string(nil), clean...)
		m.mu.Unlock()
		return out, nil
	}
	m.mu.Unlock()
	return SessionInfo{}, ErrNoSession
}

func (m *Manager) rootsPath(id string) string {
	m.mu.Lock()
	dir := m.planDir
	m.mu.Unlock()
	if dir == "" {
		return filepath.Join(os.TempDir(), "pis-roots-"+id+".json")
	}
	return filepath.Join(dir, id+".roots.json")
}

// mergeRoots normalizes roots and drops the main workspace and duplicates.
func mergeRoots(cwd string, lists ...[]string) []string {
	out := []string{}
	seen := map[string]bool{}
	if abs, err := filepath.Abs(cwd); err == nil {
		if resolved, err := filepath.EvalSymlinks(abs); err == nil {
			abs = resolved
		}
		seen[abs] = true
	}
	for _, list := range lists {
		for _, root := range list {
			root = strings.TrimSpace(root)
			if root == "" {
				continue
			}
			abs, err := filepath.Abs(root)
			if err != nil {
				continue
			}
			if resolved, err := filepath.EvalSymlinks(abs); err == nil {
				abs = resolved
			}
			info, err := os.Stat(abs)
			if err != nil || !info.IsDir() || seen[abs] {
				continue
			}
			seen[abs] = true
			out = append(out, abs)
		}
	}
	return out
}

func writeRootsFile(path string, roots []string) error {
	if roots == nil {
		roots = []string{}
	}
	data, err := json.Marshal(roots)
	if err != nil {
		return err
	}
	data = append(data, '\n')
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".roots-*.json")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := os.Chmod(name, 0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(name, path); err != nil {
		return err
	}
	return nil
}

// RunningCount reports sessions with active model or tool work.
func (m *Manager) RunningCount() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	n := 0
	for _, s := range m.sessions {
		if s.info.Streaming || s.info.Compacting {
			n++
		}
	}
	return n
}

// GetCommands returns pi's extension commands, prompt templates, and skills.
func (m *Manager) GetCommands(ctx context.Context, id string) (RawJSON, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "get_commands"}, 20*time.Second)
	if err != nil {
		return nil, err
	}
	return RawJSON(resp.Data), nil
}

// GetStats returns token, cost, and context usage.
func (m *Manager) GetStats(ctx context.Context, id string) (RawJSON, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "get_session_stats"}, 20*time.Second)
	if err != nil {
		return nil, err
	}
	return RawJSON(resp.Data), nil
}

// GetTree returns the session tree.
func (m *Manager) GetTree(ctx context.Context, id string) (RawJSON, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "get_tree"}, 30*time.Second)
	if err != nil {
		return nil, err
	}
	return RawJSON(resp.Data), nil
}

// GetEntries returns the append-only entries and the active leaf.
func (m *Manager) GetEntries(ctx context.Context, id string) (RawJSON, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "get_entries"}, 30*time.Second)
	if err != nil {
		return nil, err
	}
	return RawJSON(resp.Data), nil
}

// NewSession clears the conversation context by starting a fresh pi session
// in the same process and workspace.
func (m *Manager) NewSession(ctx context.Context, id string) (SessionInfo, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "new_session"}, 60*time.Second)
	if err != nil {
		return SessionInfo{}, err
	}
	if cancelled(resp) {
		return SessionInfo{}, errors.New("the new session was cancelled by an extension")
	}
	return m.refreshInfo(ctx, id)
}

// Fork creates a new independent session from an earlier user message.
func (m *Manager) Fork(ctx context.Context, id, entryID string) (SessionInfo, error) {
	if entryID == "" {
		return SessionInfo{}, errors.New("empty entry id")
	}
	resp, err := m.call(ctx, id, map[string]any{"type": "fork", "entryId": entryID}, 60*time.Second)
	if err != nil {
		return SessionInfo{}, err
	}
	if cancelled(resp) {
		return SessionInfo{}, errors.New("the fork was cancelled by an extension")
	}
	return m.refreshInfo(ctx, id)
}

// Clone duplicates the active branch into a new session.
func (m *Manager) Clone(ctx context.Context, id string) (SessionInfo, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "clone"}, 60*time.Second)
	if err != nil {
		return SessionInfo{}, err
	}
	if cancelled(resp) {
		return SessionInfo{}, errors.New("the clone was cancelled by an extension")
	}
	return m.refreshInfo(ctx, id)
}

// cancelled reports pi's "an extension stopped this" result for fork/clone.
func cancelled(resp Response) bool {
	var data struct {
		Cancelled bool `json:"cancelled"`
	}
	return json.Unmarshal(resp.Data, &data) == nil && data.Cancelled
}

// NavigateTree moves the active leaf through the bridge extension.
func (m *Manager) NavigateTree(ctx context.Context, id, entryID string, summarize bool) error {
	if entryID == "" {
		return errors.New("empty entry id")
	}
	message := "/pis-navigate " + entryID
	if summarize {
		message += " summarize"
	}
	resp, err := m.call(ctx, id, map[string]any{"type": "prompt", "message": message}, 120*time.Second)
	if err != nil {
		return err
	}
	var data struct {
		Disposition string `json:"disposition"`
	}
	_ = json.Unmarshal(resp.Data, &data)
	if data.Disposition != "handled" {
		return errors.New("tree navigation was not handled; restart the session to load the bridge")
	}
	return nil
}

func (m *Manager) refreshInfo(ctx context.Context, id string) (SessionInfo, error) {
	state, err := m.fetchState(ctx, id, 20*time.Second)
	if err != nil {
		return SessionInfo{}, err
	}
	m.applyState(id, state)
	return m.Info(id), nil
}

// Prompt sends a message and returns pi's disposition.
func (m *Manager) Prompt(ctx context.Context, req PromptRequest) (PromptResult, error) {
	if strings.TrimSpace(req.Message) == "" && len(req.Images) == 0 {
		return PromptResult{}, errors.New("empty prompt")
	}
	command := map[string]any{"type": "prompt", "message": req.Message}
	if len(req.Images) > 0 {
		command["images"] = req.Images
	}
	if req.Behavior != "" {
		command["streamingBehavior"] = req.Behavior
	}
	// Capture the current settled count before sending the prompt so a fast
	// agent_settled event arriving before m.call returns cannot be overwritten
	// with Streaming = true.
	m.mu.Lock()
	var settledBefore uint64
	if s := m.sessions[req.SessionID]; s != nil {
		settledBefore = s.settledSeq
	}
	m.mu.Unlock()
	resp, err := m.call(ctx, req.SessionID, command, 30*time.Second)
	if err != nil {
		return PromptResult{}, err
	}
	var data struct {
		Disposition string `json:"disposition"`
	}
	_ = json.Unmarshal(resp.Data, &data)
	if data.Disposition == "started" {
		m.mu.Lock()
		if s := m.sessions[req.SessionID]; s != nil && s.settledSeq == settledBefore {
			s.info.Streaming = true
		}
		m.mu.Unlock()
	}
	return PromptResult{Disposition: data.Disposition}, nil
}

// Abort stops the current operation.
func (m *Manager) Abort(ctx context.Context, id string) error {
	_, err := m.call(ctx, id, map[string]any{"type": "abort"}, 60*time.Second)
	return err
}

// GetModels returns the models pi can currently use.
func (m *Manager) GetModels(ctx context.Context, id string) ([]Model, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "get_available_models"}, 30*time.Second)
	if err != nil {
		return nil, err
	}
	var data struct {
		Models []Model `json:"models"`
	}
	if err := json.Unmarshal(resp.Data, &data); err != nil {
		return nil, err
	}
	return data.Models, nil
}

// GetThinkingLevels returns the levels the current model supports.
func (m *Manager) GetThinkingLevels(ctx context.Context, id string) ([]string, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "get_available_thinking_levels"}, 15*time.Second)
	if err != nil {
		return nil, err
	}
	var data struct {
		Levels []string `json:"levels"`
	}
	if err := json.Unmarshal(resp.Data, &data); err != nil {
		return nil, err
	}
	return data.Levels, nil
}

// SetAutoCompaction turns automatic context compaction on or off.
func (m *Manager) SetAutoCompaction(ctx context.Context, id string, enabled bool) error {
	_, err := m.call(ctx, id, map[string]any{"type": "set_auto_compaction", "enabled": enabled}, 15*time.Second)
	return err
}

// SetModel switches the session model.
func (m *Manager) SetModel(ctx context.Context, id, provider, model string) (Model, error) {
	resp, err := m.call(ctx, id, map[string]any{
		"type": "set_model", "provider": provider, "modelId": model,
	}, 20*time.Second)
	if err != nil {
		return Model{}, err
	}
	var out Model
	if err := json.Unmarshal(resp.Data, &out); err != nil {
		return Model{}, err
	}
	m.mu.Lock()
	if s := m.sessions[id]; s != nil {
		mcopy := out
		s.info.Model = &mcopy
	}
	m.mu.Unlock()
	return out, nil
}

// SetThinking switches the reasoning level.
func (m *Manager) SetThinking(ctx context.Context, id, level string) error {
	_, err := m.call(ctx, id, map[string]any{"type": "set_thinking_level", "level": level}, 15*time.Second)
	if err == nil {
		m.mu.Lock()
		if s := m.sessions[id]; s != nil {
			s.info.Thinking = level
		}
		m.mu.Unlock()
	}
	return err
}

// SetName renames the current pi session.
func (m *Manager) SetName(ctx context.Context, id, name string) error {
	if strings.TrimSpace(name) == "" {
		return errors.New("empty session name")
	}
	_, err := m.call(ctx, id, map[string]any{"type": "set_session_name", "name": strings.TrimSpace(name)}, 15*time.Second)
	if err == nil {
		m.mu.Lock()
		if s := m.sessions[id]; s != nil {
			s.info.Name = strings.TrimSpace(name)
		}
		m.mu.Unlock()
	}
	return err
}

// Compact compacts the context manually.
func (m *Manager) Compact(ctx context.Context, id string) (RawJSON, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "compact"}, 180*time.Second)
	if err != nil {
		return nil, err
	}
	return RawJSON(resp.Data), nil
}

// CompactWithFocus compacts the session and directs the summary with focus text.
func (m *Manager) CompactWithFocus(ctx context.Context, id, focus string) (RawJSON, error) {
	body := map[string]any{"type": "compact"}
	if focus = strings.TrimSpace(focus); focus != "" {
		if len(focus) > 4000 {
			focus = focus[:4000]
		}
		body["customInstructions"] = focus
	}
	resp, err := m.call(ctx, id, body, 180*time.Second)
	if err != nil {
		return nil, err
	}
	return RawJSON(resp.Data), nil
}

// Close stops one session.
func (m *Manager) Close(id string) {
	m.mu.Lock()
	s := m.sessions[id]
	delete(m.sessions, id)
	var proc *process
	var rootsFile string
	if s != nil {
		proc = s.proc
		rootsFile = s.rootsFile
	}
	m.mu.Unlock()
	if rootsFile != "" {
		_ = os.Remove(rootsFile)
	}
	if proc != nil {
		proc.close()
	}
}

func (m *Manager) call(ctx context.Context, id string, command map[string]any, timeout time.Duration) (Response, error) {
	m.mu.Lock()
	s := m.sessions[id]
	m.mu.Unlock()
	if s == nil || s.proc == nil {
		return Response{}, ErrNoSession
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	command["_timeout"] = timeout
	return s.proc.call(cctx, command)
}

func newID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("s%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b[:])
}

func validSessionID(id string) bool {
	if len(id) < 2 || len(id) > 128 {
		return false
	}
	for _, r := range id {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '.' || r == '_' || r == '-' {
			continue
		}
		return false
	}
	return true
}

// RespondUI answers an extension dialog. Fire-and-forget requests should not
// be answered.
func (m *Manager) RespondUI(ctx context.Context, sessionID string, resp UIResponse) error {
	if resp.ID == "" {
		return errors.New("empty extension UI id")
	}
	m.mu.Lock()
	s := m.sessions[sessionID]
	m.mu.Unlock()
	if s == nil || s.proc == nil {
		return ErrNoSession
	}
	command := map[string]any{"type": "extension_ui_response", "id": resp.ID}
	if resp.Value != nil {
		command["value"] = *resp.Value
	}
	if resp.Confirmed != nil {
		command["confirmed"] = *resp.Confirmed
	}
	if resp.Cancelled != nil {
		command["cancelled"] = *resp.Cancelled
	}
	return s.proc.write(command)
}

// CloseByFile stops every live process for a session file.
func (m *Manager) CloseByFile(path string) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return
	}
	var targets []string
	m.mu.Lock()
	for id, s := range m.sessions {
		if sameFile(s.info.File, abs) {
			targets = append(targets, id)
		}
	}
	m.mu.Unlock()
	for _, id := range targets {
		m.Close(id)
	}
}

// ExportHtml asks a live session's pi to export HTML next to the session.
func (m *Manager) ExportHtml(ctx context.Context, path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	m.mu.Lock()
	var target string
	for id, s := range m.sessions {
		if sameFile(s.info.File, abs) {
			target = id
			break
		}
	}
	m.mu.Unlock()
	if target == "" {
		return "", errors.New("open the session before exporting it")
	}
	resp, err := m.call(ctx, target, map[string]any{"type": "export_html"}, 60*time.Second)
	if err != nil {
		return "", err
	}
	var data struct {
		Path string `json:"path"`
	}
	if err := json.Unmarshal(resp.Data, &data); err != nil {
		return "", err
	}
	return data.Path, nil
}
