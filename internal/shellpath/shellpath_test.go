package shellpath

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestParseTakesLastMarker(t *testing.T) {
	out := []byte("profile banner\n" + marker + "/before\n" + marker + "/one:/two\n")
	if got := parse(out); got != "/one:/two" {
		t.Fatalf("parse = %q", got)
	}
	if got := parse([]byte("no marker /bin")); got != "" {
		t.Fatalf("parse without marker = %q", got)
	}
}

func TestMergeDeduplicates(t *testing.T) {
	var got, want string
	if runtime.GOOS == "windows" {
		got = merge(`C:\a;C:\b`, `C:\b;C:\c`)
		want = `C:\a;C:\b;C:\c`
	} else {
		got = merge("/a:/b", "/b:/c")
		want = "/a:/b:/c"
	}
	if got != want {
		t.Fatalf("merge = %q want %q", got, want)
	}
}

func TestRefreshReadsFakeShell(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	useUserShell(t, writeShell(t, "printf '\\n"+marker+"/fake/bin:/usr/bin\\n'\n"))
	t.Setenv("PATH", "")
	if got := Refresh(); got != "/fake/bin:/usr/bin" {
		t.Fatalf("Refresh = %q", got)
	}
}

// TestApplyNeverRunsAShell covers session start and auth: they call Apply, which
// must not wait for a slow profile.
func TestApplyNeverRunsAShell(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	dir := t.TempDir()
	ran := filepath.Join(dir, "ran")
	useUserShell(t, writeShell(t, "touch "+ran+"\nprintf '\\n"+marker+"/late/bin\\n'\n"))
	t.Setenv("PATH", "/usr/bin:/bin")
	if got := Apply(); got != "/usr/bin:/bin" {
		t.Fatalf("Apply = %q, want the inherited PATH", got)
	}
	if _, err := os.Stat(ran); err == nil {
		t.Fatal("Apply ran the login shell")
	}
}

// TestRefreshKeepsPathWhenShellExitsNonZero covers a prompt or hook that exits
// non-zero after the PATH was printed; the output is still usable.
func TestRefreshKeepsPathWhenShellExitsNonZero(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	useUserShell(t, writeShell(t, "printf '\\n"+marker+"/kept/bin\\n'\nexit 1\n"))
	t.Setenv("PATH", "")
	if got := Refresh(); got != "/kept/bin" {
		t.Fatalf("Refresh = %q", got)
	}
}

// TestRefreshMergesHalfShells covers a blocked interactive shell: the login-only
// and interactive halves are both kept instead of losing the whole PATH.
func TestRefreshMergesHalfShells(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	useUserShell(t, writeShell(t, `case "$1" in
-lic) exit 1 ;;
-lc) printf '\n`+marker+`/login/bin\n' ;;
-ic) printf '\n`+marker+`/interactive/bin\n' ;;
esac
`))
	t.Setenv("PATH", "")
	if got := Refresh(); got != "/login/bin:/interactive/bin" {
		t.Fatalf("Refresh = %q", got)
	}
}

// TestPlainShellIsNotTheLoginShell covers Linux without $SHELL, where the only
// candidate is /bin/sh: it reads no user rc files, so it must not be asked as the
// interactive login shell.
func TestPlainShellIsNotTheLoginShell(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	dir := t.TempDir()
	calls := filepath.Join(dir, "calls")
	shell := writeShell(t, `printf '%s\n' "$1" >> "`+calls+`"
case "$1" in
-lic) printf '\n`+marker+`/login/bin\n' ;;
-lc|-ic) printf '\n`+marker+`/plain/bin\n' ;;
esac
`)
	t.Setenv("SHELL", "")
	useShells(t, shell)
	t.Setenv("PATH", "")
	if got := Refresh(); got != "/plain/bin" {
		t.Fatalf("Refresh = %q", got)
	}
	args, err := os.ReadFile(calls)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(args), "-lic") {
		t.Fatalf("a plain shell was asked as the login shell: %q", args)
	}
}

