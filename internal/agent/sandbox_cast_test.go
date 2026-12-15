package agent

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The sandbox must wrap pi in sandbox-exec and keep the project writable.
func TestConfineWrapsPiInSandboxExec(t *testing.T) {
	m := NewManager(nil)
	defer m.coalesce.Close()
	cwd := t.TempDir()
	plan := filepath.Join(t.TempDir(), "plan.md")
	exe, args, cleanup, err := m.confine(true, "/bin/sh", []string{"-c", "true"}, cwd, false, plan, nil)
	if err != nil {
		t.Skipf("no sandbox here: %v", err)
	}
	defer cleanup()
	if !filepath.IsAbs(exe) || filepath.Base(exe) != "sandbox-exec" {
		t.Fatalf("exe = %q, want an absolute sandbox-exec path", exe)
	}
	if len(args) < 3 || args[0] != "-f" || args[2] != "/bin/sh" {
		t.Fatalf("args = %v", args)
	}
	raw, err := os.ReadFile(args[1])
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), "(deny file-write*)") || !strings.Contains(string(raw), cwd) {
		t.Fatalf("profile:\n%s", raw)
	}
}

func TestConfineOffKeepsTheCommand(t *testing.T) {
	m := NewManager(nil)
	defer m.coalesce.Close()
	exe, args, cleanup, err := m.confine(false, "/bin/echo", []string{"hi"}, t.TempDir(), false, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	cleanup()
	if exe != "/bin/echo" || len(args) != 1 {
		t.Fatalf("got %q %v", exe, args)
	}
}
