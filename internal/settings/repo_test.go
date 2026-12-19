package settings

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestResolveSettingsReportsRepositorySources(t *testing.T) {
	user := Defaults()
	user.Theme = ThemeDark
	user.Palette = PaletteTeal
	user.Sandbox = false
	theme := ThemeLight
	pal := PaletteInk
	lang := "zh"
	sandbox := true
	policy := PolicyAsk
	repo := RepoConfig{
		Theme:       &theme,
		Palette:     &pal,
		Language:    &lang,
		Sandbox:     &sandbox,
		Permissions: &Permissions{Policy: policy, Rules: "deny bash(rm *)"},
		ExtraRoots:  []string{"../shared"},
	}
	eff, sources := ResolveSettings(user, repo)
	if eff.Theme != ThemeLight || eff.Palette != PaletteInk || eff.Language != "zh" || !eff.Sandbox {
		t.Fatalf("merged settings = %+v", eff)
	}
	if eff.Permissions.Policy != PolicyAsk || eff.Permissions.Rules != "deny bash(rm *)" {
		t.Fatalf("merged permissions = %+v", eff.Permissions)
	}
	for _, field := range []string{"theme", "palette", "language", "sandbox", "permissions", "extraRoots"} {
		if sources[field] != SourceRepository {
			t.Fatalf("source[%q] = %q, want repository", field, sources[field])
		}
	}
	if sources["sendOnEnter"] != SourceUser {
		t.Fatalf("inherited field source = %q", sources["sendOnEnter"])
	}
	if user.Theme != ThemeDark {
		t.Fatal("resolver mutated user settings")
	}
}

