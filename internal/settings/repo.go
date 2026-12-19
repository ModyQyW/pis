package settings

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"pis/internal/permissions"
)

// RepoConfigName is the repository settings file under .pis/.
const RepoConfigName = "settings.json"

// RepoConfig is an optional file in a workspace that overrides app settings.
// A nil field inherits the user value. The file is part of the repository, so
// absolute paths are allowed but relative roots resolve from the workspace.
type RepoConfig struct {
	Version     int          `json:"version,omitempty"`
	Theme       *Theme       `json:"theme,omitempty"`
	Palette     *Palette     `json:"palette,omitempty"`
	Language    *string      `json:"language,omitempty"`
	SendOnEnter *bool        `json:"sendOnEnter,omitempty"`
	Sandbox     *bool        `json:"sandbox,omitempty"`
	Permissions *Permissions `json:"permissions,omitempty"`
	ExtraRoots  []string     `json:"extraRoots,omitempty"`
	// Roles merges over user roles. Prewalk, compaction, and stream rules
	// replace the user values when set.
	Roles       map[string]Role     `json:"roles,omitempty"`
	Prewalk     *PrewalkSettings    `json:"prewalk,omitempty"`
	Compaction  *CompactionSettings `json:"compaction,omitempty"`
	StreamRules *[]StreamRule       `json:"streamRules,omitempty"`
}

// ResolvedSettings is the merged settings for one workspace plus the source
// of each overridable field.
type ResolvedSettings struct {
	Settings   Settings          `json:"settings"`
	Sources    map[string]string `json:"sources"`
	RepoPath   string            `json:"repoPath"`
	RepoExists bool              `json:"repoExists"`
	Repo       RepoConfig        `json:"repo"`
	ExtraRoots []string          `json:"extraRoots"`
	// Trusted reports whether security-affecting repository fields apply.
	// Cosmetic fields always merge; sandbox, permissions, and roots need trust.
	Trusted bool `json:"trusted"`
	// Locale is the resolved interface language for Settings.Language.
	Locale string `json:"locale"`
	Error  string `json:"error,omitempty"`
}

// Field source names used by the settings page.
const (
	SourceUser       = "user"
	SourceRepository = "repository"
)

const (
	maxRepoBytes = 256 << 10
	maxRepoRoots = 16
	maxRootLen   = 1024
)

// RepoPath returns the repository config path for a workspace.
func RepoPath(workspace string) string {
	return filepath.Join(workspace, ".pis", RepoConfigName)
}

// LoadRepo reads a repository config. A missing file is an empty config.
func LoadRepo(workspace string) (RepoConfig, bool, error) {
	workspace = strings.TrimSpace(workspace)
	if workspace == "" {
		return RepoConfig{}, false, errors.New("empty workspace")
	}
	abs, err := filepath.Abs(workspace)
	if err != nil {
		return RepoConfig{}, false, err
	}
	if err := rejectRepoLinks(abs); err != nil {
		return RepoConfig{}, false, err
	}
	path := RepoPath(abs)
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return RepoConfig{}, false, nil
	}
	if err != nil {
		return RepoConfig{}, false, err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return RepoConfig{}, false, errors.New("repository settings must not be a symbolic link")
	}
	if !info.Mode().IsRegular() {
		return RepoConfig{}, false, errors.New("repository settings must be a regular file")
	}
	if info.Size() > maxRepoBytes {
		return RepoConfig{}, false, errors.New("repository settings are too large")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return RepoConfig{}, false, err
	}
	var cfg RepoConfig
	if err := json.Unmarshal(data, &cfg); err != nil {
		return RepoConfig{}, false, fmt.Errorf("parse repository settings: %w", err)
	}
	clean, warnings := cleanRepo(cfg)
	if len(warnings) > 0 {
		return clean, true, errors.New(strings.Join(warnings, "; "))
	}
	return clean, true, nil
}

