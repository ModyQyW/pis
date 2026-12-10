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

	// minRetryAfter and maxRetryAfter bound the pause between lookups. A
	// failed lookup is not cached: the condition that slowed the shell down is
	// usually temporary. The pause doubles so a blocked shell cannot turn the
	// retry into a busy loop.
	minRetryAfter = 3 * time.Second
	maxRetryAfter = 60 * time.Second
)

// retryAfter is the current pause between lookups.
var retryAfter = minRetryAfter

// marker separates profile output from the PATH on stdout.
const marker = "__PIS_LOGIN_PATH__"

var (
	mu        sync.Mutex
	loginPath string
	complete  bool      // loginPath came from the user's own shell
	nextTry   time.Time // zero when a lookup may run now
)

// Apply prepends the login shell's PATH to the process PATH and returns the
// result. It is safe to call from any goroutine. Windows keeps the inherited
// PATH.
func Apply() string {
	current := os.Getenv("PATH")
	login := Login()
	if login == "" {
		return current
	}
	merged := merge(login, current)
	if merged != current {
		_ = os.Setenv("PATH", merged)
	}
	return merged
}

// Login returns the PATH of the user's login shell, or "" until a shell
// answers.
//
// Only the user's own shell ($SHELL, or /bin/zsh on macOS) yields a complete
// PATH. A fallback shell such as /bin/sh answers with its own PATH, which looks
// plausible but lacks the rc-file entries that carry node or bun, so its answer
// is kept as a partial value and the lookup is retried with rising backoff
// until the real shell answers.
func Login() string {
	mu.Lock()
	defer mu.Unlock()
	if complete || runtime.GOOS == "windows" {
		return loginPath
	}
	if time.Now().Before(nextTry) {
		return loginPath
	}
	p, ok := resolve()
	if p != "" {
		loginPath = p
	}
	if ok {
		complete = true
		retryAfter = minRetryAfter
		nextTry = time.Time{}
		return loginPath
	}
	nextTry = time.Now().Add(retryAfter)
	retryAfter = min(retryAfter*2, maxRetryAfter)
	return loginPath
}

// Refresh drops the cached PATH and resolves again now, ignoring the retry
// pause. It backs an explicit "check the executable" action, so it re-reads a
// PATH cached earlier too: the shell's rc files may have changed. It returns
// the merged process PATH.
func Refresh() string {
	mu.Lock()
	complete = false
	nextTry = time.Time{}
	retryAfter = minRetryAfter
	mu.Unlock()
	return Apply()
}

// resolve returns the login-shell PATH and whether it came from the user's own
// shell. Only that shell reads the interactive rc files; when it is blocked,
// the login-only and interactive halves are merged so a partial PATH still
// works.
func resolve() (string, bool) {
	if p := readLogin(); p != "" {
		return p, true
	}
	partial := merge(read([]string{"-lc"}, fallbackTimeout), read([]string{"-ic"}, fallbackTimeout))
	return partial, false
}

// readLogin asks the user's own shell only. Every other candidate is a plain
// login shell: /bin/sh, for one, answers with a PATH that lacks the rc-file
// entries, and accepting that answer would cache a PATH without node.
func readLogin() string {
	candidates := shellCandidates()
	if len(candidates) == 0 {
		return ""
	}
	return readFrom(candidates[0], []string{"-lic"}, timeout)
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
	// A grandchild that keeps the pipe open must not stretch the budget.
	cmd.WaitDelay = time.Second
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
