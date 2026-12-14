package agent

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

func TestAssistantUsage(t *testing.T) {
	raw := []byte(`{"type":"message_end","message":{"role":"assistant","usage":{"totalTokens":120,"cost":{"total":0.5}}}}`)
	cost, tokens := assistantUsage(raw)
	if cost != 0.5 || tokens != 120 {
		t.Fatalf("cost=%v tokens=%d", cost, tokens)
	}
	if cost, tokens := assistantUsage([]byte(`{"type":"message_end","message":{"role":"user"}}`)); cost != 0 || tokens != 0 {
		t.Fatal("user message reported usage")
	}
	if cost, tokens := assistantUsage([]byte(`not json`)); cost != 0 || tokens != 0 {
		t.Fatal("bad json reported usage")
	}
}

func TestTodayUsageSumsLedger(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.jsonl")
	manager := NewManager(func(Event) {})
	manager.SetUsagePath(path)
	now := time.Now()
	if err := appendUsage(path, usageRecord{At: now, SessionID: "a", Cost: 0.25, Tokens: 100}); err != nil {
		t.Fatal(err)
	}
	if err := appendUsage(path, usageRecord{At: now.Add(-48 * time.Hour), SessionID: "b", Cost: 9, Tokens: 900}); err != nil {
		t.Fatal(err)
	}
	file, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := file.WriteString("not json\n"); err != nil {
		t.Fatal(err)
	}
	file.Close()

	got := manager.TodayUsage()
	if got.Cost != 0.25 || got.Tokens != 100 || got.Runs != 1 {
		t.Fatalf("today = %+v", got)
	}
	if got.Date != now.Format("2006-01-02") {
		t.Fatalf("date = %q", got.Date)
	}
}

func TestUsageRefreshParsesCapEvent(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{
		"type": "message_end",
		"message": map[string]any{
			"role":  "assistant",
			"usage": map[string]any{"totalTokens": 10, "cost": map[string]any{"total": 0.01}},
		},
	})
	cost, tokens := assistantUsage(raw)
	if cost != 0.01 || tokens != 10 {
		t.Fatalf("cost=%v tokens=%d", cost, tokens)
	}
}

func TestObserveKeepsUsageAcrossAgentTurns(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.jsonl")
	m := NewManager(func(Event) {})
	m.SetUsagePath(path)
	id := "s1"
	m.sessions[id] = &session{info: SessionInfo{ID: id}}

	message := func(cost float64, tokens int) []byte {
		return []byte(`{"type":"message_end","message":{"role":"assistant","usage":{"totalTokens":` +
			strconv.Itoa(tokens) + `,"cost":{"total":` + strconv.FormatFloat(cost, 'f', 4, 64) + `}}}}`)
	}
	m.observe(id, []byte(`{"type":"agent_start"}`))
	m.observe(id, message(0.01, 100))
	m.observe(id, []byte(`{"type":"agent_start"}`))
	m.observe(id, message(0.02, 200))
	m.observe(id, []byte(`{"type":"agent_settled"}`))

	usage := m.TodayUsage()
	if usage.Cost < 0.0299 || usage.Cost > 0.0301 {
		t.Fatalf("cost = %v, want 0.03", usage.Cost)
	}
	if usage.Tokens != 300 || usage.Runs != 1 {
		t.Fatalf("usage = %+v, want 300 tokens in one run", usage)
	}
}
