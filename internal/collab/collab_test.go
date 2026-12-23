package collab

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"pis/internal/agent"
)

func rawEvent(t *testing.T, value any) agent.RawJSON {
	t.Helper()
	data, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return agent.RawJSON(data)
}

func TestRecordAndReplaySession(t *testing.T) {
	svc := New(t.TempDir())
	defer svc.Shutdown()
	rec, err := svc.StartRecording("session-1", "Build feature", "/tmp/app")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.StartRecording("session-1", "again", ""); err == nil {
		t.Fatal("duplicate recording was accepted")
	}
	svc.Observe(agent.Event{
		SessionID: "session-1",
		Kind:      "event",
		Raw: rawEvent(t, map[string]any{
			"type": "message_end",
			"message": map[string]any{
				"role":    "assistant",
				"content": []any{map[string]any{"type": "text", "text": "Done."}},
			},
		}),
	})
	svc.Observe(agent.Event{
		SessionID: "session-1",
		Kind:      "event",
		Raw: rawEvent(t, map[string]any{
			"type":     "tool_execution_start",
			"toolName": "bash",
			"args":     map[string]any{"command": "go test ./..."},
		}),
	})
	stopped, err := svc.StopRecording("session-1")
	if err != nil {
		t.Fatal(err)
	}
	if stopped.Events != 2 || stopped.EndedAt == nil || stopped.EndedAt.IsZero() || stopped.ID != rec.ID {
		t.Fatalf("stopped = %+v", stopped)
	}
	list := svc.Recordings()
	if len(list) != 1 || list[0].ID != rec.ID || list[0].Title != "Build feature" {
		t.Fatalf("recordings = %+v", list)
	}
	entries, err := svc.Replay(rec.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 || entries[0].Role != "assistant" || entries[0].Text != "Done." {
		t.Fatalf("entries = %+v", entries)
	}
	if entries[1].Kind != "tool" || entries[1].Tool != "bash" || !strings.Contains(entries[1].Text, "go test") {
		t.Fatalf("tool entry = %+v", entries[1])
	}
	if _, err := svc.Replay("../escape"); err == nil {
		t.Fatal("bad recording id was accepted")
	}
	if _, err := svc.StopRecording("session-1"); err == nil {
		t.Fatal("stopping a stopped recording was accepted")
	}
}

func TestReplayUsesNestedToolResultName(t *testing.T) {
	entry, ok := replayEntry(RecordedEvent{Event: agent.Event{
		Kind: "event",
		Raw: rawEvent(t, map[string]any{
			"type": "message_end",
			"message": map[string]any{
				"role":     "toolResult",
				"toolName": "read",
				"content":  "file contents",
			},
		}),
	}})
	if !ok || entry.Role != "toolResult" || entry.Tool != "read" || entry.Text != "file contents" {
		t.Fatalf("tool result replay = %+v ok=%v", entry, ok)
	}
}

func TestShareServesViewerAndStreamsEvents(t *testing.T) {
	svc := New(t.TempDir())
	defer svc.Shutdown()
	share, err := svc.StartShare("session-2", "Live session", "/tmp/app", false)
	if err != nil {
		t.Fatal(err)
	}
	if share.URL == "" || !strings.HasPrefix(share.URL, "http://127.0.0.1:") {
		t.Fatalf("share = %+v", share)
	}
	resp, err := http.Get(share.URL)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(body), "Live session") {
		t.Fatalf("viewer status=%d body=%s", resp.StatusCode, body)
	}
	bad, err := http.Get(strings.Replace(share.URL, "/s/", "/x/", 1))
	if err != nil {
		t.Fatal(err)
	}
	bad.Body.Close()
	if bad.StatusCode != http.StatusNotFound {
		t.Fatalf("bad token status = %d", bad.StatusCode)
	}
	svc.Observe(agent.Event{
		SessionID: "session-2",
		Kind:      "event",
		Raw: rawEvent(t, map[string]any{
			"type": "message_end",
			"message": map[string]any{
				"role":    "assistant",
				"content": []any{map[string]any{"type": "text", "text": "streamed"}},
			},
		}),
	})
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, share.URL+"/events", nil)
	stream, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Body.Close()
	reader := bufio.NewReader(stream.Body)
	line, err := reader.ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(line, "data: ") || !strings.Contains(line, "streamed") {
		t.Fatalf("first SSE line = %q", line)
	}
	if shares := svc.Shares(); len(shares) != 1 || shares[0].SessionID != "session-2" {
		t.Fatalf("shares = %+v", shares)
	}
	if err := svc.StopShare("session-2"); err != nil {
		t.Fatal(err)
	}
	cancel()
	if len(svc.Shares()) != 0 {
		t.Fatal("share remained after stop")
	}
	if _, err := http.Get(share.URL); err == nil {
		t.Fatal("viewer remained reachable after stop")
	}
}

