package agents

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"pis/internal/agent"
)

func TestStoreSeedsBuiltinsOnce(t *testing.T) {
	path := filepath.Join(t.TempDir(), "agents.json")
	store := OpenStore(path)
	defs, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(defs) != 3 {
		t.Fatalf("defs = %d, want 3", len(defs))
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("seed was not written: %v", err)
	}
	if err := store.Remove("scout"); err != nil {
		t.Fatal(err)
	}
	defs, err = store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(defs) != 2 {
		t.Fatalf("defs after remove = %d, want 2", len(defs))
	}
}

func TestStoreSaveValidates(t *testing.T) {
	store := OpenStore(filepath.Join(t.TempDir(), "agents.json"))
	if _, err := store.Save(Definition{Name: "", Instructions: "x"}); err == nil {
		t.Fatal("empty name accepted")
	}
	if _, err := store.Save(Definition{Name: "x", Model: agent.ModelChoice{Provider: "p"}}); err == nil {
		t.Fatal("half model accepted")
	}
	saved, err := store.Save(Definition{
		Name:         " Reviewer ",
		Instructions: "Review only.",
		Tools:        []string{"read", "read", "bad name", ""},
		Model:        agent.ModelChoice{Provider: "anthropic", Model: "claude", Thinking: "high"},
		Enabled:      true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if saved.Name != "Reviewer" || saved.ID == "" {
		t.Fatalf("saved = %+v", saved)
	}
	if len(saved.Tools) != 1 || saved.Tools[0] != "read" {
		t.Fatalf("tools = %v", saved.Tools)
	}
	if !saved.Enabled {
		t.Fatal("enabled was lost")
	}
	reloaded, err := OpenStore(store.path).List()
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, def := range reloaded {
		if def.ID == saved.ID {
			found = true
			if def.Model.Thinking != "high" {
				t.Fatalf("thinking = %q", def.Model.Thinking)
			}
		}
	}
	if !found {
		t.Fatal("saved definition missing after reload")
	}
}

func TestStoreRejectsUnknownThinking(t *testing.T) {
	store := OpenStore(filepath.Join(t.TempDir(), "agents.json"))
	_, err := store.Save(Definition{Name: "x", Model: agent.ModelChoice{Provider: "p", Model: "m", Thinking: "banana"}})
	if err == nil {
		t.Fatal("unknown thinking accepted")
	}
}

func TestLastAssistantText(t *testing.T) {
	path := filepath.Join(t.TempDir(), "session.jsonl")
	lines := []string{
		`{"type":"message","message":{"role":"user","content":[{"type":"text","text":"hi"}]}}`,
		`{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"first"}]}}`,
		`{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"second"},{"type":"toolCall","name":"read"}]}}`,
		`{"type":"message","message":{"role":"toolResult","content":[{"type":"text","text":"result"}]}}`,
	}
	if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	text, err := lastAssistantText(path)
	if err != nil {
		t.Fatal(err)
	}
	if text != "second" {
		t.Fatalf("text = %q", text)
	}
}

func TestHandlerRequiresToken(t *testing.T) {
	service := New(nil, OpenStore(filepath.Join(t.TempDir(), "agents.json")))
	server := httptest.NewServer(service.Handler("secret"))
	defer server.Close()

	resp, err := http.Get(server.URL + "/run?id=x")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("status = %d", resp.StatusCode)
	}

	req, _ := http.NewRequest(http.MethodGet, server.URL+"/run?id=x", nil)
	req.Header.Set("X-Pis-Token", "secret")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("status = %d", resp.StatusCode)
	}
}

func TestStartRunWithoutManager(t *testing.T) {
	service := New(nil, OpenStore(filepath.Join(t.TempDir(), "agents.json")))
	_, err := service.StartRun(context.Background(), "scout", "look", t.TempDir(), "")
	if err == nil {
		t.Fatal("want an error without a manager")
	}
}

func TestObserveSettlesRun(t *testing.T) {
	service := New(nil, OpenStore(filepath.Join(t.TempDir(), "agents.json")))
	session := filepath.Join(t.TempDir(), "session.jsonl")
	if err := os.WriteFile(session, []byte(`{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"done"}]}}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	run := Run{ID: "r1", SessionID: "s1", File: session, Status: StatusRunning, StartedAt: time.Now()}
	service.runs[run.ID] = &run
	service.order = []string{run.ID}

	raw, _ := json.Marshal(map[string]any{
		"type": "message_end",
		"message": map[string]any{
			"role":  "assistant",
			"usage": map[string]any{"totalTokens": 42, "cost": map[string]any{"total": 0.25}},
		},
	})
	service.Observe(agent.Event{SessionID: "s1", Kind: "event", Raw: raw})
	settled, _ := json.Marshal(map[string]any{"type": "agent_settled"})
	service.Observe(agent.Event{SessionID: "s1", Kind: "event", Raw: settled})

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		out := service.Runs()
		if len(out) == 1 && out[0].Status == StatusSettled && out[0].Output == "done" {
			if out[0].Tokens != 42 || out[0].Cost != 0.25 {
				t.Fatalf("usage = %+v", out[0])
			}
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("run did not settle: %+v", service.Runs())
}
