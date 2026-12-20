// Package app exposes PiS's desktop services to the frontend. It owns
// workspace selection, app preferences, and pi discovery. Agent sessions live
// in internal/agent.
package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"

	"pis/internal/agent"
	"pis/internal/guard"
	"pis/internal/permissions"
	"pis/internal/piinfo"
	"pis/internal/sandbox"
	"pis/internal/sessions"
	"pis/internal/settings"
	"pis/internal/shellpath"
)

// Workspace is a project the user can chat in.
type Workspace struct {
	Path       string    `json:"path"`
	Name       string    `json:"name"`
	LastOpened time.Time `json:"lastOpened"`
}

// PiStatus is the pi executable status sent to the page.
type PiStatus struct {
	Found      bool   `json:"found"`
	Path       string `json:"path,omitempty"`
	Version    string `json:"version,omitempty"`
	Compatible bool   `json:"compatible"`
	Error      string `json:"error,omitempty"`
	Source     string `json:"source,omitempty"`
	Checking   bool   `json:"checking"`
}

// Usable reports whether this status can start a session.
func (p PiStatus) Usable() bool {
	return p.Found && p.Compatible && p.Error == ""
}

// Bootstrap is the initial state of the app.
type Bootstrap struct {
	AppName    string            `json:"appName"`
	AppVersion string            `json:"appVersion"`
	Platform   string            `json:"platform"`
	Arch       string            `json:"arch"`
	DataDir    string            `json:"dataDir"`
	Settings   settings.Settings `json:"settings"`
	Recents    []Workspace       `json:"recents"`
	Pi         PiStatus          `json:"pi"`
	Guard      GuardStatus       `json:"guard"`
	Plan       PlanStatus        `json:"plan"`
	Goal       GoalStatus        `json:"goal"`
	// Integrations reports known external packages for each feature.
	Integrations guard.Integrations `json:"integrations"`
	// Computer and Browser list the detected desktop-control and
	// browser-control packages. PiS has no tools of its own for either; it
	// gates their tools in plan mode and smart approvals.
	Computer []guard.SurfacePackage `json:"computer"`
	Browser  []guard.SurfacePackage `json:"browser"`
	// Locale is the interface language resolved from the setting: "en" or
	// "zh". "auto" follows the system language at launch and stays with it
	// until the next reload, so a running page never switches under the user.
	Locale string `json:"locale"`
	// Conflicts lists packages that declare the same tools. The settings page
	// can disable one of them.
	Conflicts []guard.PackageConflict `json:"conflicts"`
}

// PlanStatus reports which plan implementation runs. An installed planning
// package replaces the built-in one only when the user picks it.
type PlanStatus struct {
	Mode      string              `json:"mode"`
	Installed []guard.PlanPackage `json:"installed"`
}

// GoalStatus reports which goal implementation runs. An installed goal
// package replaces the built-in standing goal only when the user picks it.
type GoalStatus struct {
	Mode      string              `json:"mode"`
	Installed []guard.GoalPackage `json:"installed"`
}

// GuardStatus describes the approval extension state.
type GuardStatus struct {
	Policy   string               `json:"policy"`
	Detected []guard.GuardPackage `json:"detected"`
	Active   bool                 `json:"active"`
	Force    bool                 `json:"force"`
	Disabled bool                 `json:"disabled"`
	// RulesError reports rule text that the bridge cannot use. The bridge
	// ignores bad lines, so this is a warning, not a block.
	RulesError string `json:"rulesError,omitempty"`
	// Grants lists the "Always allow" choices the bridge saved. They apply to
	// new sessions.
	Grants []string `json:"grants"`
	// GrantsError reports an unreadable grants file.
	GrantsError string `json:"grantsError,omitempty"`
	// SandboxSupported tells whether this platform can confine a process.
	SandboxSupported bool `json:"sandboxSupported"`
}

// Diagnostics is the local support report. It contains paths and versions,
// never prompts, credentials, or environment values.
type Diagnostics struct {
	AppVersion  string   `json:"appVersion"`
	Platform    string   `json:"platform"`
	Arch        string   `json:"arch"`
	DataDir     string   `json:"dataDir"`
	Settings    string   `json:"settings"`
	LogDir      string   `json:"logDir,omitempty"`
	Pi          PiStatus `json:"pi"`
	SettingsErr string   `json:"settingsError,omitempty"`
	Notes       []string `json:"notes"`
}

// Service is bound to the page. Methods on it are safe from any goroutine;
// shared mutable state is guarded.
type Service struct {
	store *settings.Store
	dir   string
	agent *agent.Manager

	mu        sync.Mutex
	pi        PiStatus
	piStarted bool

	// updateMu guards the update download state. The updater plugin keeps its
	// own preferences in updater.json; these fields only describe the
	// download that this window started.
	updateMu      sync.Mutex
	updateReady   bool
	updateVersion string
	updateBusy    bool
}

// New creates the app service. dir is the user data directory. mgr may be nil
// in tests that only exercise preferences.
func New(store *settings.Store, dir string, mgr *agent.Manager) *Service {
	s := &Service{store: store, dir: dir, agent: mgr, pi: PiStatus{Checking: true}}
	if mgr != nil {
		agent.SetSessionSettingsResolver(mgr, s.resolveSessionSettings)
	}
	return s
}