// ValidateRepo rejects values that LoadRepo would ignore or clean.
func ValidateRepo(cfg RepoConfig) error {
	if cfg.Theme != nil {
		if *cfg.Theme != ThemeSystem && *cfg.Theme != ThemeLight && *cfg.Theme != ThemeDark {
			return fmt.Errorf("unknown theme %q", *cfg.Theme)
		}
	}
	if cfg.Palette != nil && !cfg.Palette.Valid() {
		return fmt.Errorf("unknown palette %q", *cfg.Palette)
	}
	if cfg.Language != nil {
		lang := *cfg.Language
		if lang != "auto" && lang != "en" && lang != "zh" {
			return fmt.Errorf("unknown language %q", lang)
		}
	}
	if cfg.Permissions != nil {
		pol := cfg.Permissions.Policy
		if pol != PolicySmart && pol != PolicyAsk && pol != PolicyAllow {
			return fmt.Errorf("unknown permission policy %q", pol)
		}
		if _, err := permissions.Parse(cfg.Permissions.Rules); err != nil {
			return err
		}
	}
	roots, err := cleanRoots(cfg.ExtraRoots)
	if err != nil {
		return err
	}
	if len(roots) > maxRepoRoots {
		return fmt.Errorf("at most %d extra workspace roots are supported", maxRepoRoots)
	}
	if cfg.Roles != nil {
		if err := ValidateRoles(cfg.Roles); err != nil {
			return err
		}
	}
	if cfg.Prewalk != nil {
		into := strings.TrimSpace(cfg.Prewalk.Into)
		if len(into) > 120 || strings.ContainsAny(into, " \t\r\n") {
			return errors.New("invalid prewalk target")
		}
	}
	if cfg.Compaction != nil {
		t := cfg.Compaction.ThresholdTokens
		if t < 0 || t > 10_000_000 {
			return errors.New("compaction threshold is out of range")
		}
	}
	if cfg.StreamRules != nil {
		if err := ValidateStreamRules(*cfg.StreamRules); err != nil {
			return err
		}
	}
	return nil
}

// SaveRepo writes repository settings atomically. Only an explicit user
// action calls it.
func SaveRepo(workspace string, cfg RepoConfig) (RepoConfig, error) {
	workspace = strings.TrimSpace(workspace)
	if workspace == "" {
		return RepoConfig{}, errors.New("empty workspace")
	}
	abs, err := filepath.Abs(workspace)
	if err != nil {
		return RepoConfig{}, err
	}
	info, err := os.Stat(abs)
	if err != nil || !info.IsDir() {
		return RepoConfig{}, errors.New("workspace is not a directory")
	}
	cfg.Version = 1
	clean, warnings := cleanRepo(cfg)
	if len(warnings) > 0 {
		return RepoConfig{}, errors.New(strings.Join(warnings, "; "))
	}
	if err := ValidateRepo(clean); err != nil {
		return RepoConfig{}, err
	}
	if err := rejectRepoLinks(abs); err != nil {
		return RepoConfig{}, err
	}
	dir := filepath.Join(abs, ".pis")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return RepoConfig{}, err
	}
	data, err := json.MarshalIndent(clean, "", "  ")
	if err != nil {
		return RepoConfig{}, err
	}
	data = append(data, '\n')
	tmp, err := os.CreateTemp(dir, ".settings-*.json")
	if err != nil {
		return RepoConfig{}, err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return RepoConfig{}, err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return RepoConfig{}, err
	}
	if err := tmp.Close(); err != nil {
		return RepoConfig{}, err
	}
	if err := os.Chmod(name, 0o644); err != nil {
		return RepoConfig{}, err
	}
	if err := os.Rename(name, RepoPath(abs)); err != nil {
		return RepoConfig{}, err
	}
	return clean, nil
}

