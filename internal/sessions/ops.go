package sessions

import (
	"archive/tar"
	"bufio"
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

const sessionTimestampLayout = "2006-01-02T15-04-05-000Z"

func randomID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("%08x", time.Now().UnixNano()&0xffffffff)
	}
	return hex.EncodeToString(buf[:4])
}

func newUUID() string {
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("%08x-%04x-4%03x-8%03x-%012x", time.Now().UnixNano()&0xffffffff, buf[0:2], buf[2:4], buf[4:6], buf[6:16])
	}
	buf[6] = (buf[6] & 0x0f) | 0x40
	buf[8] = (buf[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", buf[0:4], buf[4:6], buf[6:8], buf[8:10], buf[10:16])
}

func sessionFileName(id string) string {
	stamp := time.Now().UTC().Format(sessionTimestampLayout)
	return fmt.Sprintf("%s_%s.jsonl", stamp, id)
}

func targetSessionDir(cwd string, allowProject bool) (string, error) {
	if strings.TrimSpace(cwd) == "" {
		return "", errors.New("empty workspace")
	}
	abs, err := filepath.Abs(cwd)
	if err != nil {
		return "", err
	}
	if info, err := os.Stat(abs); err != nil || !info.IsDir() {
		return "", errors.New("workspace is not a directory")
	}
	dirs := SessionDirs(abs, allowProject)
	if len(dirs) == 0 {
		return "", errors.New("pi session directory is not available")
	}
	return dirs[0], nil
}

// writeSessionFile writes a complete file in the destination folder and
// renames it into place. A failed write never leaves a partial session file.
func writeSessionFile(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".pis-session-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	cleanup := func() {
		_ = tmp.Close()
		_ = os.Remove(name)
	}
	if err := tmp.Chmod(0o600); err != nil {
		cleanup()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(name)
		return err
	}
	if err := os.Rename(name, path); err != nil {
		_ = os.Remove(name)
		return err
	}
	return nil
}

const maxSessionBytes = 128 << 20

// Pack writes one session file into a tar.gz archive at dest.
func Pack(path, dest string) error {
	if !strings.HasSuffix(strings.ToLower(path), ".jsonl") {
		return errors.New("not a session file")
	}
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return errors.New("not a regular session file")
	}
	if info.Size() > maxSessionBytes {
		return errors.New("session file is too large (limit 128 MB)")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if len(data) > maxSessionBytes {
		return errors.New("session file is too large (limit 128 MB)")
	}
	if strings.TrimSpace(dest) == "" {
		return errors.New("empty destination")
	}
	if !strings.HasSuffix(strings.ToLower(dest), ".tar.gz") && !strings.HasSuffix(strings.ToLower(dest), ".tgz") {
		dest += ".tar.gz"
	}
	dir := filepath.Dir(dest)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	out, err := os.CreateTemp(dir, ".pis-pack-*")
	if err != nil {
		return err
	}
	temp := out.Name()
	cleanup := func() {
		_ = out.Close()
		_ = os.Remove(temp)
	}
	if err := out.Chmod(0o600); err != nil {
		cleanup()
		return err
	}
	gz := gzip.NewWriter(out)
	tw := tar.NewWriter(gz)
	header := &tar.Header{
		Name:    "session.jsonl",
		Mode:    0o600,
		Size:    int64(len(data)),
		ModTime: time.Now(),
	}
	if err := tw.WriteHeader(header); err != nil {
		cleanup()
		return err
	}
	if _, err := tw.Write(data); err != nil {
		cleanup()
		return err
	}
	if err := tw.Close(); err != nil {
		cleanup()
		return err
	}
	if err := gz.Close(); err != nil {
		cleanup()
		return err
	}
	if err := out.Sync(); err != nil {
		cleanup()
		return err
	}
	if err := out.Close(); err != nil {
		_ = os.Remove(temp)
		return err
	}
	if err := os.Rename(temp, dest); err != nil {
		_ = os.Remove(temp)
		return err
	}
	return nil
}

// Unpack installs a packed session into the session directory for cwd and
// rewrites the header cwd so the session lists under that workspace.
func Unpack(archive, cwd string, allowProject bool) (string, error) {
	f, err := os.Open(archive)
	if err != nil {
		return "", err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return "", errors.New("not a tar.gz session archive")
	}
	defer gz.Close()
	tr := tar.NewReader(io.LimitReader(gz, (maxSessionBytes*2)+1))
	var data []byte
	for {
		header, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return "", err
		}
		if header.Name == "session.jsonl" {
			if header.Size > maxSessionBytes {
				return "", errors.New("session file is too large (limit 128 MB)")
			}
			data, err = io.ReadAll(io.LimitReader(tr, maxSessionBytes+1))
			if err != nil {
				return "", err
			}
			if len(data) > maxSessionBytes {
				return "", errors.New("session file is too large (limit 128 MB)")
			}
			break
		}
	}
	if len(data) == 0 {
		return "", errors.New("archive has no session.jsonl")
	}
	return installSession(data, cwd, allowProject)
}

