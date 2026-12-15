package app

import (
	"os"
	"path/filepath"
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