// validDeclaredMode accepts a package-selected mode derived from declared
// tools. The source is the pi package string and stays inside the mode ID.
func validDeclaredMode(mode string) bool {
	const prefix = "declared:"
	if !strings.HasPrefix(mode, prefix) {
		return false
	}
	source := strings.TrimSpace(strings.TrimPrefix(mode, prefix))
	return source != "" && len(source) <= 1024 && !strings.ContainsAny(source, "\r\n")
}

// Bootstrap returns the app's initial state and starts pi discovery in the
// background. It never blocks the first paint on a process or the network.
func (s *Service) Bootstrap() Bootstrap {
	cfg := s.store.Snapshot()
	cfg.LastWorkspace = canonicalPath(cfg.LastWorkspace)
	s.startPiDiscovery()
	trusted := workspaceTrusted(cfg, cfg.LastWorkspace)
	report := guard.Inspect(sessions.AgentDir(), cfg.LastWorkspace, trusted)
	return Bootstrap{
		AppName:      mygo.App.Name(),
		AppVersion:   mygo.App.Version(),
		Platform:     osPlatform(),
		Arch:         osArch(),
		DataDir:      s.dir,
		Settings:     cfg,
		Recents:      recents(cfg),
		Pi:           s.piStatus(),
		Guard:        s.guardStatusFor(cfg, report.Detected),
		Plan:         planStatusFor(cfg, report.Plan),
		Goal:         goalStatusFor(cfg, report.Goal),
		Integrations: report.Integrations,
		Computer:     report.Computer,
		Browser:      report.Browser,
		Locale:       ResolveLocale(cfg.Language),
		Conflicts:    report.Conflicts,
	}
}

// planStatus resolves the plan implementation. Pis is the default; an
// installed package wins only after the user selects it in settings.
func (s *Service) planStatus(cfg settings.Settings) PlanStatus {
	return planStatusFor(cfg, guard.PlanPackages(sessions.AgentDir(), cfg.LastWorkspace, workspaceTrusted(cfg, cfg.LastWorkspace)))
}

func planStatusFor(cfg settings.Settings, installed []guard.PlanPackage) PlanStatus {
	mode := cfg.PlanMode
	if mode == "" || mode == guard.PlanModePis {
		mode = guard.PlanModePis
	} else if mode != guard.PlanModeOff {
		found := false
		for _, pkg := range installed {
			if pkg.Mode == mode {
				found = true
				break
			}
		}
		// A selected package that disappeared falls back to the built-in mode
		// instead of leaving the Plan button inert.
		if !found {
			mode = guard.PlanModePis
		}
	}
	return PlanStatus{Mode: mode, Installed: installed}
}

// goalStatus resolves the goal implementation. Pis is the default; "off"
// hides the Goal button; an installed package wins only after the user
// selects it, and a package that disappears falls back to Pis.
func (s *Service) goalStatus(cfg settings.Settings) GoalStatus {
	return goalStatusFor(cfg, guard.GoalPackages(sessions.AgentDir(), cfg.LastWorkspace, workspaceTrusted(cfg, cfg.LastWorkspace)))
}

func goalStatusFor(cfg settings.Settings, installed []guard.GoalPackage) GoalStatus {
	mode := cfg.GoalMode
	if mode == "" {
		mode = guard.GoalModePis
	}
	if mode != guard.GoalModePis && mode != guard.GoalModeOff {
		found := false
		for _, pkg := range installed {
			if pkg.Mode == mode {
				found = true
				break
			}
		}
		if !found {
			mode = guard.GoalModePis
		}
	}
	return GoalStatus{Mode: mode, Installed: installed}
}

func (s *Service) guardStatus(cfg settings.Settings) GuardStatus {
	return s.guardStatusFor(cfg, DetectedGuards(cfg))
}

func (s *Service) guardStatusFor(cfg settings.Settings, detected []guard.GuardPackage) GuardStatus {
	policy := EffectiveGuardPolicy(cfg, detected)
	status := GuardStatus{
		Policy:           policy,
		Detected:         detected,
		Active:           policy != "off",
		Force:            cfg.Permissions.Force,
		Disabled:         cfg.Permissions.Disabled,
		Grants:           []string{},
		SandboxSupported: sandbox.Supported(),
	}
	if _, err := permissions.Parse(cfg.Permissions.Rules); err != nil {
		status.RulesError = err.Error()
	}
	if grants, err := permissions.ReadGrants(s.grantsPath()); err != nil {
		status.GrantsError = err.Error()
	} else {
		for _, grant := range grants {
			status.Grants = append(status.Grants, grant.String())
		}
	}
	return status
}

// grantsPath is the file the bridge appends to when the user chooses
// "Always allow".
func (s *Service) grantsPath() string {
	return filepath.Join(s.dir, "permission-grants.jsonl")
}

// ClearPermissionGrants removes the saved "Always allow" choices. Open
// sessions keep the grants they loaded at start.
func (s *Service) ClearPermissionGrants() error {
	return permissions.ClearGrants(s.grantsPath())
}

