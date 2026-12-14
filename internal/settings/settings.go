// Package settings stores PiS's own preferences. It never touches pi's
// configuration or session files.
package settings

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Version is the current settings schema version.
const Version = 5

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
)

// Valid reports whether p is a known built-in palette.
func (p Palette) Valid() bool {
	switch p {
	case PaletteAmber, PaletteGraphite, PaletteTeal, PaletteInk:
		return true
	}
	return false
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
	Permissions   Permissions              `json:"permissions"`
	PiPath        string                   `json:"piPath,omitempty"`
	// PiBundled forces the pi copy that ships with the app. An explicit
	// PiPath still wins. A false value uses a compatible installed pi first.
	// An older file without the field keeps the automatic order.
	PiBundled     bool   `json:"piBundled,omitempty"`
	ShowWidgets   bool   `json:"showWidgets"`
	Notifications bool   `json:"notifications"`
	CodeFontSize  int    `json:"codeFontSize"`
	UIFontSize    int    `json:"uiFontSize"`
	SendOnEnter   bool   `json:"sendOnEnter"`
	Language      string `json:"language"`
	// Sandbox wraps each pi process in an OS sandbox so a command cannot
	// write outside the project. Off by default. An older file without the
	// field keeps it off, so the schema needs no new version.
	Sandbox bool `json:"sandbox"`
	// PiConfigHash records the pi configuration the user confirmed. An empty
	// value means pi's configuration was not reviewed yet.
	PiConfigHash string `json:"piConfigHash,omitempty"`
	// PlanMode selects the plan implementation: "pis" for the built-in mode,
	// or a detected planning package. An empty value means "pis".
	PlanMode string `json:"planMode,omitempty"`
	// GoalMode selects the goal implementation: "pis" for the built-in
	// standing goal, "off", or a detected goal package. An empty value means
	// "pis".
	GoalMode string `json:"goalMode,omitempty"`
	// CheckInterval is the number of minutes between automatic update checks.
	// The updater plugin reads it once, at launch.
	CheckInterval int `json:"checkInterval"`
	// ShowUpdateButton shows a top-bar button when an update is ready.
	ShowUpdateButton bool `json:"showUpdateButton"`
	// ResumeAfterUpdate reopens the active chat after a restart for an update.
	ResumeAfterUpdate bool `json:"resumeAfterUpdate"`
	// BlockUpdateWhileRunning refuses to download or restart an update while a
	// session runs.
	BlockUpdateWhileRunning bool `json:"blockUpdateWhileRunning"`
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
		Permissions:             Permissions{Policy: PolicySmart},
		ShowWidgets:             false,
		Notifications:           true,
		CodeFontSize:            13,
		UIFontSize:              14,
		SendOnEnter:             true,
		Language:                "auto",
		CheckInterval:           DefaultCheckInterval,
		ShowUpdateButton:        true,
		ResumeAfterUpdate:       true,
		BlockUpdateWhileRunning: true,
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
	if cfg.UIFontSize < 11 || cfg.UIFontSize > 22 {
		cfg.UIFontSize = def.UIFontSize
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
	return cfg
}

// Snapshot returns a copy for the UI.
func (s *Store) Snapshot() Settings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	cfg := s.cfg
	cfg.Recents = append([]Recent(nil), s.cfg.Recents...)
	cfg.Trust = make(map[string]TrustDecision, len(s.cfg.Trust))
	for k, v := range s.cfg.Trust {
		cfg.Trust[k] = v
	}
	return cfg
}

// LoadError reports a non-fatal load failure.
func (s *Store) LoadError() error {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.loadErr
}

// Update applies fn and writes atomically. A write error leaves the in-memory
// value changed but reports the failure; the next Update retries.
func (s *Store) Update(fn func(*Settings) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cfg := s.cfg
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
