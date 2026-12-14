package agent

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"pis/internal/bridge"
	"pis/internal/piinfo"
)

// This test loads the bundled bridge into the installed pi. It sends no
// prompt, so it does not spend model tokens. Run with PIS_INTEGRATION=1.
func TestStartWithBundledBridge(t *testing.T) {
	if os.Getenv("PIS_INTEGRATION") != "1" {
		t.Skip("set PIS_INTEGRATION=1 to run against the installed pi")
	}
	st := piinfo.Discover(context.Background(), os.Getenv("PIS_PI"), false)
	if !st.Found || !st.Compatible {
		t.Fatalf("pi is not usable: %+v", st)
	}
	entry, err := bridge.Ensure(t.TempDir())
	if err != nil {
		t.Fatalf("ensure bridge: %v", err)
	}
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	t.Setenv("PI_CODING_AGENT_SESSION_DIR", t.TempDir())
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()

	m := NewManager(func(Event) {})
	defer m.Shutdown()
	m.SetExecutable(st.Path)
	m.SetBridgePath(entry)

	info, err := m.Start(ctx, StartRequest{Cwd: t.TempDir()})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	defer m.Close(info.ID)
	commands, err := m.GetCommands(ctx, info.ID)
	if err != nil {
		t.Fatalf("GetCommands: %v", err)
	}
	if !strings.Contains(string(commands), "pis-plan") || !strings.Contains(string(commands), "pis-review") {
		t.Fatalf("bridge commands missing: %s", commands)
	}
}
