// Package settings stores PiS's own preferences. It never touches pi's
// configuration or session files.
package settings

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Version is the current settings schema version.
const Version = 12

// Theme is the application appearance.
type Theme string

const (
	ThemeSystem Theme = "system"
	ThemeLight  Theme = "light"
	ThemeDark   Theme = "dark"
)

// Palette is the built-in color palette id.
type Palette string

const (
	PaletteAmber    Palette = "amber"
	PaletteGraphite Palette = "graphite"
	PaletteTeal     Palette = "teal"
	PaletteInk      Palette = "ink"
	PaletteRose     Palette = "rose"
	PaletteOlive    Palette = "olive"
	PalettePlum     Palette = "plum"
	PaletteForest   Palette = "forest"
)

// Valid reports whether p is a known built-in palette.
func (p Palette) Valid() bool {
	switch p {
	case PaletteAmber, PaletteGraphite, PaletteTeal, PaletteInk,
		PaletteRose, PaletteOlive, PalettePlum, PaletteForest:
		return true
	}
	return false
}

// CodeFontFamilies are the built-in font family ids for code.
var CodeFontFamilies = []string{
	"system", "sf-mono", "jetbrains-mono", "fira-code",
	"cascadia-code", "ibm-plex-mono", "menlo", "consolas",
}

// TextFontFamilies are the built-in font family ids for non-code text.
var TextFontFamilies = []string{
	"system", "sf-pro", "segoe", "inter", "noto-sans", "ibm-plex", "serif",
}

// ValidCodeFontFamily reports whether id is a built-in code font family.
func ValidCodeFontFamily(id string) bool {
	for _, family := range CodeFontFamilies {
		if id == family {
			return true
		}
	}
	return false
}

// ValidTextFontFamily reports whether id is a built-in text font family.
func ValidTextFontFamily(id string) bool {
	for _, family := range TextFontFamilies {
		if id == family {
			return true
		}
	}
	return false
}

// Text font size limits and default, in pixels.
const (
	DefaultTextFontSize = 13.5
	MinTextFontSize     = 12
	MaxTextFontSize     = 18
)

// ValidTextFontSize reports whether size is inside the supported range.
func ValidTextFontSize(size float64) bool {
	return size >= MinTextFontSize && size <= MaxTextFontSize
}

// CheckIntervals are the automatic update intervals, in minutes.
var CheckIntervals = []int{30, 60, 120, 240, 480, 720, 1440}

// DefaultCheckInterval checks for updates once a day.
const DefaultCheckInterval = 1440

// ValidCheckInterval reports whether minutes is one of CheckIntervals.
func ValidCheckInterval(minutes int) bool {
	for _, v := range CheckIntervals {
		if v == minutes {
			return true
		}
	}
	return false
}

// PermissionPolicy selects how the bridge extension treats tool calls.
type PermissionPolicy string

const (
	// PolicySmart asks only for risky or out-of-workspace actions.
	PolicySmart PermissionPolicy = "smart"
	// PolicyAsk asks for every tool call.
	PolicyAsk PermissionPolicy = "ask"
	// PolicyAllow allows everything; the bridge still asks nothing.
	PolicyAllow PermissionPolicy = "allow"
)

// ModelChoice is one model and an optional thinking level.
type ModelChoice struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
	Thinking string `json:"thinking,omitempty"`
}

// Empty reports whether no model is chosen.
func (c ModelChoice) Empty() bool { return c.Provider == "" || c.Model == "" }

// Role is the primary model for a job plus fallbacks tried when it fails.
type Role struct {
	Model     ModelChoice   `json:"model"`
	Fallbacks []ModelChoice `json:"fallbacks,omitempty"`
}

// Preset is a named model choice the user can apply in one click.
type Preset struct {
	Name  string      `json:"name"`
	Model ModelChoice `json:"model"`
}

// RoleIDs are the jobs a model can be assigned to. Not every id is consumed
// yet; the picker still stores a choice so a later release can use it.
var RoleIDs = []string{
	"default", "smol", "slow", "vision", "plan", "commit", "task", "advisor", "judge", "review",
}

// ValidRoleID reports whether id is a known role.
func ValidRoleID(id string) bool {
	for _, role := range RoleIDs {
		if role == id {
			return true
		}
	}
	return false
}

// ValidThinking reports whether level is a thinking level pi accepts.
func ValidThinking(level string) bool {
	switch level {
	case "", "off", "minimal", "low", "medium", "high", "xhigh", "max":
		return true
	}
	return false
}

