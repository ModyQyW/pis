package sessions

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func isolateAgentDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", dir)
	t.Setenv("PI_CODING_AGENT_SESSION_DIR", "")
	return dir
}

func sessionFile(t *testing.T, workspace, id, text string) string {
	t.Helper()
	dirs := SessionDirs(workspace, false)
	if len(dirs) == 0 {
		t.Fatal("no session dir")
	}
	if err := os.MkdirAll(dirs[0], 0o700); err != nil {
		t.Fatal(err)
	}
	header, _ := json.Marshal(map[string]any{
		"type": "session", "version": 3, "id": id, "timestamp": time.Now().UTC().Format(time.RFC3339), "cwd": workspace,
	})
	entry, _ := json.Marshal(map[string]any{
		"type": "message", "id": "e1", "timestamp": time.Now().UTC().Format(time.RFC3339),
		"message": map[string]any{"role": "user", "content": []map[string]any{{"type": "text", "text": text}}, "timestamp": time.Now().UnixMilli()},
	})
	path := filepath.Join(dirs[0], sessionFileName(id))
	if err := os.WriteFile(path, []byte(string(header)+"\n"+string(entry)+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestPackUnpackRewritesWorkspace(t *testing.T) {
	isolateAgentDir(t)
	ws1 := t.TempDir()
	ws2 := t.TempDir()
	path := sessionFile(t, ws1, "abc", "hello")
	archive := filepath.Join(t.TempDir(), "packed.tar.gz")
	if err := Pack(path, archive); err != nil {
		t.Fatal(err)
	}
	unpacked, err := Unpack(archive, ws2, false)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(unpacked)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	if len(lines) != 2 {
		t.Fatalf("lines = %d", len(lines))
	}
	var header map[string]any
	if err := json.Unmarshal([]byte(lines[0]), &header); err != nil {
		t.Fatal(err)
	}
	abs, _ := filepath.Abs(ws2)
	if header["cwd"] != abs {
		t.Fatalf("cwd = %v, want %s", header["cwd"], abs)
	}
	if !strings.Contains(lines[1], "hello") {
		t.Fatalf("content lost: %s", lines[1])
	}
	// A corrupt archive must not create a session.
	bad := filepath.Join(t.TempDir(), "bad.tar.gz")
	_ = os.WriteFile(bad, []byte("not a gzip"), 0o600)
	if _, err := Unpack(bad, ws2, false); err == nil {
		t.Fatal("expected error for corrupt archive")
	}
}

func TestPackRejectsNonSessionPath(t *testing.T) {
	isolateAgentDir(t)
	if err := Pack(filepath.Join(t.TempDir(), "x.txt"), filepath.Join(t.TempDir(), "x.tar.gz")); err == nil {
		t.Fatal("expected error")
	}
}

func TestRedactMasksSecretsAndKeepsStructure(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "s.jsonl")
	body := `{"type":"message","message":{"content":"api_key=supersecret12345 sk-abcdefghijklmnopqrstuv and me@example.com"}}` + "\n"
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(dir, "redacted.jsonl")
	if _, err := Redact(path, out); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	var row map[string]any
	if err := json.Unmarshal([]byte(strings.TrimSpace(string(data))), &row); err != nil {
		t.Fatal(err)
	}
	text := string(data)
	for _, secret := range []string{"supersecret12345", "sk-abcdefghijklmnopqrstuv", "me@example.com"} {
		if strings.Contains(text, secret) {
			t.Fatalf("secret leaked: %s in %s", secret, text)
		}
	}
	if !strings.Contains(text, "[REDACTED]") {
		t.Fatalf("expected redaction marker: %s", text)
	}
	original, _ := os.ReadFile(path)
	if string(original) != body {
		t.Fatal("redaction changed the original file")
	}
	if _, err := Redact(path, path); err == nil {
		t.Fatal("expected same-file redaction rejection")
	}
	again, _ := os.ReadFile(path)
	if string(again) != body {
		t.Fatal("same-file rejection changed the original file")
	}
}

func TestImportClaudeAndCodex(t *testing.T) {
	isolateAgentDir(t)
	ws := t.TempDir()
	claude := filepath.Join(t.TempDir(), "claude.jsonl")
	lines := []string{
		`{"type":"user","timestamp":"2026-01-01T00:00:00Z","message":{"role":"user","content":"fix the bug"}}`,
		`{"type":"assistant","timestamp":"2026-01-01T00:00:01Z","message":{"role":"assistant","model":"claude-x","content":[{"type":"text","text":"reading"},{"type":"tool_use","id":"t1","name":"Read","input":{"path":"a"}}]}}`,
		`{"type":"user","timestamp":"2026-01-01T00:00:02Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"file text"}]}}`,
	}
	if err := os.WriteFile(claude, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	out, err := Import("", claude, ws, false)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(out)
	text := string(data)
	for _, want := range []string{`"version":3`, `"role":"user"`, `"type":"toolCall"`, `"name":"Read"`, `"role":"toolResult"`, `"toolName":"Read"`, `"file text"`} {
		if !strings.Contains(text, want) {
			t.Errorf("missing %s in %s", want, text)
		}
	}
	if !strings.Contains(text, ws) {
		t.Errorf("header cwd missing")
	}

	codex := filepath.Join(t.TempDir(), "codex.jsonl")
	codexLines := []string{
		`{"timestamp":"2026-01-01T00:00:00Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"hello codex"}]}}`,
		`{"timestamp":"2026-01-01T00:00:01Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"hi"}]}}`,
	}
	if err := os.WriteFile(codex, []byte(strings.Join(codexLines, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	out, err = Import("", codex, ws, false)
	if err != nil {
		t.Fatal(err)
	}
	data, _ = os.ReadFile(out)
	if !strings.Contains(string(data), "hello codex") || !strings.Contains(string(data), `"role":"assistant"`) {
		t.Fatalf("unexpected codex import: %s", data)
	}
	// Codex event_msg messages work when response_item is absent.
	events := filepath.Join(t.TempDir(), "events.jsonl")
	if err := os.WriteFile(events, []byte(`{"type":"event_msg","payload":{"type":"user_message","message":"event prompt"}}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Import("codex", events, ws, false); err != nil {
		t.Fatal(err)
	}
}

func TestCollectIncludesTrustedProjectSessionDir(t *testing.T) {
	isolateAgentDir(t)
	ws := t.TempDir()
	projectDir := filepath.Join(t.TempDir(), "project-sessions")
	if err := os.MkdirAll(filepath.Join(ws, ".pi"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(projectDir, 0o700); err != nil {
		t.Fatal(err)
	}
	cfg := `{"sessionDir":` + `"` + strings.ReplaceAll(projectDir, `\`, `\\`) + `"` + `}`
	if err := os.WriteFile(filepath.Join(ws, ".pi", "settings.json"), []byte(cfg), 0o600); err != nil {
		t.Fatal(err)
	}
	dirs := SessionDirs(ws, true)
	if len(dirs) == 0 || dirs[0] != filepath.Join(projectDir, EncodeWorkspace(ws)) {
		t.Fatalf("dirs = %v", dirs)
	}
	sessionPath := filepath.Join(dirs[0], sessionFileName("proj"))
	if err := os.MkdirAll(dirs[0], 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(sessionPath, []byte(`{"type":"session"}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-60 * 24 * time.Hour)
	if err := os.Chtimes(sessionPath, old, old); err != nil {
		t.Fatal(err)
	}
	moved, err := Collect(ws, time.Now().Add(-time.Hour), 0, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(moved) != 1 {
		t.Fatalf("moved = %v", moved)
	}
}

func TestCollectArchivesOldAndSkipsOpen(t *testing.T) {
	agentDir := isolateAgentDir(t)
	ws := t.TempDir()
	paths := []string{}
	for i := 0; i < 7; i++ {
		p := sessionFile(t, ws, "id"+string(rune('a'+i)), "msg")
		mod := time.Now().Add(-time.Duration(10+i) * 24 * time.Hour)
		if err := os.Chtimes(p, mod, mod); err != nil {
			t.Fatal(err)
		}
		paths = append(paths, p)
	}
	// paths[0] is newest (i=0 -> 10 days); retain 5 leaves paths[5], paths[6].
	open := paths[5]
	moved, err := Collect(ws, time.Now().Add(-time.Hour), 5, false, func(p string) bool { return p == open })
	if err != nil {
		t.Fatal(err)
	}
	if len(moved) != 1 {
		t.Fatalf("moved %d files, want 1: %v", len(moved), moved)
	}
	if _, err := os.Stat(open); err != nil {
		t.Fatal("open session must stay in place")
	}
	if _, err := os.Stat(moved[0]); err != nil {
		t.Fatal("archived file missing")
	}
	if !strings.HasPrefix(moved[0], filepath.Join(agentDir, "archive")) {
		t.Fatalf("archive path = %s", moved[0])
	}
}

func TestRedactAuthorizationHeadersAndShortBearer(t *testing.T) {
	cases := []struct {
		in     string
		secret string
	}{
		{`Authorization: Basic dXNlcjpwYXNz`, "dXNlcjpwYXNz"},
		{`authorization: Bearer abc123`, "abc123"},
		{`Proxy-Authorization: Token tok123`, "tok123"},
		{`Authorization: Digest dXNlcjpwYXNz`, "dXNlcjpwYXNz"},
		{`"Authorization": "Bearer abc123"`, "abc123"},
		{`\"Authorization\": \"Basic dXNlcjpwYXNz\"`, "dXNlcjpwYXNz"},
		{`token: abcdefgh`, "abcdefgh"},
	}
	for _, tc := range cases {
		got := redactString(tc.in)
		if strings.Contains(got, tc.secret) {
			t.Fatalf("redactString(%q) leaked %q: %q", tc.in, tc.secret, got)
		}
		if !strings.Contains(got, "[REDACTED]") {
			t.Fatalf("redactString(%q) = %q, want redaction marker", tc.in, got)
		}
	}
}

func TestConvertCodexKeepsRepeatedTurnsAndOrder(t *testing.T) {
	isolateAgentDir(t)
	ws := t.TempDir()
	dir := t.TempDir()
	write := func(name string, lines []string) string {
		t.Helper()
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	responseUser := func(text string) string {
		return `{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"` + text + `"}]}}`
	}
	responseAssistant := func(text string) string {
		return `{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"` + text + `"}]}}`
	}
	event := func(kind, text string) string {
		return `{"type":"event_msg","payload":{"type":"` + kind + `","message":"` + text + `"}}`
	}
	messages := func(path string) []string {
		t.Helper()
		out, err := Import("", path, ws, false)
		if err != nil {
			t.Fatal(err)
		}
		data, err := os.ReadFile(out)
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, line := range strings.Split(strings.TrimSpace(string(data)), "\n") {
			var entry struct {
				Type    string `json:"type"`
				Message struct {
					Role    string `json:"role"`
					Content []struct {
						Text string `json:"text"`
					} `json:"content"`
				} `json:"message"`
			}
			if json.Unmarshal([]byte(line), &entry) != nil || entry.Type != "message" {
				continue
			}
			text := ""
			if len(entry.Message.Content) > 0 {
				text = entry.Message.Content[0].Text
			}
			got = append(got, entry.Message.Role+":"+text)
		}
		return got
	}

	repeated := write("repeated.jsonl", []string{
		responseUser("same"), responseAssistant("ok"),
		responseUser("same"), responseAssistant("ok"),
	})
	got := messages(repeated)
	want := []string{"user:same", "assistant:ok", "user:same", "assistant:ok"}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("repeated turns = %v, want %v", got, want)
	}

	mixed := write("mixed.jsonl", []string{
		event("user_message", "u1"),
		responseUser("u1"),
		responseAssistant("a1"),
		event("agent_message", "a1"),
		event("user_message", "u2"),
	})
	got = messages(mixed)
	want = []string{"user:u1", "assistant:a1", "user:u2"}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("mixed order = %v, want %v", got, want)
	}

	multi := write("multi.jsonl", []string{
		`{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"first"},{"type":"output_text","text":"second"}]}}`,
		`{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"first"},{"type":"output_text","text":"third"}]}}`,
	})
	got = messages(multi)
	want = []string{"assistant:first\nsecond", "assistant:first\nthird"}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("full message identity = %v, want %v", got, want)
	}
}

func TestImportAutoDetectClaudeWithCodexLiteralText(t *testing.T) {
	isolateAgentDir(t)
	ws := t.TempDir()
	claude := filepath.Join(t.TempDir(), "claude.jsonl")
	body := `{"type":"user","timestamp":"2026-01-01T00:00:00Z","message":{"role":"user","content":"explain \"response_item\" and \"event_msg\""}}` + "\n"
	if err := os.WriteFile(claude, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	out, err := Import("", claude, ws, false)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), "response_item") || !strings.Contains(string(data), `"role":"user"`) {
		t.Fatalf("claude import = %s", data)
	}
	fallback := filepath.Join(t.TempDir(), "fallback.jsonl")
	lines := []string{
		`{"type":"response_item","payload":{"type":"other"}}`,
		`{"type":"user","timestamp":"2026-01-01T00:00:00Z","message":{"role":"user","content":"claude after empty codex"}}`,
	}
	if err := os.WriteFile(fallback, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	out, err = Import("", fallback, ws, false)
	if err != nil {
		t.Fatal(err)
	}
	data, err = os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), "claude after empty codex") {
		t.Fatalf("fallback import = %s", data)
	}
}

func TestCopyAndRemoveForCrossDeviceMove(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "src.jsonl")
	dst := filepath.Join(dir, "dst.jsonl")
	if err := os.WriteFile(src, []byte("line\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := copyAndRemove(src, dst); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(dst)
	if err != nil || string(data) != "line\n" {
		t.Fatalf("copied = %q, err = %v", data, err)
	}
	if _, err := os.Stat(src); !os.IsNotExist(err) {
		t.Fatalf("source still exists: %v", err)
	}
	if err := os.WriteFile(src, []byte("keep\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := copyAndRemove(src, filepath.Join(dir, "missing", "dst.jsonl")); err == nil {
		t.Fatal("copy into missing directory succeeded")
	}
	if _, err := os.Stat(src); err != nil {
		t.Fatalf("source removed after failed copy: %v", err)
	}
}

func TestRedactPreservesLargeNumbers(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "session.jsonl")
	line := `{"type":"session","version":3,"id":"1","timestamp":"2026-01-01T00:00:00Z","cwd":"/tmp","meta":{"big":90071992547409931}}`
	if err := os.WriteFile(src, []byte(line+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	dest, err := Redact(src, "")
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(dest)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), "90071992547409931") {
		t.Fatalf("redacted session changed a large number: %s", data)
	}
}