// rejectRepoLinks rejects a symlinked .pis directory or settings file so a
// repository cannot redirect PiS writes outside the workspace.
func rejectRepoLinks(workspace string) error {
	dir := filepath.Join(workspace, ".pis")
	info, err := os.Lstat(dir)
	if err == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return errors.New("repository settings directory must not be a symbolic link")
		}
		if !info.IsDir() {
			return errors.New("repository settings path is not a directory")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	path := RepoPath(workspace)
	info, err = os.Lstat(path)
	if err == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return errors.New("repository settings must not be a symbolic link")
		}
		if !info.Mode().IsRegular() {
			return errors.New("repository settings must be a regular file")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// cleanRepo trims roots and reports invalid optional fields. A malformed
// value is dropped with a warning instead of breaking the app.
func cleanRepo(cfg RepoConfig) (RepoConfig, []string) {
	var warnings []string
	if cfg.Theme != nil {
		if *cfg.Theme != ThemeSystem && *cfg.Theme != ThemeLight && *cfg.Theme != ThemeDark {
			warnings = append(warnings, fmt.Sprintf("unknown theme %q", *cfg.Theme))
			cfg.Theme = nil
		}
	}
	if cfg.Palette != nil && !cfg.Palette.Valid() {
		warnings = append(warnings, fmt.Sprintf("unknown palette %q", *cfg.Palette))
		cfg.Palette = nil
	}
	if cfg.Language != nil {
		lang := *cfg.Language
		if lang != "auto" && lang != "en" && lang != "zh" {
			warnings = append(warnings, fmt.Sprintf("unknown language %q", lang))
			cfg.Language = nil
		}
	}
	if cfg.Permissions != nil {
		pol := cfg.Permissions.Policy
		if pol != PolicySmart && pol != PolicyAsk && pol != PolicyAllow {
			warnings = append(warnings, fmt.Sprintf("unknown permission policy %q", pol))
			cfg.Permissions = nil
		} else if _, err := permissions.Parse(cfg.Permissions.Rules); err != nil {
			warnings = append(warnings, err.Error())
			cfg.Permissions = nil
		}
	}
	roots, err := cleanRoots(cfg.ExtraRoots)
	if err != nil {
		warnings = append(warnings, err.Error())
	} else if len(roots) > maxRepoRoots {
		warnings = append(warnings, fmt.Sprintf("at most %d extra workspace roots are supported", maxRepoRoots))
		cfg.ExtraRoots = roots[:maxRepoRoots]
	} else {
		cfg.ExtraRoots = roots
	}
	if cfg.Roles != nil {
		if err := ValidateRoles(cfg.Roles); err != nil {
			warnings = append(warnings, err.Error())
			cfg.Roles = nil
		} else {
			cfg.Roles = CleanRoles(cfg.Roles)
		}
	}
	if cfg.Prewalk != nil {
		into := strings.TrimSpace(cfg.Prewalk.Into)
		if len(into) > 120 || strings.ContainsAny(into, " \t\r\n") {
			warnings = append(warnings, "invalid prewalk target")
			cfg.Prewalk = nil
		} else {
			cfg.Prewalk.Into = into
			// The handoff source is a user-level choice. A project cannot
			// switch the built-in handoff back on behind an external package.
			cfg.Prewalk.Source = ""
		}
	}
	if cfg.Compaction != nil {
		t := cfg.Compaction.ThresholdTokens
		if t < 0 || t > 10_000_000 {
			warnings = append(warnings, "compaction threshold is out of range")
			cfg.Compaction = nil
		}
	}
	if cfg.StreamRules != nil {
		if err := ValidateStreamRules(*cfg.StreamRules); err != nil {
			warnings = append(warnings, err.Error())
			cfg.StreamRules = nil
		} else {
			cleaned := CleanStreamRules(*cfg.StreamRules)
			cfg.StreamRules = &cleaned
		}
	}
	return cfg, warnings
}

func cleanRoots(in []string) ([]string, error) {
	out := make([]string, 0, len(in))
	seen := map[string]bool{}
	for _, root := range in {
		root = strings.TrimSpace(root)
		if root == "" {
			continue
		}
		if len(root) > maxRootLen || strings.ContainsAny(root, "\r\n") {
			return nil, errors.New("invalid workspace root")
		}
		if seen[root] {
			continue
		}
		seen[root] = true
		out = append(out, root)
	}
	return out, nil
}

// ResolveSettings merges user settings with a repository config and records
// which source supplied each overridable field.
func ResolveSettings(user Settings, repo RepoConfig) (Settings, map[string]string) {
	eff := user
	sources := map[string]string{
		"theme":       SourceUser,
		"palette":     SourceUser,
		"language":    SourceUser,
		"sendOnEnter": SourceUser,
		"sandbox":     SourceUser,
		"permissions": SourceUser,
		"extraRoots":  SourceUser,
		"roles":       SourceUser,
		"prewalk":     SourceUser,
		"compaction":  SourceUser,
		"streamRules": SourceUser,
	}
	if repo.Theme != nil {
		eff.Theme = *repo.Theme
		sources["theme"] = SourceRepository
	}
	if repo.Palette != nil {
		eff.Palette = *repo.Palette
		sources["palette"] = SourceRepository
	}
	if repo.Language != nil {
		eff.Language = *repo.Language
		sources["language"] = SourceRepository
	}
	if repo.SendOnEnter != nil {
		eff.SendOnEnter = *repo.SendOnEnter
		sources["sendOnEnter"] = SourceRepository
	}
	if repo.Sandbox != nil {
		eff.Sandbox = *repo.Sandbox
		sources["sandbox"] = SourceRepository
	}
	if repo.Permissions != nil {
		eff.Permissions = *repo.Permissions
		sources["permissions"] = SourceRepository
	}
	if len(repo.ExtraRoots) > 0 {
		sources["extraRoots"] = SourceRepository
	}
	if repo.Roles != nil {
		merged := make(map[string]Role, len(eff.Roles)+len(repo.Roles))
		for id, role := range eff.Roles {
			merged[id] = role
		}
		for id, role := range repo.Roles {
			merged[id] = role
		}
		eff.Roles = merged
		sources["roles"] = SourceRepository
	}
	if repo.Prewalk != nil {
		prewalk := *repo.Prewalk
		prewalk.Source = eff.Prewalk.Source
		eff.Prewalk = prewalk
		sources["prewalk"] = SourceRepository
	}
	if repo.Compaction != nil {
		compaction := *repo.Compaction
		eff.Compaction = compaction
		sources["compaction"] = SourceRepository
	}
	if repo.StreamRules != nil {
		eff.StreamRules = append([]StreamRule(nil), (*repo.StreamRules)...)
		sources["streamRules"] = SourceRepository
	}
	return eff, sources
}

// ResolveRepo loads the repository config and returns the merged settings.
// A malformed file keeps user settings and reports the error. An untrusted
// workspace merges cosmetic fields only, so repository code cannot change
// sandbox, approvals, or extra roots before the user trusts the project.
func ResolveRepo(user Settings, workspace string, trusted bool) ResolvedSettings {
	path := ""
	if strings.TrimSpace(workspace) != "" {
		if abs, err := filepath.Abs(workspace); err == nil {
			path = RepoPath(abs)
		}
	}
	out := ResolvedSettings{
		Settings: user,
		Sources: map[string]string{
			"theme":       SourceUser,
			"palette":     SourceUser,
			"language":    SourceUser,
			"sendOnEnter": SourceUser,
			"sandbox":     SourceUser,
			"permissions": SourceUser,
			"extraRoots":  SourceUser,
			"roles":       SourceUser,
			"prewalk":     SourceUser,
			"compaction":  SourceUser,
			"streamRules": SourceUser,
		},
		RepoPath:   path,
		ExtraRoots: []string{},
		Trusted:    trusted,
	}
	repo, exists, err := LoadRepo(workspace)
	out.RepoExists = exists
	out.Repo = repo
	if err != nil {
		out.Error = err.Error()
	}
	if trusted {
		merged, sources := ResolveSettings(user, repo)
		out.Settings = merged
		out.Sources = sources
		out.ExtraRoots = ResolveRoots(workspace, repo.ExtraRoots)
	} else {
		cosmetic := RepoConfig{
			Theme:       repo.Theme,
			Palette:     repo.Palette,
			Language:    repo.Language,
			SendOnEnter: repo.SendOnEnter,
		}
		merged, sources := ResolveSettings(user, cosmetic)
		out.Settings = merged
		out.Sources = sources
	}
	return out
}

// ResolveRoots turns repository root entries into unique absolute directories.
// A relative entry resolves from the workspace. Missing folders are omitted.
func ResolveRoots(workspace string, roots []string) []string {
	out := []string{}
	base, err := filepath.Abs(workspace)
	if err != nil {
		return out
	}
	main := canonicalDir(base)
	seen := map[string]bool{main: true}
	for _, raw := range roots {
		root := strings.TrimSpace(raw)
		if root == "" {
			continue
		}
		if !filepath.IsAbs(root) {
			root = filepath.Join(base, root)
		}
		root = filepath.Clean(root)
		info, err := os.Stat(root)
		if err != nil || !info.IsDir() {
			continue
		}
		real := canonicalDir(root)
		if seen[real] {
			continue
		}
		seen[real] = true
		out = append(out, real)
	}
	return out
}

// RepoRoots returns the validated extra roots for a workspace without
// reporting a load error. An unreadable file gives no roots.
func RepoRoots(workspace string) []string {
	repo, _, err := LoadRepo(workspace)
	if err != nil {
		return []string{}
	}
	return ResolveRoots(workspace, repo.ExtraRoots)
}

func canonicalDir(path string) string {
	if resolved, err := filepath.EvalSymlinks(path); err == nil {
		return resolved
	}
	return filepath.Clean(path)
}
