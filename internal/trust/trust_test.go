package trust

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"pis/internal/settings"
)

func TestInspectResourcesAndAppDecision(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, ".pi", "extensions"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".pi", "extensions", "x.ts"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	base := Inspect(dir, t.TempDir(), nil, nil)
	fingerprints := map[string]string{dir: Fingerprint(base.Resources)}
	info := Inspect(dir, t.TempDir(), map[string]settings.TrustDecision{dir: settings.TrustTrusted}, fingerprints)
	if !info.RequiresTrust || info.Source != "app" || !info.Effective {
		t.Fatalf("unexpected: %+v", info)
	}
	info = Inspect(dir, t.TempDir(), map[string]settings.TrustDecision{dir: settings.TrustUntrusted}, fingerprints)
	if info.Effective || info.Decision != "untrusted" {
		t.Fatalf("unexpected: %+v", info)
	}
}

func TestInspectRequiresTrustForRepoConfig(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, ".pis"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".pis", "settings.json"), []byte(`{"sandbox":false}`), 0o600); err != nil {
		t.Fatal(err)
	}
	info := Inspect(dir, t.TempDir(), nil, nil)
	if !info.RequiresTrust || info.Decision != "undecided" {
		t.Fatalf("repo config must require trust: %+v", info)
	}
	if len(info.Resources) != 1 || info.Resources[0] != ".pis/settings.json" {
		t.Fatalf("resources = %v", info.Resources)
	}
}

func TestInspectRepromptsWhenResourcesChange(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, ".pi"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".pi", "SYSTEM.md"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	agent := t.TempDir()
	decisions := map[string]settings.TrustDecision{dir: settings.TrustTrusted}
	fingerprints := map[string]string{dir: Fingerprint(Inspect(dir, agent, nil, nil).Resources)}
	if info := Inspect(dir, agent, decisions, fingerprints); !info.Effective {
		t.Fatalf("matching set must stay trusted: %+v", info)
	}
	if err := os.MkdirAll(filepath.Join(dir, ".pi", "extensions"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".pi", "extensions", "x.ts"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	info := Inspect(dir, agent, decisions, fingerprints)
	if info.Effective || info.Decision != "undecided" || !info.Changed {
		t.Fatalf("changed set must ask again: %+v", info)
	}
	fingerprints[dir] = Fingerprint(info.Resources)
	if info := Inspect(dir, agent, decisions, fingerprints); !info.Effective || info.Changed {
		t.Fatalf("new decision must be effective: %+v", info)
	}
}

func TestInspectHonorsPiAncestor(t *testing.T) {
	root := t.TempDir()
	project := filepath.Join(root, "project")
	sub := filepath.Join(project, "sub")
	if err := os.MkdirAll(filepath.Join(sub, ".pi"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sub, ".pi", "SYSTEM.md"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	agent := t.TempDir()
	trustFile := filepath.Join(agent, "trust.json")
	if err := os.WriteFile(trustFile, []byte(`{"`+project+`":true}`), 0o600); err != nil {
		t.Fatal(err)
	}
	info := Inspect(sub, agent, nil, nil)
	if info.Source != "pi" || !info.Effective {
		t.Fatalf("unexpected: %+v", info)
	}
}

func TestInspectRequiresTrustForAncestorSkills(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, ".agents", "skills", "example"), 0o755); err != nil {
		t.Fatal(err)
	}
	sub := filepath.Join(root, "packages", "app")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	info := Inspect(sub, t.TempDir(), nil, nil)
	if !info.RequiresTrust {
		t.Fatalf("ancestor skills must require trust: %+v", info)
	}
	found := false
	for _, resource := range info.Resources {
		if strings.Contains(resource, ".agents/skills") {
			found = true
		}
	}
	if !found {
		t.Fatalf("resources = %v", info.Resources)
	}
}

func TestInspectIgnoresUserSkillsAtHome(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	if err := os.MkdirAll(filepath.Join(home, ".agents", "skills", "example"), 0o755); err != nil {
		t.Fatal(err)
	}
	info := Inspect(home, t.TempDir(), nil, nil)
	if info.RequiresTrust {
		t.Fatalf("the user's own skills are global: %+v", info)
	}
}
