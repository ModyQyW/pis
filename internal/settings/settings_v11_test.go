package settings

import (
	"os"
	"path/filepath"
	"testing"
)

func TestVersion10MigratesCheckpointMode(t *testing.T) {
	dir := t.TempDir()
	data := `{"version":10,"theme":"dark","checkpointMode":"pi-rewind"}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.Version != Version || cfg.CheckpointMode != "" {
		t.Fatalf("version = %d, checkpointMode = %q", cfg.Version, cfg.CheckpointMode)
	}
	if cfg.Theme != ThemeDark {
		t.Fatalf("theme = %q, want dark", cfg.Theme)
	}
}
