// Package sandbox confines a pi process to the project folder while the
// sandbox setting is on. It is a write boundary, not an approval system:
// reads, credentials, and the network stay open.
package sandbox

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// profile is a macOS seatbelt policy. It allows everything, denies every
// write, then re-allows the places pi must write: the project, its own
// configuration and session folders, the plan file, and temporary storage.
// Reads stay open, so pi still reads credentials and models from ~/.pi.
// A deny rule comes after the allow list, so it wins for its subpaths.
const profile = `(version 1)
(allow default)
(deny file-write*)
(allow file-write*
%s)
`

// sandboxExec is the system sandbox launcher. An absolute path keeps a
// writable directory on PATH from replacing the launcher.
const sandboxExec = "/usr/bin/sandbox-exec"

// Writes are the places a sandboxed pi may write.
type Writes struct {
	Project     string
	ExtraRoots  []string
	AgentDir    string
	SessionDirs []string
	PlanFile    string
}

// Supported reports whether this platform has a sandbox to use. macOS uses
// the system seatbelt launcher. Linux needs bubblewrap on PATH.
func Supported() bool {
	_, ok := launcher()
	return ok
}

func launcher() (string, bool) {
	switch runtime.GOOS {
	case "darwin":
		if _, err := os.Stat(sandboxExec); err == nil {
			return sandboxExec, true
		}
	case "linux":
		path, err := exec.LookPath("bwrap")
		if err == nil {
			if abs, err := filepath.Abs(path); err == nil {
				return abs, true
			}
			return path, true
		}
	}
	return "", false
}

// Sweep removes profiles left by previous runs whose owner is gone. Active
// sibling PiS instances keep their own profile directory alive.
func Sweep() {
	dirs, err := filepath.Glob(filepath.Join(os.TempDir(), "pis-sandbox-*"))
	if err != nil {
		return
	}
	for _, dir := range dirs {
		if pid, ok := readSandboxPID(dir); ok && processAlive(pid) {
			continue
		}
		if info, err := os.Stat(dir); err == nil && time.Since(info.ModTime()) < time.Hour {
			continue
		}
		os.RemoveAll(dir)
	}
}

func readSandboxPID(dir string) (int, bool) {
	data, err := os.ReadFile(filepath.Join(dir, "pid"))
	if err != nil {
		return 0, false
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(data)))
	if err != nil || pid <= 0 {
		return 0, false
	}
	return pid, true
}

// Wrap returns the executable, arguments, and a cleanup to run when the
// process exits. It fails rather than starting an unconfined process, so the
// caller can report the problem.
func Wrap(exe string, args []string, w Writes) (string, []string, func(), error) {
	noop := func() {}
	launcherPath, ok := launcher()
	if !ok {
		return "", nil, noop, fmt.Errorf("the PiS sandbox needs macOS with sandbox-exec or Linux with bubblewrap (bwrap)")
	}
	if runtime.GOOS == "linux" {
		bexe, bargs, err := wrapBwrap(launcherPath, exe, args, w)
		if err != nil {
			return "", nil, noop, err
		}
		return bexe, bargs, noop, nil
	}
	for _, p := range append(writablePaths(w), deniedPaths(w)...) {
		// The policy is an s-expression: a quote or backslash in a path
		// could end the string early and change the rule.
		if strings.ContainsAny(p, "\"\\") {
			return "", nil, noop, fmt.Errorf("sandbox: path cannot be quoted in the policy: %s", p)
		}
	}
	dir, err := os.MkdirTemp("", "pis-sandbox-")
	if err != nil {
		return "", nil, noop, err
	}
	cleanup := func() { os.RemoveAll(dir) }
	if err := os.WriteFile(filepath.Join(dir, "pid"), []byte(strconv.Itoa(os.Getpid())), 0o600); err != nil {
		cleanup()
		return "", nil, noop, err
	}
	path := filepath.Join(dir, "profile.sb")
	if err := os.WriteFile(path, []byte(renderProfile(w)), 0o600); err != nil {
		cleanup()
		return "", nil, noop, err
	}
	return launcherPath, append([]string{"-f", path, exe}, args...), cleanup, nil
}

