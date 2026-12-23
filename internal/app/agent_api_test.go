package app

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"pis/internal/agent"
	"pis/internal/settings"
)

func TestAgentAPIStartChecksTrustFromSessionPath(t *testing.T) {
	t.Setenv("PI_CODING_AGENT_DIR", t.TempDir())
	argsPath := filepath.Join(t.TempDir(), "args.txt")
	t.Setenv("PIS_FAKE_PI", "1")
	t.Setenv("PIS_FAKE_PI_ARGS", argsPath)

	workspace := t.TempDir()
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	mgr := newFakeManager(t)
	svc := New(store, t.TempDir(), mgr)
	if _, err := svc.SetTrust(workspace, "trusted"); err != nil {
		t.Fatal(err)
	}
	sessionPath := filepath.Join(t.TempDir(), "path-only.jsonl")
	header := fmt.Sprintf("{\"type\":\"session\",\"id\":\"s1\",\"cwd\":%q}\n", workspace)
	if err := os.WriteFile(sessionPath, []byte(header), 0o600); err != nil {
		t.Fatal(err)
	}

	api := NewAgentAPI(mgr, svc, nil)
	info, err := api.Start(context.Background(), agent.StartRequest{Path: sessionPath})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	defer mgr.Close(info.ID)

	raw, err := os.ReadFile(argsPath)
	if err != nil {
		t.Fatalf("read fake pi args: %v", err)
	}
	approved := false
	for _, arg := range strings.Split(strings.TrimSpace(string(raw)), "\n") {
		if arg == "--approve" {
			approved = true
			break
		}
	}
	if !approved {
		t.Fatalf("pi args = %q, want --approve from the trusted session workspace", strings.Split(strings.TrimSpace(string(raw)), "\n"))
	}
}