// Source ids select the memory, prewalk, and advisor providers. An empty
// value means the built-in PiS implementation.
const (
	SourcePis              = "pis"
	MemorySourcePis        = SourcePis
	MemorySourcePiHermes   = "pi-hermes-memory"
	MemorySourcePiMemory   = "pi-memory"
	PrewalkSourcePis       = SourcePis
	PrewalkSourcePiPrewalk = "pi-prewalk"
	AdvisorSourcePis       = SourcePis
	AdvisorSourcePiFlow    = "pi-advisor-flow"
	AdvisorSourceRpiv      = "rpiv-advisor"
)

// MemorySettings controls PiS's local memory store and selects an external
// memory package when one runs instead.
type MemorySettings struct {
	// Enabled exposes the local memory tools and injects saved entries. Off
	// by default so a new install does not spend context or store notes.
	Enabled bool `json:"enabled"`
	// Source is the memory provider: "pis" (or empty) for local notes, or an
	// installed package mode. Local tools stay off while a package runs.
	Source string `json:"source,omitempty"`
}

// PrewalkSettings configures the model handoff after a planning turn.
type PrewalkSettings struct {
	Enabled bool `json:"enabled"`
	// Into is a role id or provider/model[:thinking]. Empty means "smol".
	Into string `json:"into,omitempty"`
	// Source is "pis" (or empty) for the built-in handoff, or "pi-prewalk"
	// when @oisin-ee/pi-prewalk handles the handoff instead.
	Source string `json:"source,omitempty"`
}

// AdvisorSettings configures the second model that reviews a live run.
type AdvisorSettings struct {
	Enabled        bool   `json:"enabled"`
	Role           string `json:"role,omitempty"`
	Watch          string `json:"watch,omitempty"`
	ReviewMode     string `json:"reviewMode,omitempty"`
	ReviewInterval int    `json:"reviewInterval,omitempty"`
	// Source is "pis" (or empty) for the built-in reviewer, or an external
	// advisor package mode. Built-in review stays off while a package runs.
	Source string `json:"source,omitempty"`
}

// ValidMemorySource reports whether source is a known memory provider.
func ValidMemorySource(source string) bool {
	switch source {
	case "", MemorySourcePis, MemorySourcePiHermes, MemorySourcePiMemory:
		return true
	}
	return false
}

// ValidPrewalkSource reports whether source is a known prewalk provider.
func ValidPrewalkSource(source string) bool {
	switch source {
	case "", PrewalkSourcePis, PrewalkSourcePiPrewalk:
		return true
	}
	return false
}

// ValidAdvisorSource reports whether source is a known advisor provider.
func ValidAdvisorSource(source string) bool {
	switch source {
	case "", AdvisorSourcePis, AdvisorSourcePiFlow, AdvisorSourceRpiv:
		return true
	}
	return false
}

// VoiceSettings configures dictation and spoken replies.
type VoiceSettings struct {
	Enabled      bool   `json:"enabled"`
	DictationKey string `json:"dictationKey,omitempty"`
	SpeakReplies bool   `json:"speakReplies,omitempty"`
	Voice        string `json:"voice,omitempty"`
}

// CompactionSettings configures automatic compaction checks.
type CompactionSettings struct {
	ThresholdTokens int  `json:"thresholdTokens,omitempty"`
	MidTurn         bool `json:"midTurn,omitempty"`
}

// StreamRule stops model output or a tool call that matches a pattern.
type StreamRule struct {
	Name    string `json:"name,omitempty"`
	Pattern string `json:"pattern"`
	// Scope is "text", "tool", or "tool:<name>". Empty means "text".
	Scope  string `json:"scope,omitempty"`
	Action string `json:"action,omitempty"`
	// Message is the correction the model receives.
	Message string `json:"message"`
}