// EffectiveGuardPolicy resolves app settings and detected guard packages to
// the env value passed to the bridge. Only a package that already decides
// approvals suppresses PiS's own; a sandbox constrains the system but still
// lets a destructive command run inside the project.
func EffectiveGuardPolicy(cfg settings.Settings, detected []guard.GuardPackage) string {
	if cfg.Permissions.Disabled || cfg.Permissions.Policy == settings.PolicyAllow {
		return "off"
	}
	for _, pkg := range detected {
		if pkg.Kind == guard.KindApproval && !cfg.Permissions.Force {
			return "off"
		}
	}
	return string(cfg.Permissions.Policy)
}

func (s *Service) refreshAgentPolicy() {
	if s.agent == nil {
		return
	}
	cfg := s.store.Snapshot()
	s.agent.SetGuardPolicy(EffectiveGuardPolicy(cfg, DetectedGuards(cfg)))
	s.agent.SetPermissionRules(cfg.Permissions.Rules)
	s.agent.SetGrantsPath(s.grantsPath())
	s.agent.SetSandbox(cfg.Sandbox)
}

// Checks the executable again, synchronously, with the configured path.
func (s *Service) CheckPi() PiStatus {
	s.startPiDiscovery()
	cfg := s.store.Snapshot()
	shellpath.Refresh()
	st := piinfo.Discover(context.Background(), cfg.PiPath, cfg.PiBundled)
	s.setPi(st)
	return s.piStatus()
}

// SetPiPath stores an explicit executable and rechecks it. An empty path
// clears the explicit choice and the forced bundled choice, so automatic
// discovery runs.
func (s *Service) SetPiPath(path string) (PiStatus, error) {
	path = strings.TrimSpace(path)
	if path != "" {
		abs, err := filepath.Abs(path)
		if err != nil {
			return PiStatus{}, err
		}
		path = abs
	}
	if err := s.store.Update(func(c *settings.Settings) error {
		c.PiPath = path
		c.PiBundled = false
		return nil
	}); err != nil {
		return PiStatus{}, err
	}
	return s.CheckPi(), nil
}

// SetPiBundled forces the copy that ships with the app and clears an explicit
// path. It rechecks the result.
func (s *Service) SetPiBundled() (PiStatus, error) {
	if err := s.store.Update(func(c *settings.Settings) error {
		c.PiPath = ""
		c.PiBundled = true
		return nil
	}); err != nil {
		return PiStatus{}, err
	}
	return s.CheckPi(), nil
}

// ChooseProject shows a directory picker and adds the result to recents.
// It returns a zero Workspace when the user cancels.
func (s *Service) ChooseProject(ctx context.Context) (Workspace, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent:            mygo.CallerWindow(ctx),
		Title:             "Open a project",
		ButtonLabel:       "Open",
		Directory:         true,
		CreateDirectories: true,
	})
	if err != nil || len(paths) == 0 {
		return Workspace{}, err
	}
	return s.OpenProject(paths[0])
}

// OpenProject validates and records a workspace.
func (s *Service) OpenProject(path string) (Workspace, error) {
	abs, err := normalizeDir(path)
	if err != nil {
		return Workspace{}, err
	}
	ws := Workspace{Path: abs, Name: filepath.Base(abs), LastOpened: time.Now()}
	err = s.store.Update(func(c *settings.Settings) error {
		next := c.Recents[:0]
		for _, r := range c.Recents {
			if canonicalPath(r.Path) != abs {
				next = append(next, r)
			}
		}
		next = append(next, settings.Recent{Path: abs, Name: ws.Name, LastOpened: ws.LastOpened})
		sort.SliceStable(next, func(i, j int) bool { return next[i].LastOpened.After(next[j].LastOpened) })
		if len(next) > 20 {
			next = next[:20]
		}
		c.Recents = next
		c.LastWorkspace = abs
		return nil
	})
	if err != nil {
		return Workspace{}, err
	}
	s.refreshAgentPolicy()
	s.SyncAgentSettings()
	return ws, nil
}

