package agent

import (
	"os"
	"path/filepath"
	"testing"

	"pis/internal/guard"
	"pis/internal/settings"
)

func writeRepoConfig(t *testing.T, workspace string) string {
	t.Helper()
	extra := filepath.Join(t.TempDir(), "shared")
	if err := os.MkdirAll(extra, 0o755); err != nil {
		t.Fatal(err)
	}
	on := true
	cfg := settings.RepoConfig{
		Sandbox:     &on,
		Permissions: &settings.Permissions{Policy: settings.PolicyAsk, Rules: "deny bash(rm *)"},
		ExtraRoots:  []string{extra},
	}
	if _, err := settings.SaveRepo(workspace, cfg); err != nil {
		t.Fatal(err)
	}
	return extra
}

func TestApplyRepoFeaturesKeepsExternalPrewalkOff(t *testing.T) {
	base := RuntimeFeatures{
		PrewalkEnabled:  true,
		PrewalkInto:     "smol",
		PrewalkExternal: true,
	}
	roles := map[string]settings.Role{
		"smol": {Model: settings.ModelChoice{Provider: "p", Model: "m"}},
	}
	prewalk := settings.PrewalkSettings{Enabled: true, Into: "smol"}
	out := applyRepoFeatures(base, settings.RepoConfig{Prewalk: &prewalk}, roles)
	if out.PrewalkTarget != "" {
		t.Fatalf("external prewalk was re-enabled by repository config: %+v", out)
	}
}

func TestApplyRepoConfigNeedsTrustAndHonorsDetectedGuard(t *testing.T) {
	workspace := t.TempDir()
	extra := writeRepoConfig(t, workspace)
	policy, rules, sandboxOn, roots := applyRepoConfig(workspace, false, "smart", "deny read", false, []guard.GuardPackage{{Kind: guard.KindApproval, Name: "cc-safety-net"}})
	if policy != "smart" || rules != "deny read" || sandboxOn || len(roots) != 0 {
		t.Fatalf("untrusted overrides applied: policy=%q rules=%q sandbox=%v roots=%v", policy, rules, sandboxOn, roots)
	}
	policy, rules, sandboxOn, roots = applyRepoConfig(workspace, true, "smart", "deny read", false, []guard.GuardPackage{{Kind: guard.KindApproval, Name: "cc-safety-net"}})
	wantRoot, _ := filepath.EvalSymlinks(extra)
	if policy != "off" || rules != "deny bash(rm *)" || !sandboxOn || len(roots) != 1 || roots[0] != wantRoot {
		t.Fatalf("trusted overrides with detected guard: policy=%q rules=%q sandbox=%v roots=%v", policy, rules, sandboxOn, roots)
	}
	forced := settings.RepoConfig{
		Permissions: &settings.Permissions{Policy: settings.PolicyAsk, Force: true},
	}
	if _, err := settings.SaveRepo(workspace, forced); err != nil {
		t.Fatal(err)
	}
	policy, _, _, _ = applyRepoConfig(workspace, true, "smart", "", false, []guard.GuardPackage{{Kind: guard.KindApproval, Name: "cc-safety-net"}})
	if policy != "ask" {
		t.Fatalf("forced repository policy = %q", policy)
	}
}
