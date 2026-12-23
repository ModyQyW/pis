package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"

	"pis/internal/agent"
	"pis/internal/guard"
	"pis/internal/permissions"
	"pis/internal/sandbox"
	"pis/internal/sessions"
	"pis/internal/settings"
)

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

// SetPreferences persists small UI preferences in one call.
type Preferences struct {
	ShowWidgets    *bool    `json:"showWidgets,omitempty"`
	Notifications  *bool    `json:"notifications,omitempty"`
	Palette        *string  `json:"palette,omitempty"`
	CodeFontSize   *int     `json:"codeFontSize,omitempty"`
	CodeFontFamily *string  `json:"codeFontFamily,omitempty"`
	UIFontSize     *int     `json:"uiFontSize,omitempty"`
	TextFontFamily *string  `json:"textFontFamily,omitempty"`
	TextFontSize   *float64 `json:"textFontSize,omitempty"`
	SendOnEnter    *bool    `json:"sendOnEnter,omitempty"`
	Language       *string  `json:"language,omitempty"`
	Policy         *string  `json:"policy,omitempty"`
	GuardDisabled  *bool    `json:"guardDisabled,omitempty"`
	GuardForce     *bool    `json:"guardForce,omitempty"`
	PiConfigHash   *string  `json:"piConfigHash,omitempty"`
	PlanMode       *string  `json:"planMode,omitempty"`
	GoalMode       *string  `json:"goalMode,omitempty"`
	CheckpointMode *string  `json:"checkpointMode,omitempty"`
	Sandbox        *bool    `json:"sandbox,omitempty"`
	Rules          *string  `json:"rules,omitempty"`
	CheckInterval  *int     `json:"checkInterval,omitempty"`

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
		if p.CodeFontFamily != nil {
			family := strings.TrimSpace(*p.CodeFontFamily)
			if !settings.ValidCodeFontFamily(family) {
				return fmt.Errorf("unknown code font family %q", *p.CodeFontFamily)
			}
			c.CodeFontFamily = family
		}
		if p.UIFontSize != nil && *p.UIFontSize >= 11 && *p.UIFontSize <= 22 {
			c.UIFontSize = *p.UIFontSize
		}
		if p.TextFontFamily != nil {
			family := strings.TrimSpace(*p.TextFontFamily)
			if !settings.ValidTextFontFamily(family) {
				return fmt.Errorf("unknown text font family %q", *p.TextFontFamily)
			}
			c.TextFontFamily = family
		}
		if p.TextFontSize != nil {
			if !settings.ValidTextFontSize(*p.TextFontSize) {
				return fmt.Errorf("text font size %v is out of range", *p.TextFontSize)
			}
			c.TextFontSize = *p.TextFontSize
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
		if p.CheckpointMode != nil {
			mode := *p.CheckpointMode
			if mode != "" && mode != guard.CheckpointModePis && mode != guard.CheckpointModeOff && mode != guard.CheckpointModeRewind && !validDeclaredMode(mode) {
				return fmt.Errorf("unknown checkpoint mode %q", mode)
			}
			c.CheckpointMode = mode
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
		if p.BlockWhileRunning != nil {
			s.broadcastUpdate()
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
