package app

import (
	"os"
	"path/filepath"
	"testing"

	"pis/internal/settings"
)

func TestNormalizeDirResolvesSymlinks(t *testing.T) {
	root := t.TempDir()
	target := filepath.Join(root, "real")
	if err := os.Mkdir(target, 0o755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "link")
	if err := os.Symlink(target, link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}

	got, err := normalizeDir(link)
	if err != nil {
		t.Fatal(err)
	}
	want, err := filepath.EvalSymlinks(target)
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("normalizeDir(%q) = %q, want %q", link, got, want)
	}
}

func TestSetTrustStoresCanonicalPath(t *testing.T) {
	root := t.TempDir()
	target := filepath.Join(root, "real")
	if err := os.MkdirAll(filepath.Join(target, ".pi"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(target, ".pi", "SYSTEM.md"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "link")
	if err := os.Symlink(target, link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	if _, err := svc.SetTrust(link, "trusted"); err != nil {
		t.Fatal(err)
	}
	info, err := svc.WorkspaceTrust(link)
	if err != nil {
		t.Fatal(err)
	}
	if !info.Effective {
		t.Fatalf("trust did not persist through symlink: %+v", info)
	}
	canonical, err := filepath.EvalSymlinks(target)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := store.Snapshot().Trust[canonical]; !ok {
		t.Fatalf("trust stored under a non-canonical path: %#v", store.Snapshot().Trust)
	}
}

func TestTrustNeedsNewDecisionWhenResourcesChange(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, ".pi"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".pi", "SYSTEM.md"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	info, err := svc.SetTrust(dir, "trusted")
	if err != nil || !info.Effective {
		t.Fatalf("trust failed: %+v, %v", info, err)
	}
	canonical := canonicalPath(dir)
	if store.Snapshot().TrustResources[canonical] == "" {
		t.Fatal("trusted decision has no resource fingerprint")
	}
	if err := os.MkdirAll(filepath.Join(dir, ".pi", "extensions"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".pi", "extensions", "x.ts"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	info, err = svc.WorkspaceTrust(dir)
	if err != nil {
		t.Fatal(err)
	}
	if info.Effective || info.Decision != "undecided" || !info.Changed {
		t.Fatalf("changed resources must ask again: %+v", info)
	}
	if workspaceTrusted(store.Snapshot(), canonical) {
		t.Fatal("changed resources must not count as trusted")
	}
	if info, err = svc.SetTrust(dir, "trusted"); err != nil || !info.Effective || info.Changed {
		t.Fatalf("new decision failed: %+v, %v", info, err)
	}
	if _, err = svc.SetTrust(dir, "untrusted"); err != nil {
		t.Fatal(err)
	}
	if store.Snapshot().TrustResources[canonical] != "" {
		t.Fatal("untrusted decision kept a resource fingerprint")
	}
}

func TestRemoveRecentForgetsWorkspace(t *testing.T) {
	root := t.TempDir()
	keep := filepath.Join(root, "keep")
	drop := filepath.Join(root, "drop")
	for _, dir := range []string{keep, drop} {
		if err := os.Mkdir(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	for _, dir := range []string{keep, drop} {
		if _, err := svc.OpenProject(dir); err != nil {
			t.Fatal(err)
		}
	}

	if err := svc.RemoveRecent(drop); err != nil {
		t.Fatal(err)
	}
	snap := store.Snapshot()
	if len(snap.Recents) != 1 || snap.Recents[0].Path != canonicalPath(keep) {
		t.Fatalf("recents = %#v, want only %q", snap.Recents, canonicalPath(keep))
	}
	if snap.LastWorkspace != "" {
		t.Fatalf("lastWorkspace = %q, want empty after removing the last project", snap.LastWorkspace)
	}

	// A project folder can disappear before its sidebar entry is removed.
	if err := os.RemoveAll(keep); err != nil {
		t.Fatal(err)
	}
	if err := svc.RemoveRecent(keep); err != nil {
		t.Fatalf("RemoveRecent on a missing folder: %v", err)
	}
	if got := store.Snapshot().Recents; len(got) != 0 {
		t.Fatalf("recents = %#v, want none", got)
	}
}

func TestSetPreferencesValidatesRules(t *testing.T) {
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	bad := "permit bash"
	if err := svc.SetPreferences(Preferences{Rules: &bad}); err == nil {
		t.Fatal("invalid rule text was accepted")
	}
	good := "allow bash(git status*)\nask read(src/**)"
	if err := svc.SetPreferences(Preferences{Rules: &good}); err != nil {
		t.Fatal(err)
	}
	if got := store.Snapshot().Permissions.Rules; got != good {
		t.Fatalf("rules = %q, want %q", got, good)
	}
	// Case is normalized so the bridge matches every saved rule.
	mixed := "ASK READ(src/**)\nDENY Bash(rm *)"
	if err := svc.SetPreferences(Preferences{Rules: &mixed}); err != nil {
		t.Fatal(err)
	}
	want := "ask read(src/**)\ndeny bash(rm *)"
	if got := store.Snapshot().Permissions.Rules; got != want {
		t.Fatalf("rules = %q, want %q", got, want)
	}
}

func TestClearPermissionGrants(t *testing.T) {
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	path := svc.grantsPath()
	if err := os.WriteFile(path, []byte(`{"tool":"bash","command":"git status"}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	status := svc.guardStatus(store.Snapshot())
	if len(status.Grants) != 1 || status.Grants[0] != "bash: git status" {
		t.Fatalf("grants = %#v", status.Grants)
	}
	if err := svc.ClearPermissionGrants(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("grant file still exists: %v", err)
	}
}

func TestOpenExternalRejectsUnsafeSchemes(t *testing.T) {
	svc := &Service{}
	for _, raw := range []string{"file:///tmp/x", "javascript:alert(1)", "data:text/html,x"} {
		if err := svc.OpenExternal(raw); err == nil {
			t.Fatalf("OpenExternal(%q) accepted an unsafe scheme", raw)
		}
	}
}

func TestRecentsDeduplicatesSymlinkedPaths(t *testing.T) {
	root := t.TempDir()
	target := filepath.Join(root, "real")
	if err := os.Mkdir(target, 0o755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "link")
	if err := os.Symlink(target, link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}

	got := recents(settings.Settings{Recents: []settings.Recent{
		{Path: target},
		{Path: link},
	}})
	if len(got) != 1 {
		t.Fatalf("recents returned %d entries for one workspace: %#v", len(got), got)
	}
	if got[0].Name != "real" {
		t.Fatalf("recent name = %q, want real", got[0].Name)
	}
}
