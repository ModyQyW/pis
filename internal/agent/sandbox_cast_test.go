package agent

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// The sandbox must wrap pi with the platform launcher and keep the project
// writable.
func TestConfineWrapsPiInSandbox(t *testing.T) {
	m := NewManager(nil)
	defer m.coalesce.Close()
	cwd := t.TempDir()
	plan := filepath.Join(t.TempDir(), "plan.md")
	exe, args, cleanup, err := m.confine(true, "/bin/sh", []string{"-c", "true"}, cwd, false, plan, nil)
	if err != nil {
		t.Skipf("no sandbox here: %v", err)
	}
	defer cleanup()
	if runtime.GOOS == "linux" {
		if !filepath.IsAbs(exe) || filepath.Base(exe) != "bwrap" {
			t.Fatalf("exe = %q, want an absolute bwrap path", exe)
		}
		if len(args) < 4 || args[len(args)-4] != "--" ||
			args[len(args)-3] != "/bin/sh" || args[len(args)-2] != "-c" || args[len(args)-1] != "true" {
			t.Fatalf("args = %v", args)
		}
		real, err := filepath.EvalSymlinks(cwd)
		if err != nil {
			t.Fatal(err)
		}
		bound := false
		for i := 0; i+2 < len(args); i++ {
			if args[i] == "--bind" && args[i+1] == real && args[i+2] == real {
				bound = true
				break
			}
		}
		if !bound {
			t.Fatalf("args miss project bind: %v", args)
		}
		return
	}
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