// CloneToWorkspace writes a copy of a session with a new id and cwd, so the
// same history can continue in another worktree. The source file stays
// unchanged.
func CloneToWorkspace(path, workspace string, allowProject bool) (string, error) {
	if !strings.HasSuffix(strings.ToLower(path), ".jsonl") {
		return "", errors.New("not a session file")
	}
	data, err := readRegularSessionFile(path)
	if err != nil {
		return "", err
	}
	return installSession(data, workspace, allowProject)
}

func installSession(data []byte, cwd string, allowProject bool) (string, error) {
	dir, err := targetSessionDir(cwd, allowProject)
	if err != nil {
		return "", err
	}
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	if len(lines) == 0 {
		return "", errors.New("session file is empty")
	}
	var header map[string]any
	if err := json.Unmarshal([]byte(lines[0]), &header); err != nil || header["type"] != "session" {
		return "", errors.New("session header is missing")
	}
	abs, err := filepath.Abs(cwd)
	if err != nil {
		return "", err
	}
	header["cwd"] = abs
	header["id"] = newUUID()
	rewritten, err := json.Marshal(header)
	if err != nil {
		return "", err
	}
	lines[0] = string(rewritten)
	id, _ := header["id"].(string)
	name := sessionFileName(id)
	path := filepath.Join(dir, name)
	content := strings.Join(lines, "\n") + "\n"
	if err := writeSessionFile(path, []byte(content)); err != nil {
		return "", err
	}
	return path, nil
}

type redactRule struct {
	re   *regexp.Regexp
	repl string
}

var redactRules = []redactRule{
	{regexp.MustCompile(`sk-[A-Za-z0-9_-]{16,}`), "[REDACTED]"},
	{regexp.MustCompile(`gh[pousr]_[A-Za-z0-9]{20,}`), "[REDACTED]"},
	{regexp.MustCompile(`AKIA[0-9A-Z]{16}`), "[REDACTED]"},
	{regexp.MustCompile(`(?i)((?:authorization|proxy-authorization)\\?["']?\s*[:=]\s*(?:\\?["'])?(?:basic|bearer|token|digest)\s+)[^\s"',;}\\]+`), "${1}[REDACTED]"},
	{regexp.MustCompile(`(?i)(bearer\s+)[A-Za-z0-9._~+/=-]{4,}`), "${1}[REDACTED]"},
	{regexp.MustCompile(`(?i)((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|token|secret|password|passwd|authorization|auth)["']?\s*[:=]\s*["']?)[^"'\s,}]{8,}`), "${1}[REDACTED]"},
	{regexp.MustCompile(`[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}`), "[REDACTED]"},
}

// isSecretKey reports whether a JSON key holds a credential-like value.
func isSecretKey(key string) bool {
	normalized := strings.NewReplacer("_", "", "-", "", " ", "").Replace(strings.ToLower(key))
	switch normalized {
	case "auth", "authorization", "apikey", "token", "secret", "password", "passwd",
		"cookie", "cookies", "credential", "credentials", "privatekey":
		return true
	}
	for _, suffix := range []string{"apikey", "token", "secret", "password", "passwd", "privatekey", "credential"} {
		if strings.HasSuffix(normalized, suffix) {
			return true
		}
	}
	return false
}

func redactString(text string) string {
	out := text
	for _, rule := range redactRules {
		out = rule.re.ReplaceAllString(out, rule.repl)
	}
	return out
}

func redactValue(value any) any {
	switch v := value.(type) {
	case string:
		return redactString(v)
	case []any:
		for i := range v {
			v[i] = redactValue(v[i])
		}
		return v
	case map[string]any:
		for key, item := range v {
			if isSecretKey(key) {
				v[key] = "[REDACTED]"
				continue
			}
			v[key] = redactValue(item)
		}
		return v
	default:
		return value
	}
}

// readRegularSessionFile reads a regular, non-symlink session file within the size limit.
func readRegularSessionFile(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("not a regular session file")
	}
	if info.Size() > maxSessionBytes {
		return nil, errors.New("session file is too large")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxSessionBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxSessionBytes {
		return nil, errors.New("session file is too large")
	}
	return data, nil
}