func TestShareHistoryIsBoundedByBytes(t *testing.T) {
	sh := &shareState{subs: map[chan []byte]struct{}{}}
	encoded := []byte(strings.Repeat("x", 200<<10))
	for range 10 {
		sh.publish(encoded, agent.Event{})
	}
	total := 0
	for _, line := range sh.history {
		total += len(line)
	}
	if total > maxHistoryBytes || sh.historyBytes != total {
		t.Fatalf("history bytes = %d (sum %d), limit = %d", sh.historyBytes, total, maxHistoryBytes)
	}
	if want := maxHistoryBytes / (len(encoded) + 8); len(sh.history) != want {
		t.Fatalf("history lines = %d, want %d", len(sh.history), want)
	}

	huge := []byte(strings.Repeat("y", maxHistoryBytes+1))
	ch := make(chan []byte, 1)
	sh.subs[ch] = struct{}{}
	sh.publish(huge, agent.Event{})
	if sh.historyBytes != total || len(sh.history) != maxHistoryBytes/(len(encoded)+8) {
		t.Fatalf("oversized event changed history bytes=%d lines=%d", sh.historyBytes, len(sh.history))
	}
	select {
	case line := <-ch:
		if !strings.HasPrefix(string(line), "data: ") {
			t.Fatalf("live event = %q", line[:min(len(line), 16)])
		}
	default:
		t.Fatal("oversized event did not reach a live viewer")
	}
}

func TestRecordingSizeLimitSurfacesError(t *testing.T) {
	dir := t.TempDir()
	svc := New(dir)
	svc.maxRecordingBytes = 256
	defer svc.Shutdown()

	rec, err := svc.StartRecording("session-limit", "Large session", "/tmp/app")
	if err != nil {
		t.Fatal(err)
	}
	svc.Observe(agent.Event{
		SessionID: "session-limit",
		Kind:      "status",
		Status:    "running",
	})
	svc.Observe(agent.Event{
		SessionID: "session-limit",
		Kind:      "error",
		Error:     strings.Repeat("x", 400),
	})

	// Metadata records the error as soon as the limit is hit.
	list := svc.Recordings()
	if len(list) != 1 || list[0].ID != rec.ID {
		t.Fatalf("recordings = %+v", list)
	}
	if !strings.Contains(list[0].Error, "size limit") {
		t.Fatalf("recording error = %q, want size limit message", list[0].Error)
	}

	stopped, err := svc.StopRecording("session-limit")
	if err == nil || !strings.Contains(err.Error(), "size limit") {
		t.Fatalf("StopRecording err = %v, want size limit error", err)
	}
	if stopped.EndedAt == nil || !strings.Contains(stopped.Error, "size limit") {
		t.Fatalf("stopped = %+v", stopped)
	}

	// Reload from disk to confirm the error persisted in metadata.
	reloaded := New(dir)
	reloadedList := reloaded.Recordings()
	if len(reloadedList) != 1 || !strings.Contains(reloadedList[0].Error, "size limit") {
		t.Fatalf("reloaded recordings = %+v", reloadedList)
	}
}

func TestSlowViewerReceivesDropNotice(t *testing.T) {
	sh := &shareState{
		subs:    map[chan []byte]struct{}{},
		dropped: map[chan []byte]bool{},
	}
	ch := make(chan []byte, 1)
	sh.subs[ch] = struct{}{}
	ev := agent.Event{SessionID: "s", Kind: "event"}
	sh.publish([]byte(`{"kind":"event","n":1}`), ev)
	sh.publish([]byte(`{"kind":"event","n":2}`), ev)
	if len(ch) != 1 || sh.dropped[ch] != true {
		t.Fatalf("slow viewer state: len=%d dropped=%v", len(ch), sh.dropped[ch])
	}
	if got := string(<-ch); !strings.Contains(got, `"n":1`) {
		t.Fatalf("first event = %q", got)
	}
	sh.publish([]byte(`{"kind":"event","n":3}`), ev)
	if got := string(<-ch); !strings.Contains(got, "could not keep up") {
		t.Fatalf("drop notice = %q", got)
	}
	sh.publish([]byte(`{"kind":"event","n":4}`), ev)
	if got := string(<-ch); !strings.Contains(got, `"n":4`) {
		t.Fatalf("resumed event = %q", got)
	}
}
