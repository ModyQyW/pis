// Package shellpath resolves the PATH of the user's login shell.
//
// An app opened from Finder or a desktop launcher receives a minimal PATH,
// not the one the user's shell builds. pi installed by bun or npm is often a
// script whose interpreter (node) is only on the login-shell PATH, so
// discovery and the pi process itself need that PATH.
package shellpath

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

const (
	// timeout bounds the interactive login shell. Its first start can be slow
	// — plugin managers, cloud-synced rc files, or a macOS permission prompt —
	// so it gets a real budget instead of a token one.
	timeout = 5 * time.Second

	// fallbackTimeout bounds the shells that skip the interactive rc files.
	fallbackTimeout = 2 * time.Second

	// waitDelay bounds the read after the shell is killed. A child that keeps
	// the pipe open would otherwise hold the read, and the caller, for its whole
	// life. It also adds up to waitDelay to every killed read.
	waitDelay = 250 * time.Millisecond
)

// marker separates profile output from the PATH on stdout.
const marker = "__PIS_LOGIN_PATH__"

var (
	mu        sync.Mutex
	loginPath string
)

// Apply prepends the cached login-shell PATH to the process PATH and returns the
// result. It never runs a shell: session start and auth call it, and a slow
// profile must not delay them. Call Refresh to read the shell again. Windows
// keeps the inherited PATH.
func Apply() string {
	current := os.Getenv("PATH")
	mu.Lock()
	login := loginPath
	mu.Unlock()
	if login == "" {
		return current
	}
	merged := merge(login, current)
	if merged != current {
		_ = os.Setenv("PATH", merged)
	}
	return merged
}

// Refresh reads the login-shell PATH again and applies it. It starts one or more
// shells, so only discovery and an explicit check call it; a failed read keeps
// the previous value, and the next call reads again instead of trusting a
// result that a macOS permission prompt may have cut short. The shell runs
// without the mutex so Apply never waits for a slow login profile.
func Refresh() string {
	if runtime.GOOS != "windows" {
		p := resolve()
		if p != "" {
			mu.Lock()
			loginPath = p
			mu.Unlock()
		}
	}
	return Apply()
}

// resolve returns the login-shell PATH. Only the user's own shell reads the
// interactive rc files; when it is blocked, the login-only and interactive
// halves are merged so a partial PATH still works.
func resolve() string {
	if p := readLogin(); p != "" {
		return p
	}
	return merge(read([]string{"-lc"}, fallbackTimeout), read([]string{"-ic"}, fallbackTimeout))
}

// readLogin asks the user's own shell only. A plain shell such as /bin/sh answers
// with a PATH that lacks the rc-file entries that carry node or bun, so its
// answer must not stand in for the interactive one.
func readLogin() string {
	candidates := shellCandidates()
	if len(candidates) == 0 || !isUserShell(candidates[0]) {
		return ""
	}
	return readFrom(candidates[0], []string{"-lic"}, timeout)
}

// isUserShell reports whether the shell is the user's own. shells() puts $SHELL
// first; when it is unset, Linux has only /bin/sh, which reads no user rc files.
func isUserShell(shell string) bool {
	if own := os.Getenv("SHELL"); own != "" {
		return own == shell
	}
	return runtime.GOOS == "darwin" && shell == "/bin/zsh"
}

// read tries each candidate in order and returns the first answer.
func read(args []string, budget time.Duration) string {
	for _, shell := range shellCandidates() {
		if p := readFrom(shell, args, budget); p != "" {
			return p
		}
	}
	return ""
}

// readFrom runs one shell. A prompt or a hook can exit non-zero after the PATH
// was printed, so only a timeout or empty output counts as no answer.
func readFrom(shell string, args []string, budget time.Duration) string {
	ctx, cancel := context.WithTimeout(context.Background(), budget)
	defer cancel()
	argv := append(append([]string{}, args...), script(shell))
	cmd := exec.CommandContext(ctx, shell, argv...)
	cmd.WaitDelay = waitDelay
	out, err := cmd.Output()
	if err != nil && (ctx.Err() != nil || len(out) == 0) {
		return ""
	}
	return parse(out)
}

func script(shell string) string {
	if strings.Contains(strings.ToLower(filepath.Base(shell)), "fish") {
		return `printf '\n` + marker + `%s\n' (string join : $PATH)`
	}
	return `printf '\n` + marker + `%s\n' "$PATH"`
}

// shellCandidates lists the shells to try. Tests replace it.
var shellCandidates = shells

func shells() []string {
	var out []string
	seen := map[string]bool{}
	add := func(path string) {
		if path != "" && !seen[path] {
			seen[path] = true
			out = append(out, path)
		}
	}
	add(os.Getenv("SHELL"))
	if runtime.GOOS == "darwin" {
		add("/bin/zsh")
	}
	add("/bin/sh")
	return out
}

func parse(out []byte) string {
	text := string(out)
	idx := strings.LastIndex(text, marker)
	if idx < 0 {
		return ""
	}
	path, _, _ := strings.Cut(text[idx+len(marker):], "\n")
	return strings.TrimSpace(path)
}

// merge joins two PATH values, dropping empty and repeated entries. The first
// value wins.
func merge(first, second string) string {
	sep := string(os.PathListSeparator)
	seen := map[string]bool{}
	var out []string
	for _, entry := range strings.Split(first+sep+second, sep) {
		if entry == "" || seen[entry] {
			continue
		}
		seen[entry] = true
		out = append(out, entry)
	}
	return strings.Join(out, sep)
}