// Redact writes a copy of a session with secrets and email addresses masked.
func Redact(path, dest string) (string, error) {
	if !strings.HasSuffix(strings.ToLower(path), ".jsonl") {
		return "", errors.New("not a session file")
	}
	data, err := readRegularSessionFile(path)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(dest) == "" {
		dest = strings.TrimSuffix(path, ".jsonl") + ".redacted.jsonl"
	}
	if samePath(path, dest) {
		return "", errors.New("destination must be a different file from the session")
	}
	var out strings.Builder
	scanner := bufio.NewScanner(bytes.NewReader(data))
	scanner.Buffer(make([]byte, 64<<10), maxSessionBytes)
	for scanner.Scan() {
		line := scanner.Text()
		if strings.TrimSpace(line) == "" {
			continue
		}
		var value any
		decoder := json.NewDecoder(strings.NewReader(line))
		decoder.UseNumber()
		err := decoder.Decode(&value)
		if err == nil {
			var extra any
			if decoder.Decode(&extra) != io.EOF {
				err = errors.New("extra JSON value")
			}
		}
		if err != nil {
			out.WriteString(redactString(line))
			out.WriteByte('\n')
			continue
		}
		encoded, err := json.Marshal(redactValue(value))
		if err != nil {
			return "", err
		}
		out.Write(encoded)
		out.WriteByte('\n')
	}
	if err := scanner.Err(); err != nil {
		return "", err
	}
	if err := writeSessionFile(dest, []byte(out.String())); err != nil {
		return "", err
	}
	return dest, nil
}

// isPiSessionHeader reports whether the first non-empty line is a pi session header.
func isPiSessionHeader(text string) bool {
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		var header struct {
			Type string `json:"type"`
		}
		return json.Unmarshal([]byte(line), &header) == nil && header.Type == "session"
	}
	return false
}

// Import converts a session from pi, Claude Code, or Codex into a pi session.
func Import(agent, source, cwd string, allowProject bool) (string, error) {
	data, err := readRegularSessionFile(source)
	if err != nil {
		return "", err
	}
	agent = strings.ToLower(strings.TrimSpace(agent))
	autoDetect := agent == ""
	text := string(data)
	if autoDetect {
		trimmed := strings.TrimSpace(text)
		switch {
		case isPiSessionHeader(trimmed):
			agent = "pi"
		case hasCodexRecords(text):
			agent = "codex"
		default:
			agent = "claude"
		}
	}
	if agent == "pi" {
		return installSession(data, cwd, allowProject)
	}
	var messages []map[string]any
	switch agent {
	case "claude":
		messages, err = convertClaude(text)
	case "codex":
		messages, err = convertCodex(text)
		if autoDetect && (err != nil || len(messages) == 0) {
			messages, err = convertClaude(text)
		}
	default:
		err = fmt.Errorf("unsupported import source %q", agent)
	}
	if err != nil {
		return "", err
	}
	if len(messages) == 0 {
		return "", errors.New("no importable messages found")
	}
	dir, err := targetSessionDir(cwd, allowProject)
	if err != nil {
		return "", err
	}
	abs, err := filepath.Abs(cwd)
	if err != nil {
		return "", err
	}
	id := newUUID()
	now := time.Now().UTC().Format(time.RFC3339)
	header, _ := json.Marshal(map[string]any{
		"type": "session", "version": 3, "id": id, "timestamp": now, "cwd": abs,
	})
	var b strings.Builder
	b.Write(header)
	b.WriteByte('\n')
	parent := ""
	for _, msg := range messages {
		entryID := randomID()
		entry := map[string]any{
			"type":      "message",
			"id":        entryID,
			"parentId":  nil,
			"timestamp": now,
			"message":   msg,
		}
		if parent != "" {
			entry["parentId"] = parent
		}
		parent = entryID
		line, err := json.Marshal(entry)
		if err != nil {
			return "", err
		}
		b.Write(line)
		b.WriteByte('\n')
	}
	out := filepath.Join(dir, sessionFileName(id))
	if err := writeSessionFile(out, []byte(b.String())); err != nil {
		return "", err
	}
	return out, nil
}

