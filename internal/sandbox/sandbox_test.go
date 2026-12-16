package sandbox

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestProfileResolvesProjectAndAllowsItsWrites(t *testing.T) {
	project := t.TempDir()
	w := Writes{
		Project:  project,
		AgentDir: filepath.Join(project, ".pi", "agent"),
		PlanFile: filepath.Join(project, "plans", "s.md"),
	}
	text := renderProfile(w)
	if !strings.Contains(text, "(deny file-write*)") {
		t.Fatalf("profile must deny writes:\n%s", text)
	}
	real, err := filepath.EvalSymlinks(project)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(text, real) || !strings.Contains(text, filepath.Dir(w.PlanFile)) {
		t.Fatalf("profile misses a writable path:\n%s", text)
	}
}

// The policy is the feature, so run it: a write inside the project succeeds
// and a write beside it fails.
func TestWrapDeniesWritesOutsideTheProject(t *testing.T) {
	if !Supported() {
		t.Skip("no sandbox on this platform")
	}
	root := t.TempDir()
	project := filepath.Join(root, "project")
	if err := os.Mkdir(project, 0o755); err != nil {
		t.Fatal(err)
	}
	rest := filepath.Join(root, "outside")
	exe, args, cleanup, err := Wrap("/bin/sh", nil, Writes{Project: project})
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	run := func(script string) error {
		cmd := exec.Command(exe, append(args, "-c", script)...)
		return cmd.Run()
	}
	if err := run("echo ok > " + project + "/inside.txt"); err != nil {
		t.Fatalf("write inside the project failed: %v", err)
	}
	if err := run("echo no > " + rest + "/outside.txt"); err == nil {
		t.Fatal("write outside the project was allowed")
	}
	if _, err := os.Stat(filepath.Join(rest, "outside.txt")); err == nil {
		t.Fatal("outside file exists")
	}
}

func TestWrapBwrapAllowsOnlyListedWrites(t *testing.T) {
	root := t.TempDir()
	project := filepath.Join(root, "project")
	denied := filepath.Join(root, "bin")
	for _, dir := range []string{project, denied} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	w := Writes{Project: project, AgentDir: denied}
	exe, args, err := wrapBwrap("/usr/bin/bwrap", "/bin/sh", []string{"-c", "true"}, w)
	if err != nil {
		t.Fatal(err)
	}
	if exe != "/usr/bin/bwrap" {
		t.Fatalf("exe = %q", exe)
	}
	joined := strings.Join(args, " ")
	if !strings.Contains(joined, "--ro-bind / /") {
		t.Fatalf("args missing read-only root: %v", args)
	}
	realProject, _ := filepath.EvalSymlinks(project)
	if !strings.Contains(joined, "--bind "+realProject+" "+realProject) {
		t.Fatalf("args missing project bind: %v", args)
	}
	agentBin := filepath.Join(denied, "bin")
	if err := os.MkdirAll(agentBin, 0o755); err != nil {
		t.Fatal(err)
	}
	realAgentBin, _ := filepath.EvalSymlinks(agentBin)
	_, args, err = wrapBwrap("/usr/bin/bwrap", "/bin/sh", nil, w)
	if err != nil {
		t.Fatal(err)
	}
	joined = strings.Join(args, " ")
	if !strings.Contains(joined, "--ro-bind "+realAgentBin+" "+realAgentBin) {
		t.Fatalf("args missing denied bind: %v", args)
	}
	if args[len(args)-1] != "/bin/sh" || args[len(args)-2] != "--" {
		t.Fatalf("command missing at end: %v", args)
	}
}

// On macOS, a quote in a project path would end the seatbelt policy string
// early and turn the rest of the path into rules.
func TestWrapRejectsQuotesInAPath(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("seatbelt policy quoting applies only on macOS")
	}
	if !Supported() {
		t.Skip("no sandbox on this platform")
	}
	project := filepath.Join(t.TempDir(), `we"ird`)
	if err := os.Mkdir(project, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, _, _, err := Wrap("/bin/sh", nil, Writes{Project: project}); err == nil {
		t.Fatal("want an error for a quoted path")
	}
}

// The sandbox allows build caches, but a command must not replace a program
// that the app or the shell runs outside the sandbox.
func TestWrapDeniesLauncherWrites(t *testing.T) {
	if !Supported() {
		t.Skip("no sandbox on this platform")
	}
	home := t.TempDir()
	t.Setenv("HOME", home)
	bin := filepath.Join(home, ".bun", "bin")
	cache := filepath.Join(home, ".bun", "install", "cache")
	for _, dir := range []string{bin, cache} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	project := t.TempDir()
	exe, args, cleanup, err := Wrap("/bin/sh", nil, Writes{Project: project})
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	run := func(script string) error {
		return exec.Command(exe, append(args, "-c", script)...).Run()
	}
	if err := run("echo ok > " + filepath.Join(cache, "x")); err != nil {
		t.Fatalf("cache write failed: %v", err)
	}
	if err := run("echo no > " + filepath.Join(bin, "pi")); err == nil {
		t.Fatal("write to ~/.bun/bin was allowed")
	}
	if _, err := os.Stat(filepath.Join(bin, "pi")); err == nil {
		t.Fatal("launcher file exists")
	}
}