// ValidateStreamRules checks patterns and actions before they reach the bridge.
func ValidateStreamRules(rules []StreamRule) error {
	if len(rules) > 50 {
		return errors.New("too many stream rules")
	}
	for i, rule := range rules {
		if len(rule.Pattern) > 512 {
			return fmt.Errorf("stream rule %d pattern is too long", i+1)
		}
		pattern := strings.TrimSpace(rule.Pattern)
		if pattern == "" {
			return fmt.Errorf("stream rule %d has no pattern", i+1)
		}
		if _, err := regexp.Compile(pattern); err != nil {
			return fmt.Errorf("stream rule %d pattern: %w", i+1, err)
		}
		if !jsCompatiblePattern(pattern) {
			return fmt.Errorf("stream rule %d pattern uses syntax that JavaScript does not support", i+1)
		}
		if strings.TrimSpace(rule.Message) == "" {
			return fmt.Errorf("stream rule %d has no message", i+1)
		}
		if len(rule.Message) > 2000 {
			return fmt.Errorf("stream rule %d message is too long", i+1)
		}
		if len(rule.Name) > 80 {
			return fmt.Errorf("stream rule %d name is too long", i+1)
		}
		scope := strings.TrimSpace(rule.Scope)
		if scope != "" && scope != "text" && scope != "tool" && !strings.HasPrefix(scope, "tool:") {
			return fmt.Errorf("stream rule %d has unknown scope %q", i+1, rule.Scope)
		}
		if strings.HasPrefix(scope, "tool:") && len(strings.TrimPrefix(scope, "tool:")) == 0 {
			return fmt.Errorf("stream rule %d tool scope needs a tool name", i+1)
		}
		action := strings.TrimSpace(rule.Action)
		if action != "" && action != "block" && action != "remind" {
			return fmt.Errorf("stream rule %d has unknown action %q", i+1, rule.Action)
		}
	}
	return nil
}

// jsCompatiblePattern rejects Go regexp syntax that the bridge cannot compile
// with JavaScript RegExp. The bridge supports one leading (?i) flag.
func jsCompatiblePattern(pattern string) bool {
	check := pattern
	if strings.HasPrefix(check, "(?i)") {
		check = check[4:]
	}
	// Go accepts \A and \z, but JavaScript uses ^ and $. Named groups in Go
	// use (?P<name>), while JavaScript uses (?<name>).
	escaped := false
	inClass := false
	for i := 0; i < len(check); i++ {
		c := check[i]
		if escaped {
			escaped = false
			switch c {
			case 'A', 'Z', 'z', 'p', 'P', 'Q', 'E', 'a':
				return false
			case 'x':
				// Go accepts \x{41}; JavaScript without the u flag does not.
				if i+1 < len(check) && check[i+1] == '{' {
					return false
				}
			}
			continue
		}
		if c == '\\' {
			escaped = true
			continue
		}
		if inClass && c == '[' && i+1 < len(check) && check[i+1] == ':' {
			// Go accepts POSIX classes such as [[:alpha:]]. JavaScript does not.
			return false
		}
		if c == '[' {
			inClass = true
			continue
		}
		if c == ']' && inClass {
			inClass = false
			continue
		}
		if inClass || c != '(' || i+2 >= len(check) || check[i+1] != '?' {
			continue
		}
		// Reject Go-only (?P<name>) and inline flags other than a leading (?i).
		if check[i+2] == 'P' && i+3 < len(check) && check[i+3] == '<' {
			return false
		}
		if strings.ContainsRune("imsxU-", rune(check[i+2])) {
			return false
		}
	}
	return true
}

// CleanStreamRules trims fields and fills the default name, scope, and action.
func CleanStreamRules(rules []StreamRule) []StreamRule {
	out := make([]StreamRule, 0, len(rules))
	for i, rule := range rules {
		rule.Name = strings.TrimSpace(rule.Name)
		if rule.Name == "" {
			rule.Name = fmt.Sprintf("rule %d", i+1)
		}
		rule.Pattern = strings.TrimSpace(rule.Pattern)
		rule.Scope = strings.TrimSpace(rule.Scope)
		if rule.Scope == "" {
			rule.Scope = "text"
		}
		rule.Action = strings.TrimSpace(rule.Action)
		if rule.Action == "" {
			rule.Action = "block"
		}
		rule.Message = strings.TrimSpace(rule.Message)
		out = append(out, rule)
	}
	return out
}

