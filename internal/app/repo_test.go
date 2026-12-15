package app

import (
	"os"
	"path/filepath"
	"testing"

	"pis/internal/settings"
)

func TestRepoConfigAppliesOnlyAfterTrust(t *testing.T) {
	root := t.TempDir()
	workspace := filepath.Join(root, "app")
	shared := filepath.Join(root, "shared")
	for _, dir := range []string{workspace, shared} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	// A relative root resolves from the workspace, not the process directory.
	roots, err := svc.SetWorkspaceRoots(workspace, []string{"../shared"}, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(roots) != 1 {
		t.Fatalf("roots = %v", roots)
	}
	want, _ := filepath.EvalSymlinks(shared)
	if roots[0] != want {
		t.Fatalf("root = %q, want %q", roots[0], want)
	}
	resolved := svc.EffectiveSettings(workspace)
	if resolved.Trusted || len(resolved.ExtraRoots) != 0 {
		t.Fatalf("untrusted repo settings applied: %+v", resolved)
	}
	if _, err := svc.SetTrust(workspace, "trusted"); err != nil {
		t.Fatal(err)
	}
	resolved = svc.EffectiveSettings(canonicalPath(workspace))
	if !resolved.Trusted || len(resolved.ExtraRoots) != 1 || resolved.ExtraRoots[0] != want {
		t.Fatalf("trusted repo settings = %+v", resolved)
	}
	if resolved.Locale == "" {
		t.Fatal("resolved settings omitted locale")
	}
}
