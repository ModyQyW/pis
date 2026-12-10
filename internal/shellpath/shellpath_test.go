package shellpath

import (
	"os"
	"path/filepath"
	"runtime"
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

func TestLoginReadsFakeShell(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	dir := t.TempDir()
	shell := filepath.Join(dir, "shell")
	script := "#!/bin/sh\nprintf '\\n" + marker + "/fake/bin:/usr/bin\\n'\n"
	if err := os.WriteFile(shell, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("SHELL", shell)
	resetForTest()
	t.Cleanup(resetForTest)
	if got := Login(); got != "/fake/bin:/usr/bin" {
		t.Fatalf("Login = %q", got)
	}
}

func TestApplyPrependsLoginPath(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("login shell resolution is POSIX only")
	}
	dir := t.TempDir()
	shell := filepath.Join(dir, "shell")
	script := "#!/bin/sh\nprintf '\\n" + marker + "/login/bin\\n'\n"
	if err := os.WriteFile(shell, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("SHELL", shell)
	t.Setenv("PATH", "/usr/bin:/bin")
	resetForTest()
	t.Cleanup(resetForTest)
	if got := Apply(); got != "/login/bin:/usr/bin:/bin" {
		t.Fatalf("Apply = %q", got)
	}
	if got := os.Getenv("PATH"); got != "/login/bin:/usr/bin:/bin" {
		t.Fatalf("process PATH = %q", got)
	}
}

// TestLoginKeepsPathWhenShellExitsNonZero covers a prompt or hook that exits
// non-zero after the PATH was printed; the output is still usable.
func TestLoginKeepsPathWhenShellExitsNonZero(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	useShell(t, writeShell(t, "printf '\\n"+marker+"/kept/bin\\n'\nexit 1\n"))
	if got := Login(); got != "/kept/bin" {
		t.Fatalf("Login = %q", got)
	}
}

// TestLoginMergesHalfShells covers a blocked interactive shell: the login-only
// and interactive halves are both kept instead of losing the whole PATH.
func TestLoginMergesHalfShells(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	useShell(t, writeShell(t, `case "$1" in
-lic) exit 1 ;;
-lc) printf '\n`+marker+`/login/bin\n' ;;
-ic) printf '\n`+marker+`/interactive/bin\n' ;;
esac
`))
	if got := Login(); got != "/login/bin:/interactive/bin" {
		t.Fatalf("Login = %q", got)
	}
}

// TestLoginRejectsFallbackShellAnswer covers a plain shell that answers while
// the user's own shell is blocked: /bin/sh exits 0 with a plausible PATH that
// lacks the rc-file entries, so its answer must not be cached as complete.
func TestLoginRejectsFallbackShellAnswer(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	userShell := writeShell(t, "case \"$1\" in\n-lic) exit 1 ;;\nesac\nexit 1\n")
	plainShell := writeShell(t, "case \"$1\" in\n-lic) printf '\\n"+marker+"/sh/bin\\n' ;;\nesac\nexit 1\n")
	useShells(t, userShell, plainShell)
	withRetryAfter(t, 0)
	if got := Login(); got != "" {
		t.Fatalf("Login = %q, want empty", got)
	}
}

// TestLoginRetriesAfterFailure covers a first start that could not resolve the
// shell: the failure is not cached, so a later call recovers.
func TestLoginRetriesAfterFailure(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	useShell(t, writeShell(t, `flag="$(dirname "$0")/ready"
case "$1" in
-lic)
	if [ -e "$flag" ]; then
		printf '\n`+marker+`/late/bin\n'
	else
		: > "$flag"
		exit 1
	fi
	;;
*) exit 1 ;;
esac
`))
	withRetryAfter(t, 0)
	if got := Login(); got != "" {
		t.Fatalf("first Login = %q, want empty", got)
	}
	if got := Login(); got != "/late/bin" {
		t.Fatalf("second Login = %q", got)
	}
}

// TestLoginKeepsPartialThenComplete covers a half PATH that must not be cached
// as final: once the interactive shell answers, its PATH replaces the partial
// one.
func TestLoginKeepsPartialThenComplete(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	useShell(t, writeShell(t, `flag="$(dirname "$0")/ready"
case "$1" in
-lic)
	if [ -e "$flag" ]; then
		printf '\n`+marker+`/complete/bin\n'
	else
		: > "$flag"
		exit 1
	fi
	;;
-lc) printf '\n`+marker+`/login/bin\n' ;;
-ic) printf '\n`+marker+`/interactive/bin\n' ;;
esac
`))
	withRetryAfter(t, 0)
	if got := Login(); got != "/login/bin:/interactive/bin" {
		t.Fatalf("partial Login = %q", got)
	}
	if got := Login(); got != "/complete/bin" {
		t.Fatalf("complete Login = %q", got)
	}
}

// TestRefreshIgnoresRetryPause covers the Check button: an explicit check looks
// again instead of returning the value of the paused retry.
func TestRefreshIgnoresRetryPause(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	useShell(t, writeShell(t, `flag="$(dirname "$0")/ready"
case "$1" in
-lic)
	if [ -e "$flag" ]; then
		printf '\n`+marker+`/found/bin\n'
	else
		: > "$flag"
		exit 1
	fi
	;;
*) exit 1 ;;
esac
`))
	t.Setenv("PATH", "/usr/bin:/bin")
	withRetryAfter(t, time.Hour)
	if got := Login(); got != "" {
		t.Fatalf("first Login = %q", got)
	}
	if got := Refresh(); got != "/found/bin:/usr/bin:/bin" {
		t.Fatalf("Refresh = %q", got)
	}
}

// TestRefreshReloadsCachedPath covers the Check button after a complete lookup:
// the rc files may have changed, so an explicit check reads them again.
func TestRefreshReloadsCachedPath(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	useShell(t, writeShell(t, `flag="$(dirname "$0")/ready"
case "$1" in
-lic)
	if [ -e "$flag" ]; then
		printf '\n`+marker+`/second/bin\n'
	else
		printf '\n`+marker+`/first/bin\n'
		: > "$flag"
	fi
	;;
esac
`))
	t.Setenv("PATH", "/usr/bin:/bin")
	if got := Login(); got != "/first/bin" {
		t.Fatalf("first Login = %q", got)
	}
	if got := Refresh(); got != "/second/bin:/usr/bin:/bin" {
		t.Fatalf("Refresh = %q", got)
	}
}

// TestReadFromBoundsOrphanedChild covers a shell that leaves a child holding
// stdout: killing it must end the read, or the timeout would not bound anything
// and Login would hold its lock for as long as the child lives.
func TestReadFromBoundsOrphanedChild(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	shell := writeShell(t, "sleep 30\n")
	start := time.Now()
	if got := readFrom(shell, []string{"-lic"}, time.Second); got != "" {
		t.Fatalf("readFrom = %q", got)
	}
	if d := time.Since(start); d > 3*time.Second {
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

func useShell(t *testing.T, shell string) {
	t.Helper()
	useShells(t, shell)
}

// withRetryAfter pins the retry pause so a test does not have to wait.
func withRetryAfter(t *testing.T, d time.Duration) {
	t.Helper()
	previous := retryAfter
	retryAfter = d
	t.Cleanup(func() { retryAfter = previous })
}

func resetForTest() {
	mu.Lock()
	defer mu.Unlock()
	loginPath = ""
	complete = false
	nextTry = time.Time{}
}