var keybindingName = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9]{0,31}$`)

// ValidateKeybindings rejects oversized or malformed shortcut overrides.
// Every override needs a primary modifier so it cannot intercept typing.
func ValidateKeybindings(bindings map[string]string) error {
	if len(bindings) > 50 {
		return errors.New("too many keybindings")
	}
	for action, combo := range bindings {
		if !keybindingName.MatchString(action) {
			return fmt.Errorf("invalid keybinding action %q", action)
		}
		if combo == "" {
			continue
		}
		if len(combo) > 60 || strings.ContainsAny(combo, "\r\n") {
			return fmt.Errorf("invalid keybinding for %s", action)
		}
		parts := strings.Split(combo, "+")
		if len(parts) < 2 {
			return fmt.Errorf("invalid keybinding for %s", action)
		}
		hasModifier := false
		key := ""
		for _, part := range parts {
			p := strings.ToLower(strings.TrimSpace(part))
			if p == "" {
				return fmt.Errorf("invalid keybinding for %s", action)
			}
			switch p {
			case "mod", "meta", "cmd", "command", "ctrl", "control", "alt", "option":
				hasModifier = true
			case "shift":
			default:
				if key != "" {
					return fmt.Errorf("invalid keybinding for %s", action)
				}
				key = p
			}
		}
		if !hasModifier || key == "" {
			return fmt.Errorf("invalid keybinding for %s: add a modifier key", action)
		}
	}
	return nil
}

var profileName = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,31}$`)

// ValidProfileName reports whether a named profile is safe for a folder name.
func ValidProfileName(name string) bool {
	return name == "" || profileName.MatchString(name)
}

// Recent is a project the user opened before.
type Recent struct {
	Path       string    `json:"path"`
	Name       string    `json:"name"`
	LastOpened time.Time `json:"lastOpened"`
}

// TrustDecision is the app's project trust choice. It is not pi's trust store.
type TrustDecision string

const (
	TrustUnknown   TrustDecision = ""
	TrustTrusted   TrustDecision = "trusted"
	TrustUntrusted TrustDecision = "untrusted"
)

// Settings is the on-disk shape.
type Settings struct {
	Version       int                      `json:"version"`
	Theme         Theme                    `json:"theme"`
	Palette       Palette                  `json:"palette"`
	LastWorkspace string                   `json:"lastWorkspace,omitempty"`
	Recents       []Recent                 `json:"recents"`
	Trust         map[string]TrustDecision `json:"trust"`
	// TrustResources records the fingerprint of the trust-requiring resources
	// at each trusted decision. A new set of resources needs a new decision.
	TrustResources map[string]string `json:"trustResources,omitempty"`
	Permissions    Permissions       `json:"permissions"`
	PiPath         string            `json:"piPath,omitempty"`
	// PiBundled forces the pi copy that ships with the app. An explicit
	// PiPath still wins. A false value uses a compatible installed pi first.
	// An older file without the field keeps the automatic order.
	PiBundled      bool    `json:"piBundled,omitempty"`
	ShowWidgets    bool    `json:"showWidgets"`
	Notifications  bool    `json:"notifications"`
	CodeFontSize   int     `json:"codeFontSize"`
	CodeFontFamily string  `json:"codeFontFamily"`
	UIFontSize     int     `json:"uiFontSize"`
	TextFontFamily string  `json:"textFontFamily"`
	TextFontSize   float64 `json:"textFontSize"`
	SendOnEnter    bool    `json:"sendOnEnter"`
	Language       string  `json:"language"`
	// Sandbox wraps each pi process in an OS sandbox so a command cannot
	// write outside the project. Off by default. An older file without the
	// field keeps it off, so the schema needs no new version.
	Sandbox bool `json:"sandbox"`
	// PiConfigHash records the pi configuration the user confirmed. An empty
	// value means pi's configuration was not reviewed yet.
	PiConfigHash string `json:"piConfigHash,omitempty"`
	// PlanMode selects the plan implementation: "pis" for the built-in mode,
	// "off" to hide the Plan button, or a detected planning package. An empty
	// value means "pis".
	PlanMode string `json:"planMode,omitempty"`
	// GoalMode selects the goal implementation: "pis" for the built-in
	// standing goal, "off", or a detected goal package. An empty value means
	// "pis".
	GoalMode string `json:"goalMode,omitempty"`
	// CheckpointMode selects the checkpoint implementation: "pis" for built-in
	// Git tag checkpoints, "off" to disable them, or a detected checkpoint
	// package such as "pi-rewind". An empty value means "pis".
	CheckpointMode string `json:"checkpointMode,omitempty"`
	// ComputerDisabled blocks every computer-control tool call in new chats
	// through the bridge. Off by default, so tools stay available.
	ComputerDisabled bool `json:"computerDisabled,omitempty"`
	// BrowserDisabled blocks every browser-control tool call in new chats
	// through the bridge. Off by default, so tools stay available.
	BrowserDisabled bool `json:"browserDisabled,omitempty"`
	// CheckInterval is the number of minutes between automatic update checks.
	// The updater plugin reads it once, at launch.
	CheckInterval int `json:"checkInterval"`
	// ShowUpdateButton shows a top-bar button when an update is ready.
	ShowUpdateButton bool `json:"showUpdateButton"`
	// ResumeAfterUpdate reopens the active chat after a restart for an update.
	ResumeAfterUpdate bool `json:"resumeAfterUpdate"`
	// BlockUpdateWhileRunning refuses to check, download, or restart an update
	// while a session runs.
	BlockUpdateWhileRunning bool `json:"blockUpdateWhileRunning"`
	// Roles assigns models to jobs. A missing role uses pi's current model.
	Roles map[string]Role `json:"roles,omitempty"`
	// Presets are named model choices shown in the model picker.
	Presets []Preset `json:"presets,omitempty"`
	// SpendCap is the maximum cost in USD for one run. Zero disables the cap.
	SpendCap float64 `json:"spendCap,omitempty"`
	// Memory configures the local memory store.
	Memory MemorySettings `json:"memory"`
	// Prewalk switches to another model after the first edit.
	Prewalk PrewalkSettings `json:"prewalk"`
	// Advisor runs a reviewer model on the live conversation.
	Advisor AdvisorSettings `json:"advisor"`
	// Voice configures dictation and spoken replies in the page.
	Voice VoiceSettings `json:"voice"`
	// Compaction sets a token threshold and mid-turn checks.
	Compaction CompactionSettings `json:"compaction"`
	// StreamRules watch assistant text and tool calls for a pattern.
	StreamRules []StreamRule `json:"streamRules,omitempty"`
	// Keybindings map a page action to a key combination.
	Keybindings map[string]string `json:"keybindings,omitempty"`
	// VimMode enables normal and insert modes in the prompt editor.
	VimMode bool `json:"vimMode,omitempty"`
	// Profile selects a named pi agent directory. Empty uses the default.
	Profile string `json:"profile,omitempty"`
	// OnboardingDismissed records that the user closed the first-launch
	// checklist. A fresh install keeps the checklist visible.
	OnboardingDismissed bool `json:"onboardingDismissed,omitempty"`
	// WebSearch enables the opt-in pis_web_search bridge tool. The fetch and
	// document tools are always available and use the same safe transport.
	WebSearch bool `json:"webSearch,omitempty"`
}