// RemoveRecent forgets a workspace without deleting any files. It works after
// the project folder is gone, so a stale entry can always be cleared.
func (s *Service) RemoveRecent(path string) error {
	path = strings.TrimSpace(path)
	if path == "" {
		return errors.New("empty path")
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	abs = canonicalPath(abs)
	if err := s.store.Update(func(c *settings.Settings) error {
		next := c.Recents[:0]
		for _, r := range c.Recents {
			if canonicalPath(r.Path) != abs {
				next = append(next, r)
			}
		}
		c.Recents = next
		if canonicalPath(c.LastWorkspace) == abs {
			c.LastWorkspace = ""
		}
		return nil
	}); err != nil {
		return err
	}
	s.refreshAgentPolicy()
	s.SyncAgentSettings()
	return nil
}

// SetTheme persists the appearance choice.
func (s *Service) SetTheme(theme string) error {
	t := settings.Theme(theme)
	if t != settings.ThemeSystem && t != settings.ThemeLight && t != settings.ThemeDark {
		return fmt.Errorf("unknown theme %q", theme)
	}
	if err := s.store.Update(func(c *settings.Settings) error {
		c.Theme = t
		return nil
	}); err != nil {
		return err
	}
	ApplyTheme(t)
	return nil
}

// ApplyTheme forces the app appearance. Pages follow it through
// prefers-color-scheme, so CSS needs no separate theme class.
func ApplyTheme(t settings.Theme) {
	switch t {
	case settings.ThemeLight:
		mygo.Theme.SetSource(mygo.ThemeLight)
	case settings.ThemeDark:
		mygo.Theme.SetSource(mygo.ThemeDark)
	default:
		mygo.Theme.SetSource(mygo.ThemeSystem)
	}
}

// SetPreferences persists small UI preferences in one call.
type Preferences struct {
	ShowWidgets   *bool   `json:"showWidgets,omitempty"`
	Notifications *bool   `json:"notifications,omitempty"`
	Palette       *string `json:"palette,omitempty"`
	CodeFontSize  *int    `json:"codeFontSize,omitempty"`
	UIFontSize    *int    `json:"uiFontSize,omitempty"`
	SendOnEnter   *bool   `json:"sendOnEnter,omitempty"`
	Language      *string `json:"language,omitempty"`
	Policy        *string `json:"policy,omitempty"`
	GuardDisabled *bool   `json:"guardDisabled,omitempty"`
	GuardForce    *bool   `json:"guardForce,omitempty"`
	PiConfigHash  *string `json:"piConfigHash,omitempty"`
	PlanMode      *string `json:"planMode,omitempty"`
	GoalMode      *string `json:"goalMode,omitempty"`
	Sandbox       *bool   `json:"sandbox,omitempty"`
	Rules         *string `json:"rules,omitempty"`
	CheckInterval *int    `json:"checkInterval,omitempty"`

	ShowUpdateButton  *bool `json:"showUpdateButton,omitempty"`
	ResumeAfterUpdate *bool `json:"resumeAfterUpdate,omitempty"`
	BlockWhileRunning *bool `json:"blockWhileRunning,omitempty"`

	// Roles replaces the whole role map when non-nil. Send an empty object to
	// clear every role.
	Roles map[string]settings.Role `json:"roles,omitempty"`
	// Presets replaces the whole preset list when non-nil.
	Presets []settings.Preset `json:"presets,omitempty"`
	// SpendCap sets the per-run cost limit in USD. Zero disables it.
	SpendCap *float64 `json:"spendCap,omitempty"`
	// MemoryEnabled turns the local memory store on or off.
	MemoryEnabled *bool `json:"memoryEnabled,omitempty"`
	// MemorySource selects the memory provider: "pis" or an external package.
	MemorySource *string `json:"memorySource,omitempty"`
	// ComputerDisabled and BrowserDisabled block every tool call for that
	// control surface in new chats.
	ComputerDisabled *bool `json:"computerDisabled,omitempty"`
	BrowserDisabled  *bool `json:"browserDisabled,omitempty"`
	// Prewalk, Advisor, Voice, and Compaction replace the whole section.
	Prewalk *settings.PrewalkSettings `json:"prewalk,omitempty"`
	Advisor *settings.AdvisorSettings `json:"advisor,omitempty"`
	Voice   *settings.VoiceSettings   `json:"voice,omitempty"`
	// Compaction sets the token threshold and mid-turn checks.
	Compaction *settings.CompactionSettings `json:"compaction,omitempty"`
	// StreamRules replaces the whole rule list when non-nil.
	StreamRules *[]settings.StreamRule `json:"streamRules,omitempty"`
	// Keybindings replaces the whole map when non-nil.
	Keybindings *map[string]string `json:"keybindings,omitempty"`
	// VimMode enables Vim keys in the prompt editor.
	VimMode *bool `json:"vimMode,omitempty"`
	// OnboardingDismissed hides the first-launch checklist.
	OnboardingDismissed *bool `json:"onboardingDismissed,omitempty"`
	// WebSearch enables the opt-in web search tool.
	WebSearch *bool `json:"webSearch,omitempty"`
}

// menuRefresh rebuilds the native menu after keybinding changes. main sets
// it; it is a package variable so it is not part of the IPC surface.
var menuRefresh func()

// SetMenuRefresh registers the native menu rebuild callback.
func SetMenuRefresh(fn func()) { menuRefresh = fn }

// SetPreferences applies non-nil preference fields.
func (s *Service) SetPreferences(p Preferences) error {
	err := s.store.Update(func(c *settings.Settings) error {
		if p.ShowWidgets != nil {
			c.ShowWidgets = *p.ShowWidgets
		}
		if p.Notifications != nil {
			c.Notifications = *p.Notifications
		}
		if p.Palette != nil {
			pal := settings.Palette(*p.Palette)
			if !pal.Valid() {
				return fmt.Errorf("unknown palette %q", *p.Palette)
			}
			c.Palette = pal
		}
		if p.CodeFontSize != nil && *p.CodeFontSize >= 10 && *p.CodeFontSize <= 22 {
			c.CodeFontSize = *p.CodeFontSize
		}
		if p.UIFontSize != nil && *p.UIFontSize >= 11 && *p.UIFontSize <= 22 {
			c.UIFontSize = *p.UIFontSize
		}
		if p.SendOnEnter != nil {
			c.SendOnEnter = *p.SendOnEnter
		}
		if p.Language != nil {
			lang := *p.Language
			if lang != "auto" && lang != "en" && lang != "zh" {
				return fmt.Errorf("unknown language %q", lang)
			}
			c.Language = lang
		}
		if p.Sandbox != nil {
			if *p.Sandbox && !sandbox.Supported() {
				return errors.New("the sandbox needs macOS with sandbox-exec or Linux with bubblewrap (bwrap)")
			}
			c.Sandbox = *p.Sandbox
		}
		if p.Policy != nil {
			pol := settings.PermissionPolicy(*p.Policy)
			if pol != settings.PolicySmart && pol != settings.PolicyAsk && pol != settings.PolicyAllow {
				return fmt.Errorf("unknown permission policy %q", *p.Policy)
			}
			c.Permissions.Policy = pol
		}
		if p.GuardDisabled != nil {
			c.Permissions.Disabled = *p.GuardDisabled
		}
		if p.GuardForce != nil {
			c.Permissions.Force = *p.GuardForce
		}
		if p.Rules != nil {
			rules, err := permissions.Parse(*p.Rules)
			if err != nil {
				return err
			}
			lines := make([]string, len(rules))
			for i, rule := range rules {
				lines[i] = rule.String()
			}
			c.Permissions.Rules = strings.Join(lines, "\n")
		}
		if p.PiConfigHash != nil {
			c.PiConfigHash = *p.PiConfigHash
		}
		if p.PlanMode != nil {
			mode := *p.PlanMode
			if mode != "" && mode != guard.PlanModePis && mode != guard.PlanModeOff && mode != guard.PlanModePlannotator && mode != guard.PlanModePiPlan && !validDeclaredMode(mode) {
				return fmt.Errorf("unknown plan mode %q", mode)
			}
			c.PlanMode = mode
		}
		if p.GoalMode != nil {
			mode := *p.GoalMode
			if mode != "" && mode != guard.GoalModePis && mode != guard.GoalModeOff && mode != guard.GoalModeGoalX && mode != guard.GoalModeCodex && !validDeclaredMode(mode) {
				return fmt.Errorf("unknown goal mode %q", mode)
			}
			c.GoalMode = mode
		}
		if p.CheckInterval != nil {
			if !settings.ValidCheckInterval(*p.CheckInterval) {
				return fmt.Errorf("unknown update interval %d", *p.CheckInterval)
			}
			c.CheckInterval = *p.CheckInterval
		}
		if p.ShowUpdateButton != nil {
			c.ShowUpdateButton = *p.ShowUpdateButton
		}
		if p.ResumeAfterUpdate != nil {
			c.ResumeAfterUpdate = *p.ResumeAfterUpdate
		}
		if p.BlockWhileRunning != nil {
			c.BlockUpdateWhileRunning = *p.BlockWhileRunning
		}
		if p.Roles != nil {
			if err := settings.ValidateRoles(p.Roles); err != nil {
				return err
			}
			c.Roles = settings.CleanRoles(p.Roles)
		}
		if p.Presets != nil {
			if err := settings.ValidatePresets(p.Presets); err != nil {
				return err
			}
			c.Presets = settings.CleanPresets(p.Presets)
		}
		if p.SpendCap != nil {
			if *p.SpendCap < 0 || *p.SpendCap > 10000 {
				return fmt.Errorf("spend cap %v is out of range", *p.SpendCap)
			}
			c.SpendCap = *p.SpendCap
		}
		if p.MemoryEnabled != nil {
			c.Memory.Enabled = *p.MemoryEnabled
		}
		if p.MemorySource != nil {
			source := strings.TrimSpace(*p.MemorySource)
			if !settings.ValidMemorySource(source) {
				return fmt.Errorf("unknown memory source %q", source)
			}
			c.Memory.Source = source
		}
		if p.ComputerDisabled != nil {
			c.ComputerDisabled = *p.ComputerDisabled
		}
		if p.BrowserDisabled != nil {
			c.BrowserDisabled = *p.BrowserDisabled
		}
		if p.Prewalk != nil {
			next := *p.Prewalk
			next.Into = strings.TrimSpace(next.Into)
			if len(next.Into) > 120 {
				return errors.New("prewalk target is too long")
			}
			next.Source = strings.TrimSpace(next.Source)
			if !settings.ValidPrewalkSource(next.Source) {
				return fmt.Errorf("unknown prewalk source %q", next.Source)
			}
			c.Prewalk = next
		}
		if p.Advisor != nil {
			next := *p.Advisor
			next.Role = strings.TrimSpace(next.Role)
			if next.Role != "" && !settings.ValidRoleID(next.Role) {
				return fmt.Errorf("unknown advisor role %q", next.Role)
			}
			next.ReviewMode = strings.TrimSpace(next.ReviewMode)
			if next.ReviewMode == "" {
				next.ReviewMode = "turn"
			}
			if next.ReviewMode != "turn" && next.ReviewMode != "agent-end" {
				return fmt.Errorf("unknown advisor mode %q", next.ReviewMode)
			}
			if next.ReviewInterval <= 0 {
				next.ReviewInterval = 1
			}
			if next.ReviewInterval > 20 {
				return errors.New("advisor review interval is too large")
			}
			if len(next.Watch) > 4000 {
				return errors.New("advisor watch text is too long")
			}
			next.Source = strings.TrimSpace(next.Source)
			if !settings.ValidAdvisorSource(next.Source) {
				return fmt.Errorf("unknown advisor source %q", next.Source)
			}
			c.Advisor = next
		}
		if p.Voice != nil {
			next := *p.Voice
			next.DictationKey = strings.TrimSpace(next.DictationKey)
			if len(next.DictationKey) > 60 || len(next.Voice) > 80 {
				return errors.New("voice setting is too long")
			}
			c.Voice = next
		}
		if p.Compaction != nil {
			next := *p.Compaction
			if next.ThresholdTokens < 0 || next.ThresholdTokens > 10_000_000 {
				return fmt.Errorf("compaction threshold %d is out of range", next.ThresholdTokens)
			}
			c.Compaction = next
		}
		if p.StreamRules != nil {
			if err := settings.ValidateStreamRules(*p.StreamRules); err != nil {
				return err
			}
			c.StreamRules = settings.CleanStreamRules(*p.StreamRules)
		}
		if p.Keybindings != nil {
			if err := settings.ValidateKeybindings(*p.Keybindings); err != nil {
				return err
			}
			c.Keybindings = map[string]string{}
			for action, combo := range *p.Keybindings {
				combo = strings.TrimSpace(combo)
				if combo != "" {
					c.Keybindings[action] = combo
				}
			}
		}
		if p.VimMode != nil {
			c.VimMode = *p.VimMode
		}
		if p.OnboardingDismissed != nil {
			c.OnboardingDismissed = *p.OnboardingDismissed
		}
		if p.WebSearch != nil {
			c.WebSearch = *p.WebSearch
		}
		return nil
	})
	if err == nil {
		s.refreshAgentPolicy()
		s.SyncAgentSettings()
		ApplyLanguage(s.store.Snapshot().Language)
		if (p.Keybindings != nil || p.Language != nil) && menuRefresh != nil {
			menuRefresh()
		}
	}
	return err
}

// SyncAgentSettings passes settings the manager reads at session start. Call
// it after changing roles, the spend cap, or memory, and once at launch.
func (s *Service) SyncAgentSettings() {
	if s.agent == nil {
		return
	}
	cfg := s.store.Snapshot()
	active := guard.ActiveIntegrations(
		sessions.AgentDir(),
		cfg.LastWorkspace,
		workspaceTrusted(cfg, cfg.LastWorkspace),
	)
	s.agent.SetRoles(cfg.Roles)
	s.agent.SetSpendCap(cfg.SpendCap)
	s.agent.SetMemory(filepath.Join(s.dir, "memory.jsonl"), localMemoryEnabled(cfg, active))
	agent.SetWebSearch(s.agent, cfg.WebSearch)
	agent.SetFeatures(s.agent, bridgeFeatures(cfg, active))
}

// resolveSessionSettings computes workspace-dependent settings for one new
// session. A session can start in a workspace other than LastWorkspace, and pi
// packages can change outside PiS, so the manager calls this at every start.
func (s *Service) resolveSessionSettings(cwd string, trusted bool, detected []guard.GuardPackage) agent.SessionSettings {
	cfg := s.store.Snapshot()
	active := guard.ActiveIntegrations(sessions.AgentDir(), cwd, trusted)
	return agent.SessionSettings{
		Features:      bridgeFeatures(cfg, active),
		MemoryEnabled: localMemoryEnabled(cfg, active),
		GuardPolicy:   EffectiveGuardPolicy(cfg, detected),
	}
}

// isBuiltinSource reports whether source selects the built-in PiS provider.
func isBuiltinSource(source string) bool {
	return source == "" || source == settings.SourcePis
}

// integrationActive reports whether a known package mode is configured in pi.
func integrationActive(packages []guard.IntegrationPackage, mode string) bool {
	if isBuiltinSource(mode) {
		return false
	}
	for _, pkg := range packages {
		if pkg.Mode == mode && pkg.Active {
			return true
		}
	}
	return false
}

// localMemoryEnabled reports whether PiS local memory runs. A selected
// external package falls back to local memory when pi no longer loads it.
func localMemoryEnabled(cfg settings.Settings, active guard.Integrations) bool {
	if !cfg.Memory.Enabled {
		return false
	}
	return isBuiltinSource(cfg.Memory.Source) || !integrationActive(active.Memory, cfg.Memory.Source)
}

// bridgeFeatures resolves settings into the environment values the bridge reads.
func bridgeFeatures(cfg settings.Settings, active guard.Integrations) agent.RuntimeFeatures {
	out := agent.RuntimeFeatures{
		CompactionThreshold: cfg.Compaction.ThresholdTokens,
		CompactionMidTurn:   cfg.Compaction.MidTurn,
		ComputerDisabled:    cfg.ComputerDisabled,
		BrowserDisabled:     cfg.BrowserDisabled,
	}
	out.PrewalkEnabled = cfg.Prewalk.Enabled
	out.PrewalkInto = cfg.Prewalk.Into
	out.PrewalkExternal = !isBuiltinSource(cfg.Prewalk.Source) &&
		integrationActive(active.Prewalk, cfg.Prewalk.Source)
	if cfg.Prewalk.Enabled && !out.PrewalkExternal {
		into := cfg.Prewalk.Into
		if into == "" {
			into = "smol"
		}
		if choice, ok := resolveModelRef(cfg.Roles, into); ok {
			out.PrewalkTarget = encodeModel(choice)
		}
	}
	builtinAdvisor := isBuiltinSource(cfg.Advisor.Source) ||
		!integrationActive(active.Advisor, cfg.Advisor.Source)
	if cfg.Advisor.Enabled && builtinAdvisor {
		role := cfg.Advisor.Role
		if role == "" {
			role = "advisor"
		}
		choice, ok := resolveModelRef(cfg.Roles, role)
		if !ok {
			if choice, ok = resolveModelRef(cfg.Roles, "slow"); !ok {
				choice = settings.ModelChoice{}
			}
		}
		if !choice.Empty() {
			mode := cfg.Advisor.ReviewMode
			if mode == "" {
				mode = "turn"
			}
			interval := cfg.Advisor.ReviewInterval
			if interval <= 0 {
				interval = 1
			}
			payload, _ := json.Marshal(map[string]any{
				"model":    choice,
				"role":     role,
				"mode":     mode,
				"interval": interval,
				"watch":    cfg.Advisor.Watch,
			})
			out.Advisor = string(payload)
		}
	}
	if len(cfg.StreamRules) > 0 {
		if payload, err := json.Marshal(cfg.StreamRules); err == nil {
			out.StreamRules = string(payload)
		}
	}
	roleModels := map[string]settings.ModelChoice{}
	for name, role := range cfg.Roles {
		if !role.Model.Empty() {
			roleModels[name] = role.Model
		}
	}
	if len(roleModels) > 0 {
		if payload, err := json.Marshal(roleModels); err == nil {
			out.RoleModels = string(payload)
		}
	}
	return out
}

func resolveModelRef(roles map[string]settings.Role, ref string) (settings.ModelChoice, bool) {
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

func encodeModel(choice settings.ModelChoice) string {
	payload, _ := json.Marshal(choice)
	return string(payload)
}

var (
	activeLanguageMu sync.RWMutex
	activeLanguage   = "en"
)

// ApplyLanguage sets the native shell language and the updater window.
// "auto" follows the system language, limited to the languages PiS has. It
// also records the active preference so the native menu follows a workspace
// override.
func ApplyLanguage(language string) {
	activeLanguageMu.Lock()
	activeLanguage = language
	activeLanguageMu.Unlock()
	mygo.App.SetLanguages("en", "zh-Hans")
	switch language {
	case "zh":
		mygo.App.SetLocale("zh-Hans")
	case "auto":
		mygo.App.SetLocale("")
	default:
		mygo.App.SetLocale("en")
	}
}

// ActiveLocale resolves the locale currently applied to the native shell.
func ActiveLocale() string {
	activeLanguageMu.RLock()
	language := activeLanguage
	activeLanguageMu.RUnlock()
	return ResolveLocale(language)
}

// ResolveLocale picks the language the page shows. "auto" uses the language
// the app currently shows, which follows the system while no language is
// chosen. Before the main loop starts, it falls back to the process locale
// so unit tests and early callers do not block.
func ResolveLocale(language string) string {
	switch language {
	case "zh":
		return "zh"
	case "en":
		return "en"
	}
	done := make(chan string, 1)
	go func() { done <- mygo.App.Locale() }()
	select {
	case tag := <-done:
		if strings.HasPrefix(strings.ToLower(tag), "zh") {
			return "zh"
		}
		return "en"
	case <-time.After(50 * time.Millisecond):
	}
	for _, name := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		if strings.HasPrefix(strings.ToLower(os.Getenv(name)), "zh") {
			return "zh"
		}
	}
	return "en"
}

// Notify shows a native completion notification when the user enabled them.
// id groups notifications by session; title and body are truncated by the
// platform, but are bounded here so a long session name cannot bloat state.
func (s *Service) Notify(id, title, body string) error {
	if !s.store.Snapshot().Notifications {
		return nil
	}
	title = strings.TrimSpace(title)
	body = strings.TrimSpace(body)
	if title == "" {
		title = "PiS"
	}
	if len([]rune(title)) > 120 {
		title = string([]rune(title)[:119]) + "…"
	}
	if len([]rune(body)) > 240 {
		body = string([]rune(body)[:239]) + "…"
	}
	if !mygo.NotificationsSupported() {
		return errors.New("desktop notifications are not available in this build")
	}
	return mygo.NewNotification(mygo.NotificationOptions{
		ID:    "session:" + strings.TrimSpace(id),
		Title: title,
		Body:  body,
		Group: "PiS sessions",
	}).Show()
}

// Reveal shows a path in the file manager. It never opens the file with its
// default application, which could execute a script or app bundle.
func (s *Service) Reveal(path string) error {
	if path == "" {
		return errors.New("empty path")
	}
	mygo.Shell.ShowItemInFolder(path)
	return nil
}

// OpenExternal opens an http(s) or mailto URL with the system handler.
func (s *Service) OpenExternal(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return err
	}
	if u.Scheme != "http" && u.Scheme != "https" && u.Scheme != "mailto" {
		return fmt.Errorf("refusing to open scheme %q", u.Scheme)
	}
	return mygo.Shell.OpenExternal(u.String())
}

