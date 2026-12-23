package app

import (
	"path/filepath"
	"time"

	"github.com/egoist/mygo"

	"pis/internal/guard"
	"pis/internal/permissions"
	"pis/internal/sandbox"
	"pis/internal/sessions"
	"pis/internal/settings"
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
	Checkpoint CheckpointStatus  `json:"checkpoint"`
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

// CheckpointStatus reports which checkpoint implementation runs. An installed
// checkpoint package replaces the built-in Git tag checkpoints only when the
// user picks it.
type CheckpointStatus struct {
	Mode      string                    `json:"mode"`
	Installed []guard.CheckpointPackage `json:"installed"`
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
		Checkpoint:   checkpointStatusFor(cfg, report.Checkpoint),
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

func checkpointStatusFor(cfg settings.Settings, installed []guard.CheckpointPackage) CheckpointStatus {
	mode := cfg.CheckpointMode
	if mode == "" {
		mode = guard.CheckpointModePis
	}
	if mode != guard.CheckpointModePis && mode != guard.CheckpointModeOff {
		found := false
		for _, pkg := range installed {
			if pkg.Mode == mode {
				found = true
				break
			}
		}
		if !found {
			mode = guard.CheckpointModePis
		}
	}
	return CheckpointStatus{Mode: mode, Installed: installed}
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