// Permissions configures the bundled bridge guard.
type Permissions struct {
	Policy PermissionPolicy `json:"policy"`
	// Disabled lets a user rely on another guard extension.
	Disabled bool `json:"disabled"`
	// Force enables PiS's guard even when another guard is detected.
	Force bool `json:"force"`
	// Rules is the one-rule-per-line text passed to the bridge. An older
	// file without the field keeps an empty rule set.
	Rules string `json:"rules"`
}

// Defaults returns the initial settings.
func Defaults() Settings {
	return Settings{
		Version:                 Version,
		Theme:                   ThemeSystem,
		Palette:                 PaletteAmber,
		Recents:                 []Recent{},
		Trust:                   map[string]TrustDecision{},
		TrustResources:          map[string]string{},
		Permissions:             Permissions{Policy: PolicySmart},
		ShowWidgets:             false,
		Notifications:           true,
		CodeFontSize:            13,
		CodeFontFamily:          "system",
		UIFontSize:              14,
		TextFontFamily:          "system",
		TextFontSize:            DefaultTextFontSize,
		SendOnEnter:             true,
		Language:                "auto",
		CheckInterval:           DefaultCheckInterval,
		ShowUpdateButton:        true,
		ResumeAfterUpdate:       true,
		BlockUpdateWhileRunning: true,
		Roles:                   map[string]Role{},
		Presets:                 []Preset{},
		Memory:                  MemorySettings{Enabled: false},
		Keybindings:             map[string]string{},
	}
}

// Store is a concurrency-safe settings file. A failed load returns defaults
// and an error; the file is not overwritten until an explicit Update.
type Store struct {
	mu   sync.RWMutex
	path string
	cfg  Settings
	// loadErr is reported to diagnostics; it does not block the app.
	loadErr error
}

// Open loads settings from dir/settings.json, creating defaults when absent.
func Open(dir string) (*Store, error) {
	s := &Store{path: filepath.Join(dir, "settings.json"), cfg: Defaults()}
	data, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		s.loadErr = fmt.Errorf("read settings: %w", err)
		return s, s.loadErr
	}
	var cfg Settings
	if err := json.Unmarshal(data, &cfg); err != nil {
		s.loadErr = fmt.Errorf("parse settings: %w", err)
		return s, s.loadErr
	}
	s.cfg = merge(Defaults(), cfg)
	return s, nil
}

