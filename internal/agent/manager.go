package agent

import (
	"os"
	"os/exec"
	"path/filepath"
	"sync"

	"pis/internal/guard"
	"pis/internal/settings"
)

type session struct {
	info        SessionInfo
	proc        *process
	rootsFile   string
	toolsToken  string
	agentsToken string
	settledSeq  uint64
	// runCost and runTokens accumulate usage for the current run.
	// They reset on agent_start and write to the usage ledger on agent_settled.
	runCost   float64
	runTokens int
	// capHit prevents more than one abort per run after the spend cap is reached.
	capHit bool
	// roles stores repository role overrides for this session.
	// A nil map uses the manager user roles.
	roles map[string]settings.Role
}

// Manager owns one pi RPC process for each open session.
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
	toolsURL        string
	webSearch       bool
	features        RuntimeFeatures
	sessionResolver func(cwd string, trusted bool, detected []guard.GuardPackage) SessionSettings
	emit            func(Event)
	coalesce        *coalescer
	usageMu         sync.Mutex
}

// RuntimeFeatures holds settings that the bridge reads when a session starts.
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

// SessionSettings holds settings that depend on the session workspace and trust state.
// The manager calls the resolver when a session starts.
type SessionSettings struct {
	Features      RuntimeFeatures
	MemoryEnabled bool
	GuardPolicy   string
}

// NewManager creates a Manager.
// The emit callback receives every UI event, including coalesced deltas and extension UI requests.
func NewManager(emit func(Event)) *Manager {
	m := &Manager{
		sessions: map[string]*session{},
		emit:     emit,
	}
	m.coalesce = newCoalescer(emit)
	return m
}

// SetSessionSettingsResolver installs a resolver for workspace-dependent session settings.
// It overrides SetFeatures, SetMemory, and the base guard policy for new sessions.
func SetSessionSettingsResolver(m *Manager, fn func(cwd string, trusted bool, detected []guard.GuardPackage) SessionSettings) {
	m.mu.Lock()
	m.sessionResolver = fn
	m.mu.Unlock()
}

// SetFeatures replaces the bridge feature configuration for new sessions.
// This package function keeps the setting hidden from the bound IPC Manager.
func SetFeatures(m *Manager, f RuntimeFeatures) {
	m.mu.Lock()
	m.features = f
	m.mu.Unlock()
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

// SetBridgePath sets the bundled extension path loaded into each new session.
func (m *Manager) SetBridgePath(path string) {
	m.mu.Lock()
	m.bridgePath = path
	m.mu.Unlock()
}

// SetPlanDir sets the directory where plan mode stores one draft file per session.
// The directory stays outside the project so a plan never becomes a project file.
func (m *Manager) SetPlanDir(dir string) {
	m.mu.Lock()
	m.planDir = dir
	m.mu.Unlock()
}

// SetPermissionRules sets the one-rule-per-line text for new sessions.
// Running sessions keep the rules they started with.
func (m *Manager) SetPermissionRules(rules string) {
	m.mu.Lock()
	m.permissionRules = rules
	m.mu.Unlock()
}

// SetGrantsPath sets the file that the bridge appends to when the user selects "Always allow".
func (m *Manager) SetGrantsPath(path string) {
	m.mu.Lock()
	m.grantsPath = path
	m.mu.Unlock()
}

// SetSandbox enables or disables OS sandbox confinement for new pi processes.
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

// SetSpendCap sets the per-run cost limit in USD.
// A zero or negative value disables the limit.
func (m *Manager) SetSpendCap(cap float64) {
	if cap < 0 {
		cap = 0
	}
	m.mu.Lock()
	m.spendCap = cap
	m.mu.Unlock()
}

// SetUsagePath sets the JSONL ledger path that records settled run costs.
func (m *Manager) SetUsagePath(path string) {
	m.mu.Lock()
	m.usagePath = path
	m.mu.Unlock()
}

// SetMemory configures the local memory store for new sessions.
func (m *Manager) SetMemory(path string, enabled bool) {
	m.mu.Lock()
	m.memoryPath = path
	m.memoryEnabled = enabled
	m.mu.Unlock()
}

// SetToolsBridge sets the loopback endpoint that the bridge uses for web reads and document text.
// This package function keeps the endpoint hidden from the bound IPC Manager.
// Each session authenticates with its own random bearer token.
func SetToolsBridge(m *Manager, url string) {
	m.mu.Lock()
	m.toolsURL = url
	m.mu.Unlock()
}

// SetWebSearch enables or disables the pis_web_search bridge tool for new sessions.
// This package function keeps the switch hidden from the bound IPC Manager.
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

// SetAgentsBridge sets the loopback endpoint that the bridge uses for subagents.
func (m *Manager) SetAgentsBridge(url string) {
	m.mu.Lock()
	m.agentsURL = url
	m.mu.Unlock()
}

// SetExecutable sets the pi binary path for new sessions.
func (m *Manager) SetExecutable(path string) {
	m.mu.Lock()
	m.executable = path
	m.mu.Unlock()
}

// Executable returns the configured pi binary path, or resolves pi from PATH.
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

// Shutdown closes every live session and removes its temporary roots file.
func (m *Manager) Shutdown() {
	m.mu.Lock()
	procs := make([]*process, 0, len(m.sessions))
	rootsFiles := make([]string, 0, len(m.sessions))
	for _, s := range m.sessions {
		if s.proc != nil {
			procs = append(procs, s.proc)
		}
		if s.rootsFile != "" {
			rootsFiles = append(rootsFiles, s.rootsFile)
		}
	}
	m.sessions = map[string]*session{}
	m.mu.Unlock()
	for _, proc := range procs {
		proc.close()
	}
	for _, path := range rootsFiles {
		_ = os.Remove(path)
	}
	m.coalesce.Close()
}

// SessionLogs returns the stderr tail for each live session.
// Diagnostics uses this package function instead of exposing an IPC method.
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

// RunningCount returns the number of sessions with active streaming or compaction work.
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

// Info returns a snapshot of one session.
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

// Close stops one live session and removes its temporary roots file.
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

// CloseByFile stops every live process that owns the given session file.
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
