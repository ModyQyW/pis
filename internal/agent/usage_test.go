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
	cost, tokens := AssistantUsage(raw)
	if cost != 0.5 || tokens != 120 {
		t.Fatalf("cost=%v tokens=%d", cost, tokens)
	}
	if cost, tokens := AssistantUsage([]byte(`{"type":"message_end","message":{"role":"user"}}`)); cost != 0 || tokens != 0 {
		t.Fatal("user message reported usage")
	}
	if cost, tokens := AssistantUsage([]byte(`not json`)); cost != 0 || tokens != 0 {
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

func TestUsageHistoryGroupsByLocalDay(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.jsonl")
	manager := NewManager(func(Event) {})
	manager.SetUsagePath(path)
	now := time.Now()
	recent := now.AddDate(0, 0, -5)
	old := now.AddDate(0, 0, -45)
	for _, rec := range []usageRecord{
		{At: now, SessionID: "a", Cost: 0.2, Tokens: 10},
		{At: now, SessionID: "b", Cost: 0.3, Tokens: 20},
		{At: recent, SessionID: "c", Cost: 1, Tokens: 100},
		{At: old, SessionID: "d", Cost: 9, Tokens: 900},
	} {
		if err := appendUsage(path, rec); err != nil {
			t.Fatal(err)
		}
	}
	history := manager.UsageHistory(30)
	if len(history) != 2 {
		t.Fatalf("history = %+v", history)
	}
	today := now.Format("2006-01-02")
	if history[0].Date != today || history[0].Cost != 0.5 || history[0].Tokens != 30 || history[0].Runs != 2 {
		t.Fatalf("today = %+v", history[0])
	}
	if history[1].Date != recent.Format("2006-01-02") || history[1].Cost != 1 || history[1].Runs != 1 {
		t.Fatalf("recent = %+v", history[1])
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
	cost, tokens := AssistantUsage(raw)
	if cost != 0.01 || tokens != 10 {
		t.Fatalf("cost=%v tokens=%d", cost, tokens)
	}
}

// Prompt marks the session streaming before pi emits agent_start. The cap
// must still abort in every run, not only in the first one.
func TestSpendCapAbortsEveryRun(t *testing.T) {
	pr, pw, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer pr.Close()
	events := make(chan Event, 4)
	m := NewManager(func(ev Event) { events <- ev })
	defer m.coalesce.Close()
	m.SetSpendCap(1)
	id := "s1"
	m.sessions[id] = &session{
		info: SessionInfo{ID: id},
		proc: &process{stdin: pw, done: make(chan struct{}), pending: map[string]chan Response{}},
	}
	message := []byte(`{"type":"message_end","message":{"role":"assistant","usage":{"totalTokens":10,"cost":{"total":1.5}}}}`)
	for run := 1; run <= 2; run++ {
		m.mu.Lock()
		m.sessions[id].info.Streaming = true
		m.mu.Unlock()
		m.observe(id, []byte(`{"type":"agent_start"}`))
		m.observe(id, message)
		select {
		case ev := <-events:
			if ev.Status != "spend-cap" {
				t.Fatalf("run %d: event = %+v", run, ev)
			}
		case <-time.After(time.Second):
			t.Fatalf("run %d: the cap did not abort", run)
		}
		buf := make([]byte, 128)
		_ = pr.SetReadDeadline(time.Now().Add(time.Second))
		if _, err := pr.Read(buf); err != nil {
			t.Fatalf("run %d: abort was not written to pi: %v", run, err)
		}
		m.observe(id, []byte(`{"type":"agent_settled"}`))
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
