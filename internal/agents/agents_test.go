package agents

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"pis/internal/agent"
)

type fakeRunner struct {
	started   []agent.StartRequest
	startErr  error
	promptErr error
}

func (f *fakeRunner) Start(_ context.Context, req agent.StartRequest) (agent.SessionInfo, error) {
	if f.startErr != nil {
		return agent.SessionInfo{}, f.startErr
	}
	f.started = append(f.started, req)
	return agent.SessionInfo{ID: "s-1"}, nil
}

func (f *fakeRunner) Prompt(context.Context, agent.PromptRequest) (agent.PromptResult, error) {
	if f.promptErr != nil {
		return agent.PromptResult{}, f.promptErr
	}
	return agent.PromptResult{Disposition: "prompted"}, nil
}

func (f *fakeRunner) Abort(context.Context, string) error { return nil }

func (f *fakeRunner) Close(string) {}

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
	workspace := t.TempDir()
	server := httptest.NewServer(service.Handler(func(token string) (string, string, bool) {
		if token == "secret" {
			return "session-1", workspace, true
		}
		return "", "", false
	}))
	defer server.Close()

	resp, err := http.Get(server.URL + "/run?id=x")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("status = %d", resp.StatusCode)
	}

	for _, token := range []string{"wrong", "secret"} {
		req, _ := http.NewRequest(http.MethodGet, server.URL+"/run?id=x", nil)
		req.Header.Set("X-Pis-Token", token)
		resp, err = http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		want := http.StatusUnauthorized
		if token == "secret" {
			want = http.StatusNotFound
		}
		if resp.StatusCode != want {
			t.Fatalf("%s status = %d, want %d", token, resp.StatusCode, want)
		}
	}
}

func TestHandlerScopesRunsToTokenSession(t *testing.T) {
	workspace := t.TempDir()
	other := t.TempDir()
	runner := &fakeRunner{}
	service := &Service{
		runner: runner,
		store:  OpenStore(filepath.Join(t.TempDir(), "agents.json")),
		runs:   map[string]*Run{},
	}
	server := httptest.NewServer(service.Handler(func(token string) (string, string, bool) {
		switch token {
		case "token-a":
			return "session-a", workspace, true
		case "token-b":
			return "session-b", other, true
		}
		return "", "", false
	}))
	defer server.Close()

	call := func(method, token, path string, body any) (int, map[string]any) {
		t.Helper()
		var reader *bytes.Reader
		if body != nil {
			data, err := json.Marshal(body)
			if err != nil {
				t.Fatal(err)
			}
			reader = bytes.NewReader(data)
		} else {
			reader = bytes.NewReader(nil)
		}
		req, err := http.NewRequest(method, server.URL+path, reader)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-Pis-Token", token)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		out := map[string]any{}
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return resp.StatusCode, out
	}

	status, spawned := call(http.MethodPost, "token-a", "/spawn", map[string]any{
		"agent": "scout",
		"task":  "look",
	})
	if status != http.StatusOK {
		t.Fatalf("spawn status = %d, body = %v", status, spawned)
	}
	runID, _ := spawned["id"].(string)
	if runID == "" {
		t.Fatalf("spawn response = %v", spawned)
	}
	if len(runner.started) != 1 {
		t.Fatalf("started = %+v", runner.started)
	}
	if runner.started[0].Parent != "session-a" || runner.started[0].Cwd != workspace {
		t.Fatalf("spawn request = %+v", runner.started[0])
	}
	if status, _ := call(http.MethodGet, "token-a", "/run?id="+runID, nil); status != http.StatusOK {
		t.Fatalf("owner status = %d", status)
	}
	for _, request := range []struct {
		method string
		path   string
		body   any
	}{
		{http.MethodGet, "/run?id=" + runID, nil},
		{http.MethodGet, "/output?id=" + runID, nil},
		{http.MethodPost, "/steer", map[string]any{"id": runID, "message": "stop"}},
		{http.MethodPost, "/stop", map[string]any{"id": runID}},
	} {
		if status, _ := call(request.method, "token-b", request.path, request.body); status != http.StatusNotFound {
			t.Fatalf("other session %s %s status = %d, want 404", request.method, request.path, status)
		}
	}
}

func TestStartRunWithoutManager(t *testing.T) {
	service := New(nil, OpenStore(filepath.Join(t.TempDir(), "agents.json")))
	_, err := service.StartRun(context.Background(), "scout", "look", t.TempDir(), "")
	if err == nil {
		t.Fatal("want an error without a manager")
	}
}

