package agent

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"pis/internal/guard"
	"pis/internal/sandbox"
	"pis/internal/sessions"
	"pis/internal/settings"
	"pis/internal/shellpath"
)

// Start opens a pi session and waits until its state is readable.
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
			cwd = SessionCwd(path)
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
	toolsURL := m.toolsURL
	toolsToken := newSessionToken()
	agentsToken := newSessionToken()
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

	s := &session{rootsFile: rootsFile, toolsToken: toolsToken, agentsToken: agentsToken, roles: sessionRoles, info: SessionInfo{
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
	if cur := m.sessions[id]; cur != s {
		keep := cur != nil && cur.rootsFile == rootsFile
		m.mu.Unlock()
		proc.close()
		if !keep {
			_ = os.Remove(rootsFile)
		}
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
	// A new session starts on the default pi model.
	// Apply the requested model or role; a resumed session keeps its stored model.
	if path == "" {
		if err := m.applyStartModel(ctx, id, req); err != nil {
			m.emit(Event{SessionID: id, Kind: "status", Status: "role-error", Error: err.Error()})
		}
		infoOut = m.Info(id)
	}
	m.emit(Event{SessionID: id, Kind: "status", Status: "ready"})
	return infoOut, nil
}

// confine wraps pi in the OS sandbox when enabled.
// Writes are allowed in the project, extra roots, pi config and sessions, the plan file, and temp storage.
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

func boolFlag(v bool) string {
	if v {
		return "1"
	}
	return "0"
}

// liveSessionForFile returns the open session that owns path.
// Only one pi process may own a session file at a time.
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

// sameFile reports whether two paths refer to the same file.
// It compares cleaned paths first and then checks OS file identity.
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

func newSessionToken() string {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return newID() + newID()
	}
	return hex.EncodeToString(buf)
}

// SessionWorkspace returns the workspace directory of a live session.
// This package function keeps the lookup hidden from the bound IPC Manager.
func SessionWorkspace(m *Manager, id string) (string, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.sessions[id]
	if s == nil || s.info.Cwd == "" {
		return "", false
	}
	return s.info.Cwd, true
}

// SessionByToolsToken resolves a per-session tools bearer token to its session ID and workspace.
// It compares tokens in constant time.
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

// SessionByAgentsToken resolves a per-session agents bearer token to its session ID and workspace.
// It compares tokens in constant time.
func SessionByAgentsToken(m *Manager, token string) (string, string, bool) {
	if token == "" {
		return "", "", false
	}
	tb := []byte(token)
	m.mu.Lock()
	defer m.mu.Unlock()
	var matchedID, matchedCwd string
	for id, s := range m.sessions {
		if s == nil || s.agentsToken == "" || s.info.Cwd == "" {
			continue
		}
		if subtle.ConstantTimeCompare([]byte(s.agentsToken), tb) == 1 {
			matchedID = id
			matchedCwd = s.info.Cwd
		}
	}
	if matchedID == "" {
		return "", "", false
	}
	return matchedID, matchedCwd, true
}

// LiveSessionByFile returns the live session that owns the given session file.
// This package function keeps the lookup hidden from the bound IPC Manager.
func LiveSessionByFile(m *Manager, path string) (SessionInfo, error) {
	info, ok := m.liveSessionForFile(path)
	if !ok {
		return SessionInfo{}, errors.New("session is not open")
	}
	return info, nil
}

// IsFileOpen reports whether a live session owns the given session file.
// This package function keeps the check hidden from the bound IPC Manager.
func IsFileOpen(m *Manager, path string) bool {
	_, ok := m.liveSessionForFile(path)
	return ok
}

// SessionCwd reads the workspace cwd from a pi session header without loading the full transcript.
func SessionCwd(path string) string {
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

// applyRepoConfig applies repository overrides only for a trusted project.
// An installed approval extension keeps PiS prompts off unless the repository sets Force.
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

// applyRepoFeatures applies trusted repository settings to the bridge environment of a new session.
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

// SetSessionRoots replaces the extra workspace roots of a live unconfined session.
// A sandboxed session fixes its roots at startup and requires a new chat to change them.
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
	cur := m.sessions[id]
	if cur == s {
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
	keep := cur != nil && cur.rootsFile == path
	m.mu.Unlock()
	if !keep {
		_ = os.Remove(path)
	}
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

// mergeRoots normalizes root paths and removes duplicates and the main workspace.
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