// merge fills missing fields and keeps valid values. A zero version is an
// older/unknown file; defaults win for safety.
func merge(def, cfg Settings) Settings {
	if cfg.Version < Version {
		// sendOnEnter arrived in version 2; older files must keep sending.
		if cfg.Version < 2 {
			cfg.SendOnEnter = def.SendOnEnter
		}
		// palettes arrived in version 3; older files keep the amber default.
		if cfg.Version < 3 {
			cfg.Palette = def.Palette
		}
		// planMode arrived in version 4; older files keep the built-in mode.
		if cfg.Version < 4 {
			cfg.PlanMode = ""
		}
		// Update behavior arrived in version 5; older files get the defaults,
		// because a zero interval or a false security switch is not a choice
		// the user made.
		if cfg.Version < 5 {
			cfg.CheckInterval = def.CheckInterval
			cfg.ShowUpdateButton = def.ShowUpdateButton
			cfg.ResumeAfterUpdate = def.ResumeAfterUpdate
			cfg.BlockUpdateWhileRunning = def.BlockUpdateWhileRunning
		}
		// Version 7 records the resource set for each trusted project. Earlier
		// files have no set to compare, so PiS asks again.
		if cfg.Version < 7 {
			cfg.Trust = map[string]TrustDecision{}
			cfg.TrustResources = nil
		}
		// Version 8 adds workflow settings, stream rules, keybindings, Vim
		// mode, and profiles. Older files get the defaults.
		if cfg.Version < 8 {
			cfg.Prewalk = def.Prewalk
			cfg.Advisor = def.Advisor
			cfg.Voice = def.Voice
			cfg.Compaction = def.Compaction
			cfg.StreamRules = nil
			cfg.Keybindings = def.Keybindings
			cfg.VimMode = def.VimMode
			cfg.Profile = def.Profile
		}
		// Version 9 adds first-launch checklist state. Older files keep the
		// checklist visible as a new install would.
		if cfg.Version < 9 {
			cfg.OnboardingDismissed = false
		}
		// Version 10 adds the opt-in web search tool. Older files keep it off.
		if cfg.Version < 10 {
			cfg.WebSearch = false
		}
		// Version 11 adds checkpointMode. Older files keep the built-in mode.
		if cfg.Version < 11 {
			cfg.CheckpointMode = ""
		}
		// Version 12 adds font families and a body text size. Older files
		// keep the system fonts and the default body text size.
		if cfg.Version < 12 {
			cfg.CodeFontFamily = def.CodeFontFamily
			cfg.TextFontFamily = def.TextFontFamily
			cfg.TextFontSize = def.TextFontSize
		}
		cfg.Version = Version
	}
	if cfg.Theme != ThemeLight && cfg.Theme != ThemeDark {
		cfg.Theme = def.Theme
	}
	if !cfg.Palette.Valid() {
		cfg.Palette = def.Palette
	}
	if cfg.Permissions.Policy != PolicyAsk && cfg.Permissions.Policy != PolicyAllow {
		cfg.Permissions.Policy = def.Permissions.Policy
	}
	if cfg.CodeFontSize < 10 || cfg.CodeFontSize > 22 {
		cfg.CodeFontSize = def.CodeFontSize
	}
	if !ValidCodeFontFamily(cfg.CodeFontFamily) {
		cfg.CodeFontFamily = def.CodeFontFamily
	}
	if cfg.UIFontSize < 11 || cfg.UIFontSize > 22 {
		cfg.UIFontSize = def.UIFontSize
	}
	if !ValidTextFontFamily(cfg.TextFontFamily) {
		cfg.TextFontFamily = def.TextFontFamily
	}
	if !ValidTextFontSize(cfg.TextFontSize) {
		cfg.TextFontSize = def.TextFontSize
	}
	if cfg.Language != "en" && cfg.Language != "zh" && cfg.Language != "auto" {
		cfg.Language = def.Language
	}
	if !ValidCheckInterval(cfg.CheckInterval) {
		cfg.CheckInterval = def.CheckInterval
	}
	if cfg.Recents == nil {
		cfg.Recents = []Recent{}
	}
	if cfg.Trust == nil {
		cfg.Trust = map[string]TrustDecision{}
	}
	if cfg.TrustResources == nil {
		cfg.TrustResources = map[string]string{}
	}
	if cfg.Keybindings == nil {
		cfg.Keybindings = map[string]string{}
	}
	if !ValidProfileName(cfg.Profile) {
		cfg.Profile = ""
	}
	if len(cfg.StreamRules) > 0 {
		clean := make([]StreamRule, 0, len(cfg.StreamRules))
		for _, rule := range cfg.StreamRules {
			if ValidateStreamRules([]StreamRule{rule}) != nil {
				continue
			}
			clean = append(clean, rule)
			if len(clean) == 50 {
				break
			}
		}
		cfg.StreamRules = CleanStreamRules(clean)
	}
	if len(cfg.Keybindings) > 0 {
		clean := map[string]string{}
		for action, combo := range cfg.Keybindings {
			combo = strings.TrimSpace(combo)
			if combo == "" {
				continue
			}
			if ValidateKeybindings(map[string]string{action: combo}) != nil {
				continue
			}
			if len(clean) == 50 {
				break
			}
			clean[action] = combo
		}
		cfg.Keybindings = clean
	}
	if len(cfg.Prewalk.Into) > 120 {
		cfg.Prewalk.Into = ""
	}
	if cfg.Advisor.ReviewMode != "turn" && cfg.Advisor.ReviewMode != "agent-end" {
		cfg.Advisor.ReviewMode = ""
	}
	if cfg.Advisor.ReviewInterval < 0 || cfg.Advisor.ReviewInterval > 20 {
		cfg.Advisor.ReviewInterval = 0
	}
	if len(cfg.Advisor.Watch) > 4000 {
		cfg.Advisor.Watch = ""
	}
	if !ValidMemorySource(cfg.Memory.Source) {
		cfg.Memory.Source = ""
	}
	if !ValidPrewalkSource(cfg.Prewalk.Source) {
		cfg.Prewalk.Source = ""
	}
	if !ValidAdvisorSource(cfg.Advisor.Source) {
		cfg.Advisor.Source = ""
	}
	if len(cfg.Voice.DictationKey) > 60 {
		cfg.Voice.DictationKey = ""
	}
	if len(cfg.Voice.Voice) > 80 {
		cfg.Voice.Voice = ""
	}
	if cfg.Compaction.ThresholdTokens < 0 || cfg.Compaction.ThresholdTokens > 10_000_000 {
		cfg.Compaction.ThresholdTokens = 0
	}
	cfg.Roles = CleanRoles(cfg.Roles)
	cfg.Presets = CleanPresets(cfg.Presets)
	if cfg.SpendCap < 0 || cfg.SpendCap > 10000 {
		cfg.SpendCap = 0
	}
	return cfg
}

