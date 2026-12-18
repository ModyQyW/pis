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
}