// TestRefreshRetriesAfterFailure covers a first start that could not resolve the
// shell: the failure is not cached, so a later call recovers.
func TestRefreshRetriesAfterFailure(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	ready := filepath.Join(t.TempDir(), "ready")
	useUserShell(t, writeShell(t, `case "$1" in
-lic)
	if [ -e "`+ready+`" ]; then
		printf '\n`+marker+`/late/bin\n'
	else
		: > "`+ready+`"
		exit 1
	fi
	;;
*) exit 1 ;;
esac
`))
	t.Setenv("PATH", "")
	if got := Refresh(); got != "" {
		t.Fatalf("first Refresh = %q, want empty", got)
	}
	t.Setenv("PATH", "")
	if got := Refresh(); got != "/late/bin" {
		t.Fatalf("second Refresh = %q", got)
	}
}

// TestRefreshKeepsPartialThenComplete covers a half PATH that is not final: once
// the interactive shell answers, its PATH replaces the partial one.
func TestRefreshKeepsPartialThenComplete(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	ready := filepath.Join(t.TempDir(), "ready")
	useUserShell(t, writeShell(t, `case "$1" in
-lic)
	if [ -e "`+ready+`" ]; then
		printf '\n`+marker+`/complete/bin\n'
	else
		: > "`+ready+`"
		exit 1
	fi
	;;
-lc) printf '\n`+marker+`/login/bin\n' ;;
-ic) printf '\n`+marker+`/interactive/bin\n' ;;
esac
`))
	t.Setenv("PATH", "")
	if got := Refresh(); got != "/login/bin:/interactive/bin" {
		t.Fatalf("partial Refresh = %q", got)
	}
	t.Setenv("PATH", "")
	if got := Refresh(); got != "/complete/bin" {
		t.Fatalf("complete Refresh = %q", got)
	}
}

// TestRefreshReloadsCachedPath covers the Check action: the rc files may have
// changed, so an explicit check reads them again.
func TestRefreshReloadsCachedPath(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	ready := filepath.Join(t.TempDir(), "ready")
	useUserShell(t, writeShell(t, `case "$1" in
-lic)
	if [ -e "`+ready+`" ]; then
		printf '\n`+marker+`/second/bin\n'
	else
		printf '\n`+marker+`/first/bin\n'
		: > "`+ready+`"
	fi
	;;
esac
`))
	t.Setenv("PATH", "")
	if got := Refresh(); got != "/first/bin" {
		t.Fatalf("first Refresh = %q", got)
	}
	t.Setenv("PATH", "")
	if got := Refresh(); got != "/second/bin" {
		t.Fatalf("second Refresh = %q", got)
	}
	if got := Apply(); got != "/second/bin" {
		t.Fatalf("Apply = %q, want the cached value", got)
	}
}

// TestReadFromBoundsOrphanedChild covers a shell that leaves a child holding
// stdout: killing it must end the read, or the timeout would not bound anything
// and Refresh would hold its lock for as long as the child lives.
func TestReadFromBoundsOrphanedChild(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	shell := writeShell(t, "sleep 30\n")
	start := time.Now()
	if got := readFrom(shell, []string{"-lic"}, time.Second); got != "" {
		t.Fatalf("readFrom = %q", got)
	}
	if d := time.Since(start); d > 2*time.Second {
		t.Fatalf("readFrom blocked for %v; a killed child kept the pipe open", d)
	}
}

func writeShell(t *testing.T, body string) string {
	t.Helper()
	shell := filepath.Join(t.TempDir(), "shell")
	if err := os.WriteFile(shell, []byte("#!/bin/sh\n"+body), 0o755); err != nil {
		t.Fatal(err)
	}
	return shell
}

// useShells pins the candidate shells to fixtures in order and resets the cache.
func useShells(t *testing.T, shells ...string) {
	t.Helper()
	previous := shellCandidates
	shellCandidates = func() []string { return shells }
	t.Cleanup(func() {
		shellCandidates = previous
		resetForTest()
	})
	resetForTest()
}

// useUserShell pins one fixture as both the only candidate and $SHELL.
func useUserShell(t *testing.T, shell string) {
	t.Helper()
	useShells(t, shell)
	t.Setenv("SHELL", shell)
}

func resetForTest() {
	mu.Lock()
	defer mu.Unlock()
	loginPath = ""
}