func textFromBlocks(content any) ([]map[string]any, []map[string]any) {
	var blocks []map[string]any
	var results []map[string]any
	switch v := content.(type) {
	case string:
		if strings.TrimSpace(v) != "" {
			blocks = append(blocks, map[string]any{"type": "text", "text": v})
		}
	case []any:
		for _, item := range v {
			obj, ok := item.(map[string]any)
			if !ok {
				continue
			}
			switch obj["type"] {
			case "text":
				if s, _ := obj["text"].(string); s != "" {
					blocks = append(blocks, map[string]any{"type": "text", "text": s})
				}
			case "thinking":
				s, _ := obj["thinking"].(string)
				if s == "" {
					s, _ = obj["text"].(string)
				}
				if s != "" {
					blocks = append(blocks, map[string]any{"type": "thinking", "thinking": s})
				}
			case "tool_use":
				blocks = append(blocks, map[string]any{
					"type": "toolCall", "id": obj["id"], "name": obj["name"], "arguments": obj["input"],
				})
			case "tool_result":
				text := ""
				switch c := obj["content"].(type) {
				case string:
					text = c
				case []any:
					for _, part := range c {
						if p, ok := part.(map[string]any); ok {
							if s, _ := p["text"].(string); s != "" {
								text += s
							}
						}
					}
				}
				results = append(results, map[string]any{
					"toolCallId": obj["tool_use_id"],
					"text":       text,
					"isError":    obj["is_error"] == true,
				})
			}
		}
	}
	return blocks, results
}

// hasCodexRecords reports whether any top-level JSON record has a Codex
// record type. Raw text inside a message cannot trigger this check.
func hasCodexRecords(text string) bool {
	scanner := bufio.NewScanner(strings.NewReader(text))
	scanner.Buffer(make([]byte, 64<<10), maxSessionBytes)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var row struct {
			Type string `json:"type"`
		}
		if json.Unmarshal([]byte(line), &row) == nil && (row.Type == "response_item" || row.Type == "event_msg") {
			return true
		}
	}
	return false
}

func convertClaude(text string) ([]map[string]any, error) {
	type rawLine struct {
		Type      string          `json:"type"`
		Timestamp string          `json:"timestamp"`
		Message   json.RawMessage `json:"message"`
	}
	var out []map[string]any
	toolNames := map[string]string{}
	scanner := bufio.NewScanner(strings.NewReader(text))
	scanner.Buffer(make([]byte, 64<<10), maxSessionBytes)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var raw rawLine
		if err := json.Unmarshal([]byte(line), &raw); err != nil {
			continue
		}
		if raw.Type != "user" && raw.Type != "assistant" {
			continue
		}
		var msg struct {
			Role    string `json:"role"`
			Content any    `json:"content"`
			Model   string `json:"model"`
		}
		if err := json.Unmarshal(raw.Message, &msg); err != nil {
			continue
		}
		blocks, results := textFromBlocks(msg.Content)
		ts := time.Now().UnixMilli()
		if parsed, err := time.Parse(time.RFC3339Nano, raw.Timestamp); err == nil {
			ts = parsed.UnixMilli()
		}
		for _, block := range blocks {
			if block["type"] == "toolCall" {
				if id, _ := block["id"].(string); id != "" {
					if name, _ := block["name"].(string); name != "" {
						toolNames[id] = name
					}
				}
			}
		}
		if len(blocks) > 0 {
			role := msg.Role
			if role == "" {
				role = raw.Type
			}
			message := map[string]any{"role": role, "content": blocks, "timestamp": ts}
			if role == "assistant" {
				model := msg.Model
				if model == "" {
					model = "imported"
				}
				message["api"] = "imported"
				message["provider"] = "imported"
				message["model"] = model
				message["usage"] = map[string]any{"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0, "cost": map[string]any{"total": 0}}
				message["stopReason"] = "stop"
			}
			out = append(out, message)
		}
		for _, result := range results {
			toolID, _ := result["toolCallId"].(string)
			name := toolNames[toolID]
			if name == "" {
				name = "tool"
			}
			out = append(out, map[string]any{
				"role":       "toolResult",
				"toolCallId": toolID,
				"toolName":   name,
				"content":    []map[string]any{{"type": "text", "text": result["text"]}},
				"isError":    result["isError"],
				"timestamp":  ts,
			})
		}
	}
	return out, scanner.Err()
}

