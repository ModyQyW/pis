package sessions

import (
	"os"
	"path/filepath"
	"testing"
)

func TestAllowedPath(t *testing.T) {
	base := t.TempDir()
	t.Setenv("PI_CODING_AGENT_SESSION_DIR", base)
	file := filepath.Join(base, "x.jsonl")
	if err := os.WriteFile(file, []byte("{}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if !AllowedPath(file, nil) {
		t.Fatal("session file should be allowed")
	}
	outside := filepath.Join(t.TempDir(), "x.jsonl")
	if err := os.WriteFile(outside, []byte("{}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if AllowedPath(outside, nil) {
		t.Fatal("outside file should be rejected")
	}
	if AllowedPath(filepath.Join(base, "x.txt"), nil) {
		t.Fatal("non-jsonl should be rejected")
	}
	link := filepath.Join(base, "link.jsonl")
	if err := os.Symlink(outside, link); err != nil {
		t.Skipf("cannot create symlink: %v", err)
	}
	if AllowedPath(link, nil) {
		t.Fatal("symlink escaping the session directory should be rejected")
	}
	inside := filepath.Join(base, "inside.jsonl")
	if err := os.WriteFile(inside, []byte(`{"type":"session","version":3,"id":"s","timestamp":"2026-01-01T00:00:00Z","cwd":"/tmp"}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	linkInside := filepath.Join(base, "link-inside.jsonl")
	if err := os.Symlink(inside, linkInside); err != nil {
		t.Fatal(err)
	}
	if !AllowedPath(linkInside, nil) {
		t.Fatal("symlink inside the session directory should be allowed")
	}
	sum, err := ReadSummary(linkInside)
	if err != nil {
		t.Fatalf("ReadSummary on allowed symlink: %v", err)
	}
	if sum.ID != "s" {
		t.Fatalf("summary ID = %q, want s", sum.ID)
	}
}