// Diagnostics returns paths and versions for a support report.
func (s *Service) Diagnostics() Diagnostics {
	d := Diagnostics{
		AppVersion: mygo.App.Version(),
		Platform:   osPlatform(),
		Arch:       osArch(),
		DataDir:    s.dir,
		Settings:   filepath.Join(s.dir, "settings.json"),
		LogDir:     filepath.Join(s.dir, "logs"),
		Pi:         s.piStatus(),
	}
	if err := s.store.LoadError(); err != nil {
		d.SettingsErr = err.Error()
	}
	d.Notes = []string{
		"Logs contain operational metadata only; prompts and credentials are never written.",
		"pi owns sessions, auth, models, and its own settings.",
	}
	return d
}

// piRetry is the pause before each follow-up discovery after a failed one. The
// first login shell can be blocked by a macOS permission prompt (iCloud-synced
// rc files), so a failed probe is not final until pi answers. The last gap
// repeats: one probe a minute costs little, and it is how the app recovers
// without a manual check.
var piRetry = []time.Duration{5 * time.Second, 10 * time.Second, 20 * time.Second, 30 * time.Second, time.Minute}

func (s *Service) startPiDiscovery() {
	s.mu.Lock()
	if s.piStarted {
		s.mu.Unlock()
		return
	}
	s.piStarted = true
	s.pi = PiStatus{Checking: true}
	s.mu.Unlock()
	go func() {
		for attempt := 0; ; attempt++ {
			if pause := retryPause(attempt); pause > 0 {
				time.Sleep(pause)
			}
			cfg := s.store.Snapshot()
			shellpath.Refresh()
			st := piinfo.Discover(context.Background(), cfg.PiPath, cfg.PiBundled)
			// The path or bundled choice may have changed while this probe ran;
			// a result computed without it must not win. Look again.
			if latest := s.store.Snapshot(); latest.PiPath != cfg.PiPath || latest.PiBundled != cfg.PiBundled {
				continue
			}
			// A manual check may have found pi while this probe ran; do not
			// overwrite that result with a stale failure.
			if !st.Usable() && s.piStatus().Usable() {
				return
			}
			s.setPi(st)
			PiStatusEvent.Broadcast(PiStatusChanged{Status: s.piStatus()})
			if !retryPiDiscovery(st, cfg.PiPath) {
				return
			}
		}
	}()
}