// CleanRoles drops unknown role ids and incomplete choices. A role's
// fallbacks are capped at five and an unknown thinking level is cleared.
func CleanRoles(in map[string]Role) map[string]Role {
	out := make(map[string]Role, len(in))
	for id, role := range in {
		if !ValidRoleID(id) || role.Model.Empty() {
			continue
		}
		if !ValidThinking(role.Model.Thinking) {
			role.Model.Thinking = ""
		}
		role.Fallbacks = validChoices(role.Fallbacks)
		out[id] = role
	}
	return out
}

// ValidateRoles rejects a write that CleanRoles would silently drop.
func ValidateRoles(in map[string]Role) error {
	if len(in) > len(RoleIDs) {
		return errors.New("too many roles")
	}
	for id, role := range in {
		if !ValidRoleID(id) {
			return fmt.Errorf("unknown role %q", id)
		}
		if role.Model.Empty() {
			return fmt.Errorf("role %s has no model", id)
		}
		if !ValidThinking(role.Model.Thinking) {
			return fmt.Errorf("role %s has an unknown thinking level", id)
		}
		if len(role.Fallbacks) > 5 {
			return fmt.Errorf("role %s has more than 5 fallbacks", id)
		}
		for _, fallback := range role.Fallbacks {
			if fallback.Empty() {
				return fmt.Errorf("role %s has an incomplete fallback", id)
			}
			if !ValidThinking(fallback.Thinking) {
				return fmt.Errorf("role %s has an unknown fallback thinking level", id)
			}
		}
	}
	return nil
}

