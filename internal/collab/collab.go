// Package collab records live agent events, serves a token-protected read-only
// viewer for a shared session, and replays recordings as readable entries.
package collab

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"pis/internal/agent"
)

// Recording describes one saved event log.
type Recording struct {
	ID        string     `json:"id"`
	SessionID string     `json:"sessionId"`
	Title     string     `json:"title,omitempty"`
	Workspace string     `json:"workspace,omitempty"`
	StartedAt time.Time  `json:"startedAt"`
	EndedAt   *time.Time `json:"endedAt,omitempty"`
	Events    int        `json:"events"`
	Error     string     `json:"error,omitempty"`
}

// RecordedEvent is one line in a recording file.
type RecordedEvent struct {
	At    time.Time   `json:"at"`
	Event agent.Event `json:"event"`
}

// ReplayEntry is a readable step derived from a recording.
type ReplayEntry struct {
	At    time.Time `json:"at"`
	Kind  string    `json:"kind"`
	Role  string    `json:"role,omitempty"`
	Text  string    `json:"text,omitempty"`
	Tool  string    `json:"tool,omitempty"`
	Error string    `json:"error,omitempty"`
}

// Share is an active read-only session stream.
type Share struct {
	SessionID string    `json:"sessionId"`
	Title     string    `json:"title,omitempty"`
	URL       string    `json:"url"`
	Network   bool      `json:"network"`
	StartedAt time.Time `json:"startedAt"`
}

const (
	maxRecordingBytes = 64 << 20
	maxReplayEntries  = 10000
	maxReplayLine     = 4 << 20
)

type activeRecording struct {
	meta     Recording
	file     *os.File
	written  int64
	writeErr error
	mu       sync.Mutex
}

type shareState struct {
	info         Share
	token        string
	srv          *http.Server
	ln           net.Listener
	mu           sync.Mutex
	subs         map[chan []byte]struct{}
	dropped      map[chan []byte]bool
	history      [][]byte
	historyBytes int
	closed       bool
	stopOnce     sync.Once
	port         int
}

const (
	maxHistoryLines = 500
	maxHistoryBytes = 1 << 20
)

// Service owns active recordings, saved recordings, and active shares.
type Service struct {
	dir               string
	maxRecordingBytes int64

	mu         sync.Mutex
	recordings map[string]*activeRecording // session id -> active
	meta       map[string]Recording        // recording id -> saved
	shares     map[string]*shareState      // session id -> share
	loaded     bool
}

func (s *Service) recordingLimit() int64 {
	if s.maxRecordingBytes > 0 {
		return s.maxRecordingBytes
	}
	return maxRecordingBytes
}

// New creates a collaboration service. dir stores recordings.
func New(dir string) *Service {
	return &Service{
		dir:        dir,
		recordings: map[string]*activeRecording{},
		meta:       map[string]Recording{},
		shares:     map[string]*shareState{},
	}
}

func (s *Service) recordingsDir() string {
	return filepath.Join(s.dir, "recordings")
}

func (s *Service) loadLocked() {
	if s.loaded {
		return
	}
	s.loaded = true
	entries, err := os.ReadDir(s.recordingsDir())
	if err != nil {
		return
	}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") || strings.HasSuffix(entry.Name(), ".meta.json") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(s.recordingsDir(), entry.Name()))
		if err != nil {
			continue
		}
		var rec Recording
		if json.Unmarshal(data, &rec) == nil && rec.ID != "" {
			s.meta[rec.ID] = rec
		}
	}
}

func newToken() string {
	var b [24]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b[:])
}

func (s *Service) metaPath(id string) string {
	return filepath.Join(s.recordingsDir(), id+".json")
}

func (s *Service) eventsPath(id string) string {
	return filepath.Join(s.recordingsDir(), id+".jsonl")
}

