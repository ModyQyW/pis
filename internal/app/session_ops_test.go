package app

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"pis/internal/settings"
)

func TestProfilesSwitchAgentDir(t *testing.T) {
	base := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", base)
	dataDir := t.TempDir()
	store, err := settings.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, dataDir, nil)
	if err := svc.SetProfile("work"); err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(dataDir, "profiles", "work", "agent")
	if got := os.Getenv("PI_CODING_AGENT_DIR"); got != want {
		t.Fatalf("env = %q, want %q", got, want)
	}
	if info, err := os.Stat(want); err != nil || !info.IsDir() {
		t.Fatalf("profile dir not created: %v", err)
	}
	if store.Snapshot().Profile != "work" {
		t.Fatalf("profile = %q", store.Snapshot().Profile)
	}
	profiles := svc.Profiles()
	if len(profiles) != 2 || profiles[0] != "default" || profiles[1] != "work" {
		t.Fatalf("profiles = %v", profiles)
	}
	if err := svc.SetProfile("default"); err != nil {
		t.Fatal(err)
	}
	if got := os.Getenv("PI_CODING_AGENT_DIR"); got != base {
		t.Fatalf("env after default = %q, want %q", got, base)
	}
	if err := svc.SetProfile("../evil"); err == nil {
		t.Fatal("expected invalid profile error")
	}
}

func TestMoveToWorktreeCleansUpOnFailure(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	t.Setenv("PI_CODING_AGENT_DIR", t.TempDir())
	sessionDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_SESSION_DIR", sessionDir)
	workspace := t.TempDir()
	runGit := func(args ...string) string {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", workspace}, args...)...)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	runGit("init", "-q")
	runGit("config", "user.name", "test")
	runGit("config", "user.email", "test@example.com")
	runGit("config", "commit.gpgsign", "false")
	if err := os.WriteFile(filepath.Join(workspace, "a.txt"), []byte("one\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	runGit("add", "a.txt")
	runGit("commit", "-qm", "first")
	badSession := filepath.Join(sessionDir, "bad.jsonl")
	if err := os.WriteFile(badSession, []byte("not a session\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(t.TempDir(), "worktree")
	svc := NewSessions(nil, func(string) bool { return true }, func(string) bool { return true }, t.TempDir())
	if _, err := svc.MoveToWorktree(context.Background(), badSession, workspace, "move-test", target); err == nil {
		t.Fatal("invalid session did not fail")
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatalf("worktree path remains: %v", err)
	}
	if branches := runGit("branch", "--list", "move-test"); branches != "" {
		t.Fatalf("branch remains: %q", branches)
	}
}

func TestSchedulePersistsValidatesAndCancels(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	t.Setenv("PI_CODING_AGENT_SESSION_DIR", "")
	ws := t.TempDir()
	sessionDir := filepath.Join(agentDir, "sessions", "--ws--")
	if err := os.MkdirAll(sessionDir, 0o700); err != nil {
		t.Fatal(err)
	}
	sessionFile := filepath.Join(sessionDir, "s.jsonl")
	if err := os.WriteFile(sessionFile, []byte("{}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	dataDir := t.TempDir()
	svc := NewSessions(nil, nil, nil, dataDir)
	due := time.Now().Add(time.Hour).UTC().Format(time.RFC3339)
	item, err := svc.AddSchedule(sessionFile, ws, "check the tests", due)
	if err != nil {
		t.Fatal(err)
	}
	if item.ID == "" || item.Message != "check the tests" {
		t.Fatalf("item = %+v", item)
	}
	// A fresh service reads the saved schedule from disk.
	reloaded := NewSessions(nil, nil, nil, dataDir)
	list := reloaded.Schedules()
	if len(list) != 1 || list[0].ID != item.ID {
		t.Fatalf("schedules = %+v", list)
	}
	for _, bad := range []struct {
		file, message, due string
	}{
		{filepath.Join(ws, "x.txt"), "m", due},
		{sessionFile, "", due},
		{sessionFile, "m", "tomorrow"},
	} {
		if _, err := svc.AddSchedule(bad.file, ws, bad.message, bad.due); err == nil {
			t.Fatalf("expected validation error for %+v", bad)
		}
	}
	if err := svc.CancelSchedule(item.ID); err != nil {
		t.Fatal(err)
	}
	if err := svc.CancelSchedule(item.ID); err == nil {
		t.Fatal("expected error for unknown schedule")
	}
	afterCancel := NewSessions(nil, nil, nil, dataDir)
	if len(afterCancel.Schedules()) != 0 {
		t.Fatal("cancel did not persist")
	}
}