// ValidatePresets rejects a write that CleanPresets would silently drop.
func ValidatePresets(in []Preset) error {
	if len(in) > 50 {
		return errors.New("too many presets")
	}
	seen := map[string]bool{}
	for _, preset := range in {
		name := strings.TrimSpace(preset.Name)
		if name == "" {
			return errors.New("a preset needs a name")
		}
		if seen[name] {
			return fmt.Errorf("duplicate preset %q", name)
		}
		if preset.Model.Empty() {
			return fmt.Errorf("preset %q has no model", name)
		}
		if !ValidThinking(preset.Model.Thinking) {
			return fmt.Errorf("preset %q has an unknown thinking level", name)
		}
		seen[name] = true
	}
	return nil
}

// CleanPresets trims names, drops duplicates and incomplete choices, and
// caps the list at 50.
func CleanPresets(in []Preset) []Preset {
	out := make([]Preset, 0, len(in))
	seen := map[string]bool{}
	for _, preset := range in {
		name := strings.TrimSpace(preset.Name)
		if name == "" || seen[name] || preset.Model.Empty() || len(out) >= 50 {
			continue
		}
		if !ValidThinking(preset.Model.Thinking) {
			preset.Model.Thinking = ""
		}
		seen[name] = true
		preset.Name = name
		out = append(out, preset)
	}
	return out
}

// validChoices drops incomplete choices, caps the chain, and clears an
// unknown thinking level instead of rejecting the whole role.
func validChoices(in []ModelChoice) []ModelChoice {
	out := make([]ModelChoice, 0, len(in))
	for _, c := range in {
		if c.Empty() || len(out) >= 5 {
			continue
		}
		if !ValidThinking(c.Thinking) {
			c.Thinking = ""
		}
		out = append(out, c)
	}
	return out
}

// Snapshot returns a copy for the UI.
func (s *Store) Snapshot() Settings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return cloneSettings(s.cfg)
}

func cloneSettings(src Settings) Settings {
	cfg := src
	cfg.Recents = append([]Recent(nil), src.Recents...)
	cfg.Trust = make(map[string]TrustDecision, len(src.Trust))
	for k, v := range src.Trust {
		cfg.Trust[k] = v
	}
	cfg.TrustResources = make(map[string]string, len(src.TrustResources))
	for k, v := range src.TrustResources {
		cfg.TrustResources[k] = v
	}
	cfg.StreamRules = append([]StreamRule(nil), src.StreamRules...)
	cfg.Keybindings = make(map[string]string, len(src.Keybindings))
	for k, v := range src.Keybindings {
		cfg.Keybindings[k] = v
	}
	cfg.Roles = make(map[string]Role, len(src.Roles))
	for id, role := range src.Roles {
		role.Fallbacks = append([]ModelChoice(nil), role.Fallbacks...)
		cfg.Roles[id] = role
	}
	cfg.Presets = append([]Preset(nil), src.Presets...)
	return cfg
}

// LoadError reports a non-fatal load failure.
func (s *Store) LoadError() error {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.loadErr
}

// Update applies fn to a copy and writes atomically. A write error leaves the
// stored value unchanged and reports the failure.
func (s *Store) Update(fn func(*Settings) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cfg := cloneSettings(s.cfg)
	if err := fn(&cfg); err != nil {
		return err
	}
	if cfg.Version == 0 {
		cfg.Version = Version
	}
	if s.loadErr != nil {
		if err := preserveCorruptSettings(s.path); err != nil {
			return err
		}
	}
	if err := writeAtomic(s.path, cfg); err != nil {
		return err
	}
	s.cfg = cfg
	s.loadErr = nil
	return nil
}

// preserveCorruptSettings keeps the unreadable file next to the new one.
func preserveCorruptSettings(path string) error {
	backup := fmt.Sprintf("%s.corrupt-%d", path, time.Now().UnixNano())
	if err := os.Rename(path, backup); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("back up corrupt settings: %w", err)
	}
	return nil
}

func writeAtomic(path string, cfg Settings) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return fmt.Errorf("create settings directory: %w", err)
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return fmt.Errorf("encode settings: %w", err)
	}
	data = append(data, '\n')
	tmp, err := os.CreateTemp(filepath.Dir(path), ".settings-*.json")
	if err != nil {
		return fmt.Errorf("create settings temp: %w", err)
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("write settings: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return fmt.Errorf("sync settings: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close settings: %w", err)
	}
	if err := os.Chmod(name, 0o600); err != nil {
		return fmt.Errorf("chmod settings: %w", err)
	}
	if err := os.Rename(name, path); err != nil {
		return fmt.Errorf("replace settings: %w", err)
	}
	return nil
}
