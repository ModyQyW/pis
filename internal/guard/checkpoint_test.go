package guard

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCheckpointPackagesFromSettings(t *testing.T) {
	dir := t.TempDir()
	settings := `{"packages":["npm:pi-subagents","npm:pi-rewind@0.5.1"]}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	got := CheckpointPackages(dir, "", false)
	if len(got) != 1 {
		t.Fatalf("got %#v", got)
	}
	if got[0].Mode != CheckpointModeRewind {
		t.Fatalf("mode = %q, want %q", got[0].Mode, CheckpointModeRewind)
	}
}

func TestCheckpointPackagesFromNodeModules(t *testing.T) {
	dir := t.TempDir()
	pkg := filepath.Join(dir, "npm", "node_modules", "pi-rewind")
	if err := os.MkdirAll(pkg, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pkg, "package.json"), []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	got := CheckpointPackages(dir, "", false)
	if len(got) != 1 || got[0].Mode != CheckpointModeRewind {
		t.Fatalf("got %#v", got)
	}
}

func TestCheckpointPackagesProjectNeedsTrust(t *testing.T) {
	agent := t.TempDir()
	workspace := t.TempDir()
	project := filepath.Join(workspace, ".pi", "npm", "node_modules", "pi-rewind")
	if err := os.MkdirAll(project, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(project, "package.json"), []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := CheckpointPackages(agent, workspace, false); len(got) != 0 {
		t.Fatalf("untrusted project counted: %#v", got)
	}
	got := CheckpointPackages(agent, workspace, true)
	if len(got) != 1 || got[0].Mode != CheckpointModeRewind {
		t.Fatalf("trusted project: %#v", got)
	}
}

func TestCheckpointPackagesIgnoresUnrelatedPackages(t *testing.T) {
	dir := t.TempDir()
	settings := `{"packages":["npm:pi-subagents","npm:cc-safety-net","npm:pi-goal-notes"]}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := CheckpointPackages(dir, "", false); len(got) != 0 {
		t.Fatalf("unrelated package matched a checkpoint mode: %#v", got)
	}
}

func TestCheckpointPackagesEmptyIsArray(t *testing.T) {
	dir := t.TempDir()
	got := CheckpointPackages(dir, "", false)
	if got == nil {
		t.Fatal("CheckpointPackages returned nil; JSON would become null and the page would fail")
	}
	if len(got) != 0 {
		t.Fatalf("got %#v", got)
	}
}