func convertCodex(text string) ([]map[string]any, error) {
	scanner := bufio.NewScanner(strings.NewReader(text))
	scanner.Buffer(make([]byte, 64<<10), maxSessionBytes)
	var out []map[string]any
	// event_msg and response_item can repeat the same turn. Track each channel
	// occurrence so duplicates are dropped without collapsing repeated turns.
	seen := map[string]map[byte]int{}
	emitted := map[string]map[int]bool{}
	appendMessage := func(channel byte, role, text string) {
		identity := role + "\x00" + text
		if seen[identity] == nil {
			seen[identity] = map[byte]int{}
			emitted[identity] = map[int]bool{}
		}
		seen[identity][channel]++
		occurrence := seen[identity][channel]
		if emitted[identity][occurrence] {
			return
		}
		emitted[identity][occurrence] = true
		message := map[string]any{
			"role":      role,
			"content":   []map[string]any{{"type": "text", "text": text}},
			"timestamp": time.Now().UnixMilli(),
		}
		if role == "assistant" {
			message["api"] = "imported"
			message["provider"] = "imported"
			message["model"] = "imported"
			message["usage"] = map[string]any{"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0, "cost": map[string]any{"total": 0}}
			message["stopReason"] = "stop"
		}
		out = append(out, message)
	}
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var row struct {
			Type    string          `json:"type"`
			Payload json.RawMessage `json:"payload"`
		}
		if err := json.Unmarshal([]byte(line), &row); err != nil {
			continue
		}
		var payload map[string]any
		if err := json.Unmarshal(row.Payload, &payload); err != nil {
			continue
		}
		switch row.Type {
		case "event_msg":
			kind, _ := payload["type"].(string)
			text, _ := payload["message"].(string)
			if strings.TrimSpace(text) == "" {
				continue
			}
			role := ""
			if kind == "user_message" {
				role = "user"
			} else if kind == "agent_message" {
				role = "assistant"
			}
			if role != "" {
				appendMessage('e', role, text)
			}
		case "response_item":
			if payload["type"] != "message" {
				continue
			}
			role, _ := payload["role"].(string)
			if role != "user" && role != "assistant" {
				continue
			}
			texts := []string{}
			if content, ok := payload["content"].([]any); ok {
				for _, part := range content {
					if obj, ok := part.(map[string]any); ok {
						if s, _ := obj["text"].(string); s != "" {
							texts = append(texts, s)
						}
					}
				}
			}
			if len(texts) == 0 {
				continue
			}
			appendMessage('r', role, strings.Join(texts, "\n"))
		}
	}
	if len(out) == 0 {
		return nil, errors.New("no Codex messages found")
	}
	return out, scanner.Err()
}

// moveSessionFile renames src to dst, falling back to copy, sync, and remove
// when the archive is on a different filesystem.
func moveSessionFile(src, dst string) error {
	err := os.Rename(src, dst)
	if err == nil || !isCrossDevice(err) {
		return err
	}
	return copyAndRemove(src, dst)
}

func copyAndRemove(src, dst string) error {
	info, err := os.Stat(src)
	if err != nil {
		return err
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp, err := os.CreateTemp(filepath.Dir(dst), ".pis-archive-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(info.Mode().Perm()); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := io.Copy(tmp, in); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(name, dst); err != nil {
		return err
	}
	return os.Remove(src)
}

// Collect moves old session files into the archive folder. It keeps the newest
// retain files and skips files that isOpen reports as live.
func Collect(cwd string, olderThan time.Time, retain int, allowProject bool, isOpen func(string) bool) ([]string, error) {
	if retain < 0 {
		retain = 0
	}
	abs, err := filepath.Abs(cwd)
	if err != nil {
		return nil, err
	}
	type fileItem struct {
		path string
		mod  time.Time
	}
	var files []fileItem
	seen := map[string]bool{}
	sessionDirs := SessionDirs(abs, allowProject)
	baseDir := ""
	if len(sessionDirs) > 0 {
		baseDir = filepath.Clean(sessionDirs[len(sessionDirs)-1])
	}
	for _, dir := range sessionDirs {
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			if entry.IsDir() || !strings.HasSuffix(strings.ToLower(entry.Name()), ".jsonl") {
				continue
			}
			path := filepath.Join(dir, entry.Name())
			if seen[path] {
				continue
			}
			if filepath.Clean(dir) == baseDir && !samePath(readCwd(path), abs) {
				continue
			}
			seen[path] = true
			info, err := entry.Info()
			if err != nil {
				continue
			}
			files = append(files, fileItem{path: path, mod: info.ModTime()})
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].mod.After(files[j].mod) })
	archiveDir := filepath.Join(AgentDir(), "archive", "sessions", EncodeWorkspace(abs))
	var moved []string
	for i, file := range files {
		if i < retain || !file.mod.Before(olderThan) {
			continue
		}
		if isOpen != nil && isOpen(file.path) {
			continue
		}
		if err := os.MkdirAll(archiveDir, 0o700); err != nil {
			return moved, err
		}
		dest := filepath.Join(archiveDir, filepath.Base(file.path))
		if _, err := os.Stat(dest); err == nil {
			continue
		}
		if err := moveSessionFile(file.path, dest); err != nil {
			return moved, err
		}
		moved = append(moved, dest)
	}
	return moved, nil
}
