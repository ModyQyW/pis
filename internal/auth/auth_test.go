package auth

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestSplitCompleteUTF8(t *testing.T) {
	// "ok│x": the box character is three bytes. Split it after two.
	full := []byte("ok\u2502x")
	complete, rest := splitCompleteUTF8(full[:4])
	if string(complete) != "ok" || len(rest) != 2 {
		t.Fatalf("complete=%q rest=%q", complete, rest)
	}
	joined := append([]byte(nil), rest...)
	joined = append(joined, full[4:]...)
	complete, rest = splitCompleteUTF8(joined)
	if string(complete) != "\u2502x" || len(rest) != 0 {
		t.Fatalf("complete=%q rest=%q", complete, rest)
	}
	// A complete string passes through unchanged.
	complete, rest = splitCompleteUTF8([]byte("plain"))
	if string(complete) != "plain" || len(rest) != 0 {
		t.Fatalf("complete=%q rest=%q", complete, rest)
	}
}

func TestLoginPtyRoundTrip(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("pty fixture")
	}
	dir := t.TempDir()
	script := filepath.Join(dir, "pi")
	if err := os.WriteFile(script, []byte("#!/bin/sh\nprintf 'Login prompt\\n'\nread line\necho \"got:$line\"\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	var (
		mu  sync.Mutex
		out strings.Builder
	)
	output := func() string {
		mu.Lock()
		defer mu.Unlock()
		return out.String()
	}
	exits := make(chan Exit, 1)
	m := New(func() string { return script }, func(o Output) {
		mu.Lock()
		out.WriteString(o.Data)
		mu.Unlock()
	}, func(e Exit) { exits <- e })
	info, err := m.Start("test", false)
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) && !strings.Contains(output(), "Login prompt") {
		time.Sleep(20 * time.Millisecond)
	}
	if !strings.Contains(output(), "Login prompt") {
		t.Fatalf("no prompt: %q", output())
	}
	if err := m.Write(info.ID, "hello\n"); err != nil {
		t.Fatal(err)
	}
	select {
	case e := <-exits:
		if e.Code != 0 {
			t.Fatalf("exit: %+v", e)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("login did not exit")
	}
	if !strings.Contains(output(), "got:hello") {
		t.Fatalf("missing echo: %q", output())
	}
}

func TestSecondLoginIsRefused(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("pty fixture")
	}
	dir := t.TempDir()
	script := filepath.Join(dir, "pi")
	if err := os.WriteFile(script, []byte("#!/bin/sh\nread line\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	m := New(func() string { return script }, func(Output) {}, func(Exit) {})
	first, err := m.Start("test", false)
	if err != nil {
		t.Fatal(err)
	}
	defer m.Shutdown()
	if _, err := m.Start("test", false); err == nil {
		t.Fatal("a second login must be refused while one is open")
	}
	if err := m.Cancel(first.ID); err != nil {
		t.Fatal(err)
	}
}

func TestStartRejectsInvalidProvider(t *testing.T) {
	m := New(func() string { return "pi" }, func(Output) {}, func(Exit) {})
	for _, provider := range []string{".anthropic", "-openai", "foo..bar", ".."} {
		if _, err := m.Start(provider, false); err == nil {
			t.Fatalf("provider %q must be rejected", provider)
		}
	}
}