// retryPause returns the pause before the given attempt. Attempts past the
// schedule keep the last gap: a stale probe that skips ahead must not index
// out of it.
func retryPause(attempt int) time.Duration {
	if attempt <= 0 {
		return 0
	}
	return piRetry[min(attempt, len(piRetry))-1]
}

// retryPiDiscovery reports whether another discovery could change the result. A
// pinned path is deterministic, and so is a version the binary itself reported.
// A missing pi, and a pi that was found but could not run, are not: both can come
// from an incomplete login-shell PATH.
func retryPiDiscovery(st piinfo.Status, explicit string) bool {
	return explicit == "" && !st.Usable() && st.Version == ""
}

func (s *Service) setPi(st piinfo.Status) {
	if s.agent != nil {
		if st.Usable() {
			s.agent.SetExecutable(st.Path)
		} else {
			s.agent.SetExecutable("")
		}
	}
	s.mu.Lock()
	s.pi = PiStatus{
		Found:      st.Found,
		Path:       st.Path,
		Version:    st.Version,
		Compatible: st.Compatible,
		Error:      st.Error,
		Source:     st.Source,
		Checking:   false,
	}
	s.mu.Unlock()
}

func (s *Service) piStatus() PiStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.pi
}

func recents(cfg settings.Settings) []Workspace {
	out := make([]Workspace, 0, len(cfg.Recents))
	seen := map[string]bool{}
	for _, r := range cfg.Recents {
		path := canonicalPath(r.Path)
		if path == "" || seen[path] {
			continue
		}
		seen[path] = true
		out = append(out, Workspace{Path: path, Name: filepath.Base(path), LastOpened: r.LastOpened})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].LastOpened.After(out[j].LastOpened) })
	return out
}

func normalizeDir(path string) (string, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return "", errors.New("empty path")
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	// macOS exposes /tmp as a symlink to /private/tmp. pi records the real
	// path in session files, so keep recents and workspace comparisons in the
	// same canonical form.
	abs = canonicalPath(abs)
	info, err := os.Stat(abs)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", fmt.Errorf("%s is not a directory", abs)
	}
	return abs, nil
}

// canonicalPath resolves symlinks. A path that no longer exists resolves
// through its parent, so a deleted project keeps the same identity.
func canonicalPath(path string) string {
	if path == "" {
		return ""
	}
	path = filepath.Clean(path)
	if resolved, err := filepath.EvalSymlinks(path); err == nil {
		return resolved
	}
	dir, base := filepath.Split(path)
	if base != "" {
		if resolved, err := filepath.EvalSymlinks(dir); err == nil {
			return filepath.Join(resolved, base)
		}
	}
	return path
}