func TestStartRunCarriesWorkspaceTrust(t *testing.T) {
	store := OpenStore(filepath.Join(t.TempDir(), "agents.json"))
	workspace := t.TempDir()
	runner := &fakeRunner{}
	service := &Service{runner: runner, store: store, runs: map[string]*Run{}}
	service.SetTrusted(func(path string) bool { return path == workspace })
	if _, err := service.StartRun(context.Background(), "scout", "look", workspace, ""); err != nil {
		t.Fatal(err)
	}
	if len(runner.started) != 1 || !runner.started[0].Trusted {
		t.Fatalf("trusted request = %+v", runner.started)
	}
	for _, name := range []string{"pis_agent", "pis_web_fetch", "pis_read_document"} {
		if !contains(runner.started[0].Tools, name) {
			t.Fatalf("trusted request tools = %v, missing %s", runner.started[0].Tools, name)
		}
	}
	if contains(runner.started[0].Tools, "pis_web_search") {
		t.Fatalf("trusted request tools = %v, web search is off", runner.started[0].Tools)
	}

	otherRunner := &fakeRunner{}
	other := &Service{runner: otherRunner, store: store, runs: map[string]*Run{}}
	if _, err := other.StartRun(context.Background(), "scout", "look", workspace, ""); err != nil {
		t.Fatal(err)
	}
	if len(otherRunner.started) != 1 || otherRunner.started[0].Trusted {
		t.Fatalf("untrusted request = %+v", otherRunner.started)
	}
	searchRunner := &fakeRunner{}
	search := &Service{runner: searchRunner, store: store, runs: map[string]*Run{}}
	search.SetWebSearch(func() bool { return true })
	if _, err := search.StartRun(context.Background(), "scout", "look", workspace, ""); err != nil {
		t.Fatal(err)
	}
	if len(searchRunner.started) != 1 || !contains(searchRunner.started[0].Tools, "pis_web_search") {
		t.Fatalf("web search request = %+v", searchRunner.started)
	}
}

func TestStartRunWorktreeUsesWorktreeTrust(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git unavailable")
	}
	workspace := t.TempDir()
	git := func(args ...string) string {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", workspace}, args...)...)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v: %s", args, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	git("init")
	git("config", "user.email", "test@example.com")
	git("config", "user.name", "Test")
	if err := os.WriteFile(filepath.Join(workspace, "notes.txt"), []byte("one\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git("add", "notes.txt")
	git("commit", "-m", "initial")

	store := OpenStore(filepath.Join(t.TempDir(), "agents.json"))
	def, err := store.Save(Definition{Name: "Worker", Instructions: "Work.", Tools: []string{"read"}, Worktree: true, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	runner := &fakeRunner{}
	service := &Service{runner: runner, store: store, runs: map[string]*Run{}}
	service.SetTrusted(func(path string) bool { return path == workspace })
	if _, err := service.StartRun(context.Background(), def.ID, "work", workspace, ""); err != nil {
		t.Fatal(err)
	}
	if len(runner.started) != 1 {
		t.Fatalf("started = %d", len(runner.started))
	}
	req := runner.started[0]
	if req.Cwd == workspace {
		t.Fatalf("worktree run used the source workspace: %+v", req)
	}
	if req.Trusted {
		t.Fatalf("worktree inherited trust from the source workspace: %+v", req)
	}
}

func TestStartRunRemovesWorktreeAndBranchOnFailure(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git unavailable")
	}
	workspace := t.TempDir()
	git := func(args ...string) string {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", workspace}, args...)...)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v: %s", args, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	git("init")
	git("config", "user.email", "test@example.com")
	git("config", "user.name", "Test")
	if err := os.WriteFile(filepath.Join(workspace, "notes.txt"), []byte("one\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git("add", "notes.txt")
	git("commit", "-m", "initial")

	store := OpenStore(filepath.Join(t.TempDir(), "agents.json"))
	def, err := store.Save(Definition{Name: "Worker", Instructions: "Work.", Tools: []string{"read"}, Worktree: true, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	for name, runner := range map[string]*fakeRunner{
		"start":  {startErr: errors.New("start failed")},
		"prompt": {promptErr: errors.New("prompt failed")},
	} {
		service := &Service{runner: runner, store: store, runs: map[string]*Run{}}
		if _, err := service.StartRun(context.Background(), def.ID, "work", workspace, ""); err == nil {
			t.Fatalf("%s failure was ignored", name)
		}
		if branches := git("branch", "--list", "pis-agent/*"); branches != "" {
			t.Fatalf("%s failure kept branch: %q", name, branches)
		}
		list := git("worktree", "list", "--porcelain")
		if strings.Count(list, "worktree ") != 1 {
			t.Fatalf("%s failure kept worktree: %s", name, list)
		}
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