func TestSaveAndLoadRepoConfigAndRoots(t *testing.T) {
	root := t.TempDir()
	workspace := filepath.Join(root, "app")
	shared := filepath.Join(root, "shared")
	for _, dir := range []string{workspace, shared} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	theme := ThemeLight
	saved, err := SaveRepo(workspace, RepoConfig{
		Theme:      &theme,
		ExtraRoots: []string{"../shared", "../shared", ""},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(saved.ExtraRoots) != 1 || saved.ExtraRoots[0] != "../shared" {
		t.Fatalf("extra roots = %v", saved.ExtraRoots)
	}
	loaded, exists, err := LoadRepo(workspace)
	if err != nil || !exists {
		t.Fatalf("load: exists=%v err=%v", exists, err)
	}
	if loaded.Theme == nil || *loaded.Theme != ThemeLight {
		t.Fatalf("loaded = %+v", loaded)
	}
	roots := ResolveRoots(workspace, loaded.ExtraRoots)
	if len(roots) != 1 {
		t.Fatalf("resolved roots = %v", roots)
	}
	want, _ := filepath.EvalSymlinks(shared)
	if roots[0] != want {
		t.Fatalf("root = %q, want %q", roots[0], want)
	}
	// Missing folders are omitted instead of passed to a process.
	if got := ResolveRoots(workspace, []string{"missing"}); len(got) != 0 {
		t.Fatalf("missing root resolved: %v", got)
	}
	resolved := ResolveRepo(Defaults(), workspace, true)
	if resolved.Error != "" || !resolved.RepoExists || resolved.Sources["theme"] != SourceRepository {
		t.Fatalf("resolved = %+v", resolved)
	}
	if !resolved.Trusted {
		t.Fatal("trusted resolution reported untrusted")
	}
}

func TestUntrustedRepoKeepsSecurityFieldsFromUser(t *testing.T) {
	workspace := t.TempDir()
	shared := filepath.Join(t.TempDir(), "shared")
	if err := os.MkdirAll(shared, 0o755); err != nil {
		t.Fatal(err)
	}
	theme := ThemeLight
	sandbox := true
	if _, err := SaveRepo(workspace, RepoConfig{
		Theme:       &theme,
		Sandbox:     &sandbox,
		Permissions: &Permissions{Policy: PolicyAsk},
		ExtraRoots:  []string{shared},
	}); err != nil {
		t.Fatal(err)
	}
	user := Defaults()
	user.Sandbox = false
	resolved := ResolveRepo(user, workspace, false)
	if resolved.Trusted || resolved.Settings.Theme != ThemeLight {
		t.Fatalf("cosmetic theme should still merge: %+v", resolved)
	}
	if resolved.Settings.Sandbox || resolved.Settings.Permissions.Policy != user.Permissions.Policy {
		t.Fatalf("untrusted repo changed security fields: %+v", resolved.Settings)
	}
	if len(resolved.ExtraRoots) != 0 || resolved.Sources["extraRoots"] != SourceUser {
		t.Fatalf("untrusted repo added roots: %+v", resolved)
	}
	trusted := ResolveRepo(user, workspace, true)
	if !trusted.Settings.Sandbox || len(trusted.ExtraRoots) != 1 {
		t.Fatalf("trusted repo did not merge: %+v", trusted)
	}
}

func TestRepoConfigRejectsInvalidValuesAndSymlink(t *testing.T) {
	workspace := t.TempDir()
	bad := Theme("neon")
	if _, err := SaveRepo(workspace, RepoConfig{Theme: &bad}); err == nil {
		t.Fatal("unknown theme accepted")
	}
	if _, err := SaveRepo(workspace, RepoConfig{Permissions: &Permissions{Policy: PolicySmart, Rules: "permit bash"}}); err == nil {
		t.Fatal("invalid rule accepted")
	}
	if err := os.MkdirAll(filepath.Join(workspace, ".pis"), 0o755); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(t.TempDir(), "outside.json")
	if err := os.WriteFile(target, []byte(`{"theme":"light"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, RepoPath(workspace)); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	if _, _, err := LoadRepo(workspace); err == nil || !strings.Contains(err.Error(), "symbolic link") {
		t.Fatalf("symlinked repo config err = %v", err)
	}
}

func TestRepoWorkflowSettingsFollowTrustAndValidation(t *testing.T) {
	workspace := t.TempDir()
	user := Defaults()
	user.Prewalk = PrewalkSettings{Enabled: true, Into: "sonnet", Source: PrewalkSourcePiPrewalk}
	user.StreamRules = []StreamRule{{Name: "user", Pattern: "x", Action: "remind", Message: "fix it"}}
	role := Role{Model: ModelChoice{Provider: "anthropic", Model: "claude"}}
	prewalk := PrewalkSettings{Enabled: true, Into: "opus"}
	compaction := CompactionSettings{ThresholdTokens: 9000, MidTurn: true}
	rules := []StreamRule{{Name: "repo", Pattern: "y", Action: "block", Message: "stop"}}
	if _, err := SaveRepo(workspace, RepoConfig{
		Roles:       map[string]Role{"review": role},
		Prewalk:     &prewalk,
		Compaction:  &compaction,
		StreamRules: &rules,
	}); err != nil {
		t.Fatal(err)
	}
	untrusted := ResolveRepo(user, workspace, false)
	if len(untrusted.Settings.Roles) != 0 || untrusted.Settings.Prewalk.Into != "sonnet" {
		t.Fatalf("untrusted repo applied workflow settings: %+v", untrusted.Settings)
	}
	if untrusted.Sources["prewalk"] != SourceUser || untrusted.Sources["roles"] != SourceUser {
		t.Fatalf("untrusted sources = %+v", untrusted.Sources)
	}
	trusted := ResolveRepo(user, workspace, true)
	if trusted.Settings.Prewalk.Source != PrewalkSourcePiPrewalk {
		t.Fatalf("repository config changed prewalk source: %+v", trusted.Settings.Prewalk)
	}
	if trusted.Settings.Roles["review"].Model.Model != "claude" || trusted.Settings.Prewalk.Into != "opus" ||
		trusted.Settings.Compaction.ThresholdTokens != 9000 || len(trusted.Settings.StreamRules) != 1 ||
		trusted.Settings.StreamRules[0].Name != "repo" {
		t.Fatalf("trusted workflow settings = %+v", trusted.Settings)
	}
	for _, field := range []string{"roles", "prewalk", "compaction", "streamRules"} {
		if trusted.Sources[field] != SourceRepository {
			t.Fatalf("source[%q] = %q", field, trusted.Sources[field])
		}
	}
	bad := PrewalkSettings{Enabled: true, Into: "bad target"}
	if _, err := SaveRepo(workspace, RepoConfig{Prewalk: &bad}); err == nil {
		t.Fatal("invalid prewalk target accepted")
	}
	badSource := PrewalkSettings{Enabled: true, Into: "opus", Source: PrewalkSourcePiPrewalk}
	saved, err := SaveRepo(workspace, RepoConfig{Prewalk: &badSource})
	if err != nil {
		t.Fatal(err)
	}
	if saved.Prewalk == nil || saved.Prewalk.Source != "" {
		t.Fatalf("repository config kept prewalk source: %+v", saved.Prewalk)
	}
	if _, err := SaveRepo(workspace, RepoConfig{Compaction: &CompactionSettings{ThresholdTokens: -1}}); err == nil {
		t.Fatal("negative compaction threshold accepted")
	}
}

func TestVersion9MigratesWebSearchOff(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"version":9,"theme":"dark","webSearch":true}`), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.Version != Version || cfg.WebSearch {
		t.Fatalf("migrated = %+v", cfg)
	}
	if cfg.Theme != ThemeDark {
		t.Fatalf("theme lost: %q", cfg.Theme)
	}
}

func TestVersion8MigratesOnboardingState(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"version":8,"theme":"dark"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.Version != Version || cfg.OnboardingDismissed {
		t.Fatalf("migrated = %+v", cfg)
	}
	if cfg.Theme != ThemeDark {
		t.Fatalf("theme lost: %q", cfg.Theme)
	}
}