// wrapBwrap builds a bubblewrap command with a read-only root. Writable
// directories from the policy are bind-mounted read-write, then launcher
// folders are mounted read-only again so a sandboxed command cannot replace
// programs that run outside the sandbox. Network and reads stay open.
func wrapBwrap(launcherPath, exe string, args []string, w Writes) (string, []string, error) {
	var out []string
	out = append(out,
		"--die-with-parent",
		"--ro-bind", "/", "/",
	)
	if _, err := os.Stat("/proc"); err == nil {
		out = append(out, "--proc", "/proc")
	}
	out = append(out, "--dev", "/dev")
	seen := map[string]bool{"/": true, "/dev": true}
	var writable []string
	for _, p := range writablePaths(w) {
		if p == "" {
			continue
		}
		real := canonicalPath(p)
		if seen[real] {
			continue
		}
		if _, err := os.Stat(real); err != nil {
			continue
		}
		seen[real] = true
		writable = append(writable, real)
		out = append(out, "--bind", real, real)
	}
	for _, p := range deniedPaths(w) {
		real := canonicalPath(p)
		if real == "" {
			continue
		}
		if _, err := os.Stat(real); err != nil {
			if !errors.Is(err, os.ErrNotExist) {
				return "", nil, err
			}
			// A missing launcher folder inside a writable bind would let the
			// sandbox create and fill it. Create the empty folder first so the
			// read-only bind below protects it.
			if !insideAny(real, writable) {
				continue
			}
			if err := os.MkdirAll(real, 0o755); err != nil {
				return "", nil, fmt.Errorf("sandbox: create denied path %s: %w", real, err)
			}
		}
		out = append(out, "--ro-bind", real, real)
	}
	out = append(out, "--", exe)
	return launcherPath, append(out, args...), nil
}

func insideAny(path string, roots []string) bool {
	for _, root := range roots {
		rel, err := filepath.Rel(root, path)
		if err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return true
		}
	}
	return false
}

// writablePaths lists every directory the policy allows a write in.
func writablePaths(w Writes) []string {
	paths := []string{w.Project, w.AgentDir, os.TempDir(), "/dev"}
	paths = append(paths, w.ExtraRoots...)
	if w.PlanFile != "" {
		paths = append(paths, filepath.Dir(w.PlanFile))
	}
	paths = append(paths, w.SessionDirs...)
	if home, err := os.UserHomeDir(); err == nil {
		// Go, bun, and macOS caches are read-and-write for build tooling.
		paths = append(paths,
			filepath.Join(home, "Library", "Caches"),
			filepath.Join(home, ".bun"),
			filepath.Join(home, "go"),
		)
	}
	return paths
}

// deniedPaths lists the directories that hold programs executed outside the
// sandbox: pi launchers, the global bun package store, and tool bin folders.
// A sandboxed command must not replace a program that the app or the shell
// runs later.
func deniedPaths(w Writes) []string {
	var out []string
	if w.AgentDir != "" {
		out = append(out, filepath.Join(w.AgentDir, "bin"))
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return out
	}
	return append(out,
		filepath.Join(home, ".bun", "bin"),
		filepath.Join(home, ".bun", "install", "global"),
		filepath.Join(home, "go", "bin"),
		filepath.Join(home, ".local", "bin"),
		filepath.Join(home, "Library", "pnpm"),
		filepath.Join(home, ".local", "share", "pnpm"),
		filepath.Join(home, ".npm-global"),
		filepath.Join(home, ".volta"),
	)
}

// renderProfile fills the policy with the writable paths and the deny rules.
func renderProfile(w Writes) string {
	text := fmt.Sprintf(profile, profileFor(w))
	if deny := denyProfileFor(w); deny != "" {
		text += "(deny file-write*\n" + deny + ")\n"
	}
	return text
}

// profileFor renders the allow list. Paths are resolved, because the policy
// matches real paths and /tmp is a symlink to /private/tmp.
func profileFor(w Writes) string {
	return subpathRules(writablePaths(w))
}

// denyProfileFor renders the deny list with the same normalization as the
// allow list.
func denyProfileFor(w Writes) string {
	return subpathRules(deniedPaths(w))
}

// canonicalPath resolves symlinks in the longest existing ancestor and appends
// the remaining path parts, so a missing denied directory still matches the
// real path of a symlinked parent.
func canonicalPath(p string) string {
	abs, err := filepath.Abs(p)
	if err != nil {
		abs = p
	}
	current := abs
	var tail []string
	for {
		if resolved, err := filepath.EvalSymlinks(current); err == nil {
			real := resolved
			for i := len(tail) - 1; i >= 0; i-- {
				real = filepath.Join(real, tail[i])
			}
			return real
		}
		parent := filepath.Dir(current)
		if parent == current {
			return abs
		}
		tail = append(tail, filepath.Base(current))
		current = parent
	}
}

func subpathRules(paths []string) string {
	seen := map[string]bool{}
	rules := make([]string, 0, len(paths))
	for _, p := range paths {
		if p == "" {
			continue
		}
		real := canonicalPath(p)
		if seen[real] {
			continue
		}
		seen[real] = true
		rules = append(rules, fmt.Sprintf("  (subpath %q)", real))
	}
	return strings.Join(rules, "\n")
}