func (s *Service) writeMeta(rec Recording) error {
	if err := os.MkdirAll(s.recordingsDir(), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(rec, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	path := s.metaPath(rec.ID)
	tmp, err := os.CreateTemp(s.recordingsDir(), ".recording-*.json")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(name, path)
}

// StartRecording starts appending the session events to a new recording.
func (s *Service) StartRecording(sessionID, title, workspace string) (Recording, error) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return Recording{}, errors.New("empty session id")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.loadLocked()
	if s.recordings[sessionID] != nil {
		return Recording{}, errors.New("this session is already recording")
	}
	if err := os.MkdirAll(s.recordingsDir(), 0o700); err != nil {
		return Recording{}, err
	}
	id := newToken()[:16]
	for {
		_, exists := s.meta[id]
		if !exists {
			if _, err := os.Stat(s.eventsPath(id)); errors.Is(err, os.ErrNotExist) {
				break
			}
		}
		id = newToken()[:16]
	}
	file, err := os.OpenFile(s.eventsPath(id), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return Recording{}, err
	}
	rec := Recording{
		ID:        id,
		SessionID: sessionID,
		Title:     strings.TrimSpace(title),
		Workspace: strings.TrimSpace(workspace),
		StartedAt: time.Now().UTC(),
	}
	active := &activeRecording{meta: rec, file: file}
	s.meta[id] = rec
	s.recordings[sessionID] = active
	if err := s.writeMeta(rec); err != nil {
		file.Close()
		os.Remove(s.eventsPath(id))
		delete(s.meta, id)
		delete(s.recordings, sessionID)
		return Recording{}, err
	}
	return rec, nil
}

// StopRecording stops the session recording and returns its final metadata.
// It returns an error when recording stopped early due to a write failure or size limit.
func (s *Service) StopRecording(sessionID string) (Recording, error) {
	s.mu.Lock()
	active := s.recordings[sessionID]
	if active != nil {
		delete(s.recordings, sessionID)
	}
	s.mu.Unlock()
	if active == nil {
		return Recording{}, errors.New("this session is not recording")
	}
	active.mu.Lock()
	rec := active.meta
	if rec.EndedAt == nil {
		now := time.Now().UTC()
		rec.EndedAt = &now
	}
	writeErr := active.writeErr
	if active.file != nil {
		if err := active.file.Sync(); err != nil && writeErr == nil {
			writeErr = err
		}
		if err := active.file.Close(); err != nil && writeErr == nil {
			writeErr = err
		}
		active.file = nil
	}
	if writeErr != nil && rec.Error == "" {
		rec.Error = writeErr.Error()
	}
	active.meta = rec
	s.mu.Lock()
	s.meta[rec.ID] = rec
	s.mu.Unlock()
	metaErr := s.writeMeta(rec)
	active.mu.Unlock()
	if metaErr != nil {
		return rec, metaErr
	}
	if writeErr != nil {
		return rec, fmt.Errorf("recording stopped early: %w", writeErr)
	}
	return rec, nil
}

// Recordings returns saved recordings, newest first.
func (s *Service) Recordings() []Recording {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.loadLocked()
	out := make([]Recording, 0, len(s.meta))
	for _, rec := range s.meta {
		out = append(out, rec)
	}
	sort.SliceStable(out, func(i, j int) bool {
		return out[i].StartedAt.After(out[j].StartedAt)
	})
	return out
}

// Observe records or streams one live event.
func (s *Service) Observe(ev agent.Event) {
	if ev.SessionID == "" {
		return
	}
	s.mu.Lock()
	active := s.recordings[ev.SessionID]
	share := s.shares[ev.SessionID]
	s.mu.Unlock()
	if active == nil && share == nil {
		return
	}
	encoded, err := json.Marshal(ev)
	if err != nil {
		return
	}
	if active != nil {
		line, err := json.Marshal(RecordedEvent{At: time.Now().UTC(), Event: ev})
		if err == nil {
			active.mu.Lock()
			if active.file != nil && active.writeErr == nil {
				payload := append(line, '\n')
				if active.written+int64(len(payload)) > s.recordingLimit() {
					active.writeErr = errors.New("recording size limit reached")
				} else if n, err := active.file.Write(payload); err != nil {
					active.writeErr = err
				} else {
					active.written += int64(n)
					active.meta.Events++
				}
				if active.writeErr != nil {
					active.meta.Error = active.writeErr.Error()
					if metaErr := s.writeMeta(active.meta); metaErr != nil {
						log.Printf("pis: collab recording metadata: %v", metaErr)
					}
				}
				rec := active.meta
				s.mu.Lock()
				s.meta[rec.ID] = rec
				s.mu.Unlock()
			}
			active.mu.Unlock()
		}
	}
	if share != nil {
		share.publish(encoded, ev)
	}
}

func (sh *shareState) publish(encoded []byte, ev agent.Event) {
	sh.mu.Lock()
	if sh.closed {
		sh.mu.Unlock()
		return
	}
	line := append(append([]byte("data: "), encoded...), '\n', '\n')
	if len(line) <= maxHistoryBytes {
		sh.history = append(sh.history, line)
		sh.historyBytes += len(line)
		drop := 0
		for len(sh.history)-drop > maxHistoryLines || sh.historyBytes > maxHistoryBytes {
			sh.historyBytes -= len(sh.history[drop])
			drop++
		}
		if drop > 0 {
			copy(sh.history, sh.history[drop:])
			clear(sh.history[len(sh.history)-drop:])
			sh.history = sh.history[:len(sh.history)-drop]
		}
	}
	for ch := range sh.subs {
		if sh.dropped[ch] {
			select {
			case ch <- slowViewerNotice:
				sh.dropped[ch] = false
			default:
			}
			continue
		}
		select {
		case ch <- line:
		default:
			// A slow viewer drops a line instead of blocking pi events. Send
			// one notice when the viewer catches up.
			sh.dropped[ch] = true
		}
	}
	sh.mu.Unlock()
}

var slowViewerNotice = []byte("data: {\"kind\":\"error\",\"error\":\"Some live events were skipped because the viewer could not keep up.\"}\n\n")

var viewerPage = template.Must(template.New("viewer").Parse(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}} - PiS shared session</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; font: 14px/1.5 ui-sans-serif, system-ui, sans-serif; background: Canvas; color: CanvasText; }
header { padding: 12px 18px; border-bottom: 1px solid color-mix(in srgb, CanvasText 18%, transparent); display: flex; gap: 10px; align-items: baseline; }
header strong { font-size: 15px; }
header span { opacity: .65; font-size: 12px; }
main { max-width: 920px; margin: 0 auto; padding: 16px 18px 48px; display: flex; flex-direction: column; gap: 10px; }
.entry { border: 1px solid color-mix(in srgb, CanvasText 14%, transparent); border-radius: 10px; padding: 10px 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.entry .who { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; opacity: .6; margin-bottom: 4px; }
.entry.user { background: color-mix(in srgb, Highlight 8%, Canvas); }
.entry.tool { font-family: ui-monospace, monospace; font-size: 12px; opacity: .8; }
.entry.notice { opacity: .7; font-size: 12px; }
.live { color: #2a9d5c; }
</style>
</head>
<body>
<header><strong>{{.Title}}</strong><span class="live">read-only live session</span></header>
<main id="log"></main>
<script>
const log = document.getElementById("log");
const stream = new EventSource(location.pathname + "/events" + location.search);
function add(kind, who, text) {
  const el = document.createElement("div");
  el.className = "entry " + kind;
  const head = document.createElement("div");
  head.className = "who";
  head.textContent = who;
  const body = document.createElement("div");
  body.textContent = text;
  el.append(head, body);
  log.append(el);
  window.scrollTo(0, document.body.scrollHeight);
}
function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter(b => b && b.type === "text" && typeof b.text === "string").map(b => b.text).join("\n");
}
stream.onmessage = (message) => {
  let ev;
  try { ev = JSON.parse(message.data); } catch { return; }
  if (ev.kind === "status") {
    if (ev.status === "exited") add("notice", "session", "Session exited" + (ev.error ? ": " + ev.error : ""));
    return;
  }
  if (ev.kind === "error") { add("notice", "error", ev.error || "Error"); return; }
  if (ev.kind !== "event" || !ev.raw) return;
  const raw = ev.raw;
  if (raw.type === "message_end" && raw.message) {
    const msg = raw.message;
    const role = msg.role;
    if (role === "toolResult") { add("tool", "tool " + (msg.toolName || ""), contentText(msg.content)); return; }
    if (role === "user" || role === "assistant") {
      const text = contentText(msg.content);
      if (text) add(role, role, text);
    }
    return;
  }
  if (raw.type === "tool_execution_start") {
    add("tool", "tool " + (raw.toolName || ""), JSON.stringify(raw.args || {}));
    return;
  }
  if (raw.type === "agent_start") add("notice", "session", "Agent started");
  if (raw.type === "agent_settled") add("notice", "session", raw.aborted ? "Run stopped" : "Run settled");
};
stream.onerror = () => {};
</script>
</body>
</html>
`))

func (sh *shareState) handler() http.Handler {
	mux := http.NewServeMux()
	prefix := "/s/" + sh.token
	mux.HandleFunc(prefix, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != prefix {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		title := sh.info.Title
		if title == "" {
			title = "PiS session"
		}
		_ = viewerPage.Execute(w, map[string]string{"Title": title})
	})
	mux.HandleFunc(prefix+"/events", func(w http.ResponseWriter, r *http.Request) {
		flusher, ok := w.(http.Flusher)
		if !ok {
			http.Error(w, "streaming is not supported", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Connection", "keep-alive")
		ch := make(chan []byte, 64)
		sh.mu.Lock()
		if sh.closed {
			sh.mu.Unlock()
			return
		}
		history := append([][]byte(nil), sh.history...)
		sh.subs[ch] = struct{}{}
		sh.mu.Unlock()
		defer func() {
			sh.mu.Lock()
			delete(sh.subs, ch)
			delete(sh.dropped, ch)
			sh.mu.Unlock()
		}()
		for _, line := range history {
			if _, err := w.Write(line); err != nil {
				return
			}
		}
		flusher.Flush()
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-r.Context().Done():
				return
			case line := <-ch:
				if len(line) == 0 {
					return
				}
				if _, err := w.Write(line); err != nil {
					return
				}
				flusher.Flush()
			case <-ticker.C:
				if _, err := w.Write([]byte(": keepalive\n\n")); err != nil {
					return
				}
				flusher.Flush()
			}
		}
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, prefix) {
			http.NotFound(w, r)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func networkURL(ln net.Listener, path string) string {
	host, _, err := net.SplitHostPort(ln.Addr().String())
	if err != nil {
		return ""
	}
	if host == "" || host == "0.0.0.0" || host == "::" {
		host = firstLANIP()
	}
	if host == "" {
		return ""
	}
	return "http://" + net.JoinHostPort(host, fmt.Sprint(ln.Addr().(*net.TCPAddr).Port)) + path
}

func firstLANIP() string {
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return ""
	}
	for _, addr := range addrs {
		ipNet, ok := addr.(*net.IPNet)
		if !ok || ipNet.IP.IsLoopback() || ipNet.IP.To4() == nil {
			continue
		}
		if ipNet.IP.IsLinkLocalUnicast() {
			continue
		}
		return ipNet.IP.String()
	}
	return ""
}

// StartShare starts a token-protected read-only HTTP viewer for a session.
// Loopback shares listen on 127.0.0.1. Network shares listen on all
// interfaces and return a LAN URL.
func (s *Service) StartShare(sessionID, title, workspace string, network bool) (Share, error) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return Share{}, errors.New("empty session id")
	}
	if title == "" && workspace != "" {
		title = filepath.Base(workspace)
	}
	s.mu.Lock()
	if existing := s.shares[sessionID]; existing != nil {
		info := existing.info
		s.mu.Unlock()
		return info, nil
	}
	s.mu.Unlock()
	token := newToken()
	sh := &shareState{
		token:   token,
		subs:    map[chan []byte]struct{}{},
		dropped: map[chan []byte]bool{},
		info: Share{
			SessionID: sessionID,
			Title:     title,
			Network:   network,
			StartedAt: time.Now().UTC(),
		},
	}
	sh.srv = &http.Server{Handler: sh.handler(), ReadHeaderTimeout: 5 * time.Second}
	bind := "127.0.0.1:0"
	if network {
		bind = "0.0.0.0:0"
	}
	ln, err := net.Listen("tcp", bind)
	if err != nil {
		return Share{}, err
	}
	sh.ln = ln
	if tcp, ok := ln.Addr().(*net.TCPAddr); ok {
		sh.port = tcp.Port
	}
	path := "/s/" + token
	url := "http://127.0.0.1:" + fmt.Sprint(sh.port) + path
	if network {
		if lan := networkURL(ln, path); lan != "" {
			url = lan
		}
	}
	sh.info.URL = url
	sh.info.Title = title
	s.mu.Lock()
	if existing := s.shares[sessionID]; existing != nil {
		s.mu.Unlock()
		ln.Close()
		return existing.info, nil
	}
	s.shares[sessionID] = sh
	s.mu.Unlock()
	go func() {
		_ = sh.srv.Serve(ln)
	}()
	return sh.info, nil
}

// StopShare stops sharing one session.
func (s *Service) StopShare(sessionID string) error {
	s.mu.Lock()
	sh := s.shares[sessionID]
	delete(s.shares, sessionID)
	s.mu.Unlock()
	if sh == nil {
		return errors.New("this session is not sharing")
	}
	sh.close()
	return nil
}

func (sh *shareState) close() {
	sh.stopOnce.Do(func() {
		sh.mu.Lock()
		sh.closed = true
		for ch := range sh.subs {
			close(ch)
			delete(sh.subs, ch)
			delete(sh.dropped, ch)
		}
		sh.mu.Unlock()
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := sh.srv.Shutdown(ctx); err != nil {
			_ = sh.srv.Close()
		}
		_ = sh.ln.Close()
	})
}

// Shares returns active shares sorted by session id.
func (s *Service) Shares() []Share {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Share, 0, len(s.shares))
	for _, sh := range s.shares {
		out = append(out, sh.info)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].SessionID < out[j].SessionID })
	return out
}

// Replay reads one recording and returns readable entries for the page.
func (s *Service) Replay(id string) ([]ReplayEntry, error) {
	id = strings.TrimSpace(id)
	if id == "" || strings.ContainsAny(id, "/\\") || strings.Contains(id, "..") {
		return nil, errors.New("invalid recording id")
	}
	f, err := os.Open(s.eventsPath(id))
	if err != nil {
		return nil, err
	}
	defer f.Close()
	entries := []ReplayEntry{}
	reader := bufio.NewReaderSize(f, 64*1024)
	for len(entries) < maxReplayEntries {
		var buf []byte
		oversized := false
		var readErr error
		for {
			chunk, isPrefix, err := reader.ReadLine()
			if !oversized {
				if len(buf)+len(chunk) > maxReplayLine {
					oversized = true
					buf = nil
				} else {
					buf = append(buf, chunk...)
				}
			}
			if err != nil {
				readErr = err
				break
			}
			if !isPrefix {
				break
			}
		}
		if !oversized && len(buf) > 0 {
			var recorded RecordedEvent
			if json.Unmarshal(buf, &recorded) == nil {
				if entry, ok := replayEntry(recorded); ok {
					entries = append(entries, entry)
				}
			}
		}
		if readErr != nil {
			break
		}
	}
	return entries, nil
}

func replayEntry(recorded RecordedEvent) (ReplayEntry, bool) {
	ev := recorded.Event
	at := recorded.At
	if at.IsZero() {
		at = time.Now().UTC()
	}
	if ev.Kind == "status" && ev.Status == "exited" {
		return ReplayEntry{At: at, Kind: "status", Text: "Session exited", Error: ev.Error}, true
	}
	if ev.Kind == "error" {
		return ReplayEntry{At: at, Kind: "error", Text: ev.Error}, true
	}
	if ev.Kind != "event" || len(ev.Raw) == 0 {
		return ReplayEntry{}, false
	}
	var head struct {
		Type    string          `json:"type"`
		Tool    string          `json:"toolName"`
		Args    json.RawMessage `json:"args"`
		Aborted bool            `json:"aborted"`
		Message struct {
			Role     string          `json:"role"`
			Content  json.RawMessage `json:"content"`
			ToolName string          `json:"toolName"`
		} `json:"message"`
	}
	if json.Unmarshal(ev.Raw, &head) != nil {
		return ReplayEntry{}, false
	}
	switch head.Type {
	case "message_end":
		role := head.Message.Role
		if role != "user" && role != "assistant" && role != "toolResult" {
			return ReplayEntry{}, false
		}
		text := replayContentText(head.Message.Content)
		if text == "" && role != "toolResult" {
			return ReplayEntry{}, false
		}
		tool := head.Tool
		if tool == "" {
			tool = head.Message.ToolName
		}
		return ReplayEntry{At: at, Kind: "message", Role: role, Text: text, Tool: tool}, true
	case "tool_execution_start":
		args := strings.TrimSpace(string(head.Args))
		return ReplayEntry{At: at, Kind: "tool", Tool: head.Tool, Text: args}, true
	case "agent_settled":
		text := "Run settled"
		if head.Aborted {
			text = "Run stopped"
		}
		return ReplayEntry{At: at, Kind: "status", Text: text}, true
	default:
		return ReplayEntry{}, false
	}
}

func replayContentText(raw json.RawMessage) string {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &blocks) != nil {
		return ""
	}
	parts := []string{}
	for _, b := range blocks {
		if b.Type == "text" && b.Text != "" {
			parts = append(parts, b.Text)
		}
	}
	return strings.Join(parts, "\n")
}

// Shutdown stops every share and closes active recordings.
func (s *Service) Shutdown() {
	s.mu.Lock()
	shares := make([]*shareState, 0, len(s.shares))
	for _, sh := range s.shares {
		shares = append(shares, sh)
	}
	s.shares = map[string]*shareState{}
	sessions := make([]string, 0, len(s.recordings))
	for id := range s.recordings {
		sessions = append(sessions, id)
	}
	s.mu.Unlock()
	for _, sh := range shares {
		sh.close()
	}
	for _, id := range sessions {
		_, _ = s.StopRecording(id)
	}
}
