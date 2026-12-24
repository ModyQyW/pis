// Package sessions reads pi's session JSONL files for display. It writes new
// session files only for explicit user actions in ops.go and never edits an
// existing session in place. pi remains authoritative for model context; this
// package also provides a fast first paint and a session index.
package sessions

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"pis/internal/jsonx"
)

// maxIndexBytes bounds how much of a large session is scanned for its title.
const maxIndexBytes = 4 << 20

// maxTranscriptBytes bounds a single display read.
const maxTranscriptBytes = 128 << 20

// maxSearchBytes bounds how much of one session a palette search reads.
// Search is interactive, so it stops early instead of reading whole files.
const maxSearchBytes = 2 << 20

// maxSearchTotalBytes bounds one palette search across all sessions so a
// keystroke cannot read hundreds of megabytes.
const maxSearchTotalBytes = 32 << 20

// Summary is one row in the session list.
type Summary struct {
	Path      string    `json:"path"`
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	Cwd       string    `json:"cwd"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// Entry is one displayable entry on the active branch.
type Entry struct {
	ID               string        `json:"id"`
	ParentID         string        `json:"parentId,omitempty"`
	Type             string        `json:"type"`
	Timestamp        string        `json:"timestamp,omitempty"`
	Role             string        `json:"role,omitempty"`
	Message          jsonx.RawJSON `json:"message,omitempty"`
	CustomType       string        `json:"customType,omitempty"`
	Data             jsonx.RawJSON `json:"data,omitempty"`
	Summary          string        `json:"summary,omitempty"`
	TokensBefore     int           `json:"tokensBefore,omitempty"`
	Usage            jsonx.RawJSON `json:"usage,omitempty"`
	FirstKeptEntryID string        `json:"firstKeptEntryId,omitempty"`
	FromID           string        `json:"fromId,omitempty"`
}

// Transcript is the active branch of a session, oldest first.
type Transcript struct {
	Path      string            `json:"path"`
	ID        string            `json:"id"`
	Cwd       string            `json:"cwd"`
	Name      string            `json:"name"`
	LeafID    string            `json:"leafId"`
	Entries   []Entry           `json:"entries"`
	Truncated bool              `json:"truncated"`
	Context   *ContextBreakdown `json:"context,omitempty"`
}

// ContextBreakdown estimates the system-side context in tokens. Pi does not
// expose exact per-category counts, so each value uses pi's character-based
// estimate (one token per four characters).
type ContextBreakdown struct {
	System  int `json:"system"`
	Tools   int `json:"tools"`
	Skills  int `json:"skills"`
	Project int `json:"project"`
}

type rawEntry struct {
	ID        string          `json:"id"`
	ParentID  string          `json:"parentId"`
	Type      string          `json:"type"`
	Timestamp string          `json:"timestamp"`
	Raw       json.RawMessage `json:"-"`
}

type sessionHeader struct {
	Type      string `json:"type"`
	Version   int    `json:"version"`
	ID        string `json:"id"`
	Timestamp string `json:"timestamp"`
	Cwd       string `json:"cwd"`
}

// AgentDir returns pi's agent data directory.
func AgentDir() string {
	if dir := os.Getenv("PI_CODING_AGENT_DIR"); dir != "" {
		return dir
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(home, ".pi", "agent")
}

// SessionDirs returns the directories that can hold this workspace's main
// sessions. Nested subagent runs live below them and are intentionally not
// scanned.
func SessionDirs(cwd string, allowProject bool) []string {
	agentDir := AgentDir()
	base := os.Getenv("PI_CODING_AGENT_SESSION_DIR")
	if base == "" && allowProject {
		base = settingSessionDir(filepath.Join(cwd, ".pi", "settings.json"))
	}
	if base == "" && agentDir != "" {
		base = settingSessionDir(filepath.Join(agentDir, "settings.json"))
	}
	if base == "" {
		if agentDir == "" {
			return nil
		}
		base = filepath.Join(agentDir, "sessions")
	}
	if !filepath.IsAbs(base) {
		base = filepath.Join(cwd, base)
	}
	dirs := []string{filepath.Join(base, EncodeWorkspace(cwd)), base}
	seen := map[string]bool{}
	out := dirs[:0]
	for _, d := range dirs {
		d = filepath.Clean(d)
		if !seen[d] {
			seen[d] = true
			out = append(out, d)
		}
	}
	return out
}

func settingSessionDir(path string) string {
	data, exists, err := jsonx.ReadFile(path, 256<<10)
	if err != nil || !exists {
		return ""
	}
	var cfg struct {
		SessionDir string `json:"sessionDir"`
	}
	if json.Unmarshal(data, &cfg) != nil {
		return ""
	}
	return cfg.SessionDir
}

// EncodeWorkspace maps a path to pi's session directory name.
func EncodeWorkspace(cwd string) string {
	trimmed := strings.TrimLeft(cwd, `/\`)
	trimmed = strings.ReplaceAll(trimmed, `\`, "-")
	trimmed = strings.ReplaceAll(trimmed, "/", "-")
	trimmed = strings.ReplaceAll(trimmed, ":", "-")
	return "--" + trimmed + "--"
}

// List returns recent main sessions for cwd, newest first.
func List(cwd string, limit int, allowProject bool) ([]Summary, error) {
	page, err := ListPage(cwd, 0, limit, allowProject)
	return page.Items, err
}

// ListPage returns one page of recent sessions, newest first, and reports
// whether another page exists.
func ListPage(cwd string, offset, limit int, allowProject bool) (Page, error) {
	return ListPageIndexed(nil, cwd, offset, limit, allowProject)
}

// ListPageIndexed is ListPage with an optional persistent index.
func ListPageIndexed(idx *Index, cwd string, offset, limit int, allowProject bool) (Page, error) {
	abs, err := filepath.Abs(cwd)
	if err != nil {
		return Page{}, err
	}
	if offset < 0 {
		offset = 0
	}
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	candidates := sessionCandidates(abs, allowProject)
	items := make([]Summary, 0, min(limit, len(candidates)))
	skipped := 0
	hasMore := false
	for _, candidate := range candidates {
		var sum Summary
		var serr error
		if idx != nil {
			sum, serr = idx.summaryCached(candidate.path, abs, candidate.info)
		} else {
			sum, serr = scanFileCached(candidate.path, abs, candidate.info)
		}
		if serr != nil || sum.ID == "" {
			continue
		}
		if skipped < offset {
			skipped++
			continue
		}
		if len(items) >= limit {
			hasMore = true
			break
		}
		items = append(items, sum)
	}
	return Page{Items: items, HasMore: hasMore}, nil
}

var errLineTooLong = errors.New("session line exceeds the read budget")

// readLineBounded reads one line while its bytes fit in budget. A line over
// budget returns errLineTooLong without buffering the rest of it.
func readLineBounded(r *bufio.Reader, budget int64) ([]byte, error) {
	if budget <= 0 {
		return nil, errLineTooLong
	}
	var line []byte
	for {
		chunk, err := r.ReadSlice('\n')
		if int64(len(line))+int64(len(chunk)) > budget {
			return nil, errLineTooLong
		}
		line = append(line, chunk...)
		if err == bufio.ErrBufferFull {
			continue
		}
		if err != nil {
			return line, err
		}
		return line, nil
	}
}

func scanFile(path, cwd string, info os.FileInfo) (Summary, error) {
	f, err := os.Open(path)
	if err != nil {
		return Summary{}, err
	}
	defer f.Close()
	sum := Summary{Path: path, UpdatedAt: info.ModTime()}
	reader := bufio.NewReaderSize(f, 64*1024)
	var read int64
	var header sessionHeader
	var firstUser string
	var latestName string
	for read < maxIndexBytes {
		line, err := readLineBounded(reader, int64(maxIndexBytes)-read)
		if errors.Is(err, errLineTooLong) {
			break
		}
		read += int64(len(line))
		if len(line) > 0 {
			trimmed := bytes.TrimSpace(line)
			if len(trimmed) > 0 {
				if header.Type == "" {
					if json.Unmarshal(trimmed, &header) == nil {
						if header.Type != "session" {
							return Summary{}, errors.New("not a session file")
						}
						if !samePath(header.Cwd, cwd) {
							return Summary{}, errors.New("different workspace")
						}
						sum.ID = header.ID
						sum.Cwd = header.Cwd
						if t, err := time.Parse(time.RFC3339, header.Timestamp); err == nil {
							sum.CreatedAt = t
						}
						continue
					}
				}
				if bytes.Contains(trimmed, []byte(`"session_info"`)) {
					var entry struct {
						Type string `json:"type"`
						Name string `json:"name"`
					}
					if json.Unmarshal(trimmed, &entry) == nil && entry.Type == "session_info" {
						latestName = strings.TrimSpace(entry.Name)
					}
				}
				if firstUser == "" && bytes.Contains(trimmed, []byte(`"role":"user"`)) {
					var entry struct {
						Type    string `json:"type"`
						Message struct {
							Role    string          `json:"role"`
							Content json.RawMessage `json:"content"`
						} `json:"message"`
					}
					if json.Unmarshal(trimmed, &entry) == nil && entry.Message.Role == "user" {
						firstUser = textFromContent(entry.Message.Content)
					}
				}
			}
		}
		if err != nil {
			break
		}
	}
	if sum.ID == "" {
		return Summary{}, errors.New("no session header")
	}
	if info.Size() > read {
		latestName = scanTailName(path, maxIndexBytes/16, latestName)
	}
	sum.Title = latestName
	if sum.Title == "" {
		sum.Title = skillTitle(firstUser)
	}
	if sum.Title == "" {
		sum.Title = "Untitled session"
	}
	sum.Title = oneLine(sum.Title, 90)
	return sum, nil
}

// scanTailName reads the last bytes of a large session for a rename that sits
// past the title-scan limit. It returns the newest session_info name found, or
// fallback when the tail has none.
func scanTailName(path string, tail int64, fallback string) string {
	f, err := os.Open(path)
	if err != nil {
		return fallback
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.Size() <= tail {
		return fallback
	}
	if _, err := f.Seek(-tail, io.SeekEnd); err != nil {
		return fallback
	}
	reader := bufio.NewReaderSize(f, 64*1024)
	name := fallback
	for {
		line, err := reader.ReadBytes('\n')
		if len(line) > 0 && bytes.Contains(line, []byte(`"session_info"`)) {
			var entry struct {
				Type string `json:"type"`
				Name string `json:"name"`
			}
			if json.Unmarshal(bytes.TrimSpace(line), &entry) == nil && entry.Type == "session_info" {
				name = strings.TrimSpace(entry.Name)
			}
		}
		if err != nil {
			break
		}
	}
	return name
}

type summaryCacheEntry struct {
	mod  time.Time
	size int64
	sum  Summary
}

const summaryCacheLimit = 4096

// summaryCache keeps sidebar rows across refreshes. The workspace is part of
// the key because List filters one shared session directory by header cwd.
var summaryCache = struct {
	sync.Mutex
	entries map[string]summaryCacheEntry
}{entries: map[string]summaryCacheEntry{}}

func scanFileCached(path, cwd string, info os.FileInfo) (Summary, error) {
	key := path + "\x00" + cwd
	summaryCache.Lock()
	entry, ok := summaryCache.entries[key]
	summaryCache.Unlock()
	if ok && entry.mod.Equal(info.ModTime()) && entry.size == info.Size() {
		return entry.sum, nil
	}
	sum, err := scanFile(path, cwd, info)
	if err != nil {
		return Summary{}, err
	}
	summaryCache.Lock()
	if len(summaryCache.entries) >= summaryCacheLimit {
		clear(summaryCache.entries)
	}
	summaryCache.entries[key] = summaryCacheEntry{mod: info.ModTime(), size: info.Size(), sum: sum}
	summaryCache.Unlock()
	return sum, nil
}

// SearchHit is one session whose active branch contains the query.
type SearchHit struct {
	Summary
	Snippet string `json:"snippet"`
	Role    string `json:"role,omitempty"`
}

// Search scans recent sessions in cwd for a case-insensitive query. It reads
// the active branch, so an abandoned fork does not produce a false hit.
func Search(cwd, query string, limit int, allowProject bool) ([]SearchHit, error) {
	return SearchIndexed(OpenIndex(""), cwd, query, limit, allowProject)
}

// SearchIndexed searches with an optional persistent index. The index caches
// extracted text for each session until its size or modification time changes.
func SearchIndexed(idx *Index, cwd, query string, limit int, allowProject bool) ([]SearchHit, error) {
	return searchIndexed(idx, cwd, query, limit, allowProject, maxSearchTotalBytes)
}

// searchIndexed enforces a read budget for uncached sessions. The index
// persists extracted text so a warm search reads no session files.
func searchIndexed(idx *Index, cwd, query string, limit int, allowProject bool, totalBudget int64) ([]SearchHit, error) {
	q := strings.TrimSpace(query)
	if len([]rune(q)) < 2 {
		return []SearchHit{}, nil
	}
	if limit <= 0 || limit > 50 {
		limit = 12
	}
	if idx == nil {
		idx = OpenIndex("")
	}
	abs, err := filepath.Abs(cwd)
	if err != nil {
		return nil, err
	}
	page, err := ListPageIndexed(idx, abs, 0, 150, allowProject)
	if err != nil {
		return nil, err
	}
	hits := make([]SearchHit, 0, limit)
	var spent int64
	for _, sum := range page.Items {
		if snippet, ok := searchText(sum.Title, q); ok {
			hits = append(hits, SearchHit{Summary: sum, Snippet: snippet})
			if len(hits) >= limit {
				break
			}
			continue
		}
		info, err := os.Stat(sum.Path)
		if err != nil {
			continue
		}
		if !idx.hasMessages(sum.Path, abs, info) {
			cost := info.Size()
			if cost > maxSearchBytes {
				cost = maxSearchBytes
			}
			if cost < 0 {
				cost = 0
			}
			if spent+cost > totalBudget {
				break
			}
			spent += cost
		}
		messages, _ := idx.messagesCached(sum.Path, abs, info)
		if snippet, role, ok := searchTextMessages(messages, q); ok {
			hits = append(hits, SearchHit{Summary: sum, Snippet: snippet, Role: role})
		}
		if len(hits) >= limit {
			break
		}
	}
	if err := idx.Save(); err != nil {
		log.Printf("pis: save session index: %v", err)
	}
	return hits, nil
}

// readTailChain returns the active branch inside the last maxBytes of a
// session file, oldest entry first. A search reads this window, so a large
// session still matches text from its newest messages.
func readTailChain(path string, maxBytes int64) ([]rawEntry, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(abs)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	start := int64(0)
	if info.Size() > maxBytes {
		start = info.Size() - maxBytes
	}
	partial := false
	if start > 0 {
		// Check the preceding byte so a window aligned to a line start does not
		// drop the first complete record.
		if _, err := f.Seek(start-1, io.SeekStart); err != nil {
			return nil, err
		}
		var prev [1]byte
		if _, err := io.ReadFull(f, prev[:]); err != nil {
			return nil, err
		}
		partial = prev[0] != '\n'
	} else if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	reader := bufio.NewReaderSize(f, 64*1024)
	byID := map[string]rawEntry{}
	var leaf string
	for {
		line, err := reader.ReadBytes('\n')
		if len(line) > 0 {
			if partial {
				// The window starts in the middle of a line. Drop it.
				partial = false
			} else if trimmed := bytes.TrimSpace(line); len(trimmed) > 0 {
				var re rawEntry
				if json.Unmarshal(trimmed, &re) == nil && re.ID != "" {
					re.Raw = append(json.RawMessage(nil), trimmed...)
					byID[re.ID] = re
					leaf = re.ID
				}
			}
		}
		if err != nil {
			break
		}
	}
	var chain []rawEntry
	seen := map[string]bool{}
	for id := leaf; id != "" && !seen[id]; {
		re, ok := byID[id]
		if !ok {
			break
		}
		seen[id] = true
		chain = append(chain, re)
		id = re.ParentID
	}
	for i, j := 0, len(chain)-1; i < j; i, j = i+1, j-1 {
		chain[i], chain[j] = chain[j], chain[i]
	}
	return chain, nil
}

func searchText(text, query string) (string, bool) {
	if text == "" {
		return "", false
	}
	runes := []rune(text)
	lower := []rune(strings.ToLower(text))
	needle := []rune(strings.ToLower(query))
	start := indexRunes(lower, needle)
	if start < 0 {
		return "", false
	}
	from := start - 60
	if from < 0 {
		from = 0
	}
	to := start + len(needle) + 90
	if to > len(runes) {
		to = len(runes)
	}
	snippet := string(runes[from:to])
	if from > 0 {
		snippet = "…" + snippet
	}
	if to < len(runes) {
		snippet += "…"
	}
	return oneLine(snippet, 200), true
}

func indexRunes(haystack, needle []rune) int {
	if len(needle) == 0 || len(needle) > len(haystack) {
		return -1
	}
	for i := 0; i <= len(haystack)-len(needle); i++ {
		match := true
		for j := range needle {
			if haystack[i+j] != needle[j] {
				match = false
				break
			}
		}
		if match {
			return i
		}
	}
	return -1
}

// Read returns the active branch for display.
func Read(path string) (Transcript, error) {
	return ReadAt(path, "")
}

// ReadAt returns the active branch ending at leafID, or the file's last entry
// when leafID is empty. It is used after tree navigation, which changes the
// leaf without appending an entry.
func ReadAt(path, leafID string) (Transcript, error) {
	return readAt(path, leafID, maxTranscriptBytes)
}

func readAt(path, leafID string, maxBytes int64) (Transcript, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return Transcript{}, err
	}
	f, err := os.Open(abs)
	if err != nil {
		return Transcript{}, err
	}
	defer f.Close()
	out := Transcript{Path: abs, Entries: []Entry{}}
	reader := bufio.NewReaderSize(f, 64*1024)
	var total int64
	byID := map[string]rawEntry{}
	var leaf string
	var name string
	for {
		line, err := readLineBounded(reader, maxBytes-total)
		if errors.Is(err, errLineTooLong) {
			out.Truncated = true
			break
		}
		total += int64(len(line))
		trimmed := bytes.TrimSpace(line)
		if len(trimmed) > 0 {
			if out.ID == "" {
				var header sessionHeader
				if json.Unmarshal(trimmed, &header) == nil && header.Type == "session" {
					out.ID = header.ID
					out.Cwd = header.Cwd
					goto next
				}
			}
			var re rawEntry
			if json.Unmarshal(trimmed, &re) == nil && re.ID != "" {
				re.Raw = append(json.RawMessage(nil), trimmed...)
				byID[re.ID] = re
				leaf = re.ID
				if re.Type == "session_info" {
					var info struct {
						Name string `json:"name"`
					}
					if json.Unmarshal(trimmed, &info) == nil {
						name = info.Name
					}
				}
			}
		}
	next:
		if err != nil {
			break
		}
	}
	out.Name = name
	if leafID != "" {
		leaf = leafID
	}
	out.LeafID = leaf
	if leaf == "" {
		return out, nil
	}
	var chain []rawEntry
	seen := map[string]bool{}
	for id := leaf; id != "" && !seen[id]; {
		re, ok := byID[id]
		if !ok {
			break
		}
		seen[id] = true
		chain = append(chain, re)
		id = re.ParentID
	}
	for i := len(chain) - 1; i >= 0; i-- {
		entry, ok := displayEntry(chain[i])
		if ok {
			out.Entries = append(out.Entries, entry)
		}
	}
	out.Context = contextBreakdown(chain)
	if out.Name == "" {
		for _, entry := range out.Entries {
			if entry.Role == "user" {
				out.Name = oneLine(skillTitle(textFromMessage(entry.Message)), 90)
				break
			}
		}
	}
	return out, nil
}

func displayEntry(re rawEntry) (Entry, bool) {
	e := Entry{ID: re.ID, ParentID: re.ParentID, Type: re.Type, Timestamp: re.Timestamp}
	switch re.Type {
	case "message":
		var wrapper struct {
			Message json.RawMessage `json:"message"`
		}
		if json.Unmarshal(re.Raw, &wrapper) != nil {
			return Entry{}, false
		}
		e.Message = jsonx.RawJSON(wrapper.Message)
		var msg struct {
			Role string `json:"role"`
		}
		if json.Unmarshal(wrapper.Message, &msg) == nil {
			e.Role = msg.Role
		}
		if e.Role == "system" {
			return Entry{}, false
		}
		return e, true
	case "custom_message":
		var wrapper struct {
			Message    json.RawMessage `json:"message"`
			Content    json.RawMessage `json:"content"`
			Display    bool            `json:"display"`
			CustomType string          `json:"customType"`
			Details    json.RawMessage `json:"details"`
		}
		_ = json.Unmarshal(re.Raw, &wrapper)
		if !wrapper.Display {
			return Entry{}, false
		}
		if len(wrapper.Message) > 0 {
			e.Message = jsonx.RawJSON(wrapper.Message)
		} else {
			e.Message = jsonx.RawJSON(wrapper.Content)
		}
		e.CustomType = wrapper.CustomType
		if len(wrapper.Details) > 0 {
			e.Data = jsonx.RawJSON(wrapper.Details)
		}
		return e, true
	case "compaction":
		var c struct {
			Summary          string          `json:"summary"`
			TokensBefore     int             `json:"tokensBefore"`
			FirstKeptEntryID string          `json:"firstKeptEntryId"`
			Usage            json.RawMessage `json:"usage"`
		}
		_ = json.Unmarshal(re.Raw, &c)
		e.Summary = c.Summary
		e.TokensBefore = c.TokensBefore
		e.FirstKeptEntryID = c.FirstKeptEntryID
		e.Usage = jsonx.RawJSON(c.Usage)
		return e, true
	case "branch_summary":
		var c struct {
			Summary string `json:"summary"`
			FromID  string `json:"fromId"`
		}
		_ = json.Unmarshal(re.Raw, &c)
		e.Summary = c.Summary
		e.FromID = c.FromID
		return e, true
	case "custom":
		var c struct {
			CustomType string          `json:"customType"`
			Data       json.RawMessage `json:"data"`
		}
		_ = json.Unmarshal(re.Raw, &c)
		e.CustomType = c.CustomType
		e.Data = jsonx.RawJSON(c.Data)
		return e, true
	default:
		return Entry{}, false
	}
}

var (
	skillBlockRe = regexp.MustCompile(`(?is)<skill\b[^>]*>.*?</skill>`)
	skillNameRe  = regexp.MustCompile(`(?is)<skill\b[^>]*\bname\s*=\s*"([^"]*)"`)
)

// skillTitle removes <skill> blocks from user message text so derived session
// titles show the user's request instead of skill instructions. It returns
// /skill:<name> when the message holds only skill blocks.
func skillTitle(text string) string {
	if !strings.Contains(strings.ToLower(text), "<skill") {
		return text
	}
	locs := skillBlockRe.FindAllStringIndex(text, -1)
	if len(locs) == 0 {
		return text
	}
	var b strings.Builder
	last := 0
	for _, loc := range locs {
		b.WriteString(text[last:loc[0]])
		b.WriteString(" ")
		last = loc[1]
	}
	b.WriteString(text[last:])
	if rest := strings.TrimSpace(b.String()); rest != "" {
		return rest
	}
	if m := skillNameRe.FindStringSubmatch(text); len(m) > 1 {
		if name := strings.TrimSpace(m[1]); name != "" {
			return "/skill:" + name
		}
	}
	return "/skill"
}

func textFromMessage(raw jsonx.RawJSON) string {
	if len(raw) == 0 {
		return ""
	}
	var msg struct {
		Content json.RawMessage `json:"content"`
	}
	if json.Unmarshal(raw, &msg) != nil {
		return ""
	}
	return textFromContent(msg.Content)
}

func textFromContent(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &blocks) == nil {
		var parts []string
		for _, b := range blocks {
			if b.Type == "text" && b.Text != "" {
				parts = append(parts, b.Text)
			}
		}
		return strings.Join(parts, "\n")
	}
	return ""
}

type rawSystemMessage struct {
	Role         string             `json:"role"`
	Content      json.RawMessage    `json:"content"`
	Sections     map[string]*string `json:"sections"`
	ToolsAdded   []json.RawMessage  `json:"toolsAdded"`
	ToolsRemoved []json.RawMessage  `json:"toolsRemoved"`
}

type contextState struct {
	contents []string
	sections map[string]string
	tools    map[string]json.RawMessage
	seen     bool
}

func (s *contextState) apply(msg rawSystemMessage) {
	if msg.Role != "system" {
		return
	}
	s.seen = true
	if text := textFromContent(msg.Content); text != "" {
		s.contents = append(s.contents, text)
	}
	if s.sections == nil {
		s.sections = map[string]string{}
	}
	for name, value := range msg.Sections {
		if value == nil {
			delete(s.sections, name)
		} else {
			s.sections[name] = *value
		}
	}
	if s.tools == nil {
		s.tools = map[string]json.RawMessage{}
	}
	for _, raw := range msg.ToolsRemoved {
		var tool struct {
			Name string `json:"name"`
		}
		if json.Unmarshal(raw, &tool) == nil && tool.Name != "" {
			delete(s.tools, tool.Name)
		}
	}
	for _, raw := range msg.ToolsAdded {
		var tool struct {
			Name string `json:"name"`
		}
		if json.Unmarshal(raw, &tool) == nil && tool.Name != "" {
			s.tools[tool.Name] = raw
		}
	}
}

// contextBreakdown mirrors pi's getCurrentSystemMessage: system messages are
// patches, and a compaction carries a full prompt snapshot.
func contextBreakdown(chain []rawEntry) *ContextBreakdown {
	var state contextState
	for i := len(chain) - 1; i >= 0; i-- {
		entry := chain[i]
		switch entry.Type {
		case "message":
			var wrapper struct {
				Message rawSystemMessage `json:"message"`
			}
			if json.Unmarshal(entry.Raw, &wrapper) == nil {
				state.apply(wrapper.Message)
			}
		case "compaction":
			var wrapper struct {
				SystemMessage *rawSystemMessage `json:"systemMessage"`
			}
			if json.Unmarshal(entry.Raw, &wrapper) == nil && wrapper.SystemMessage != nil {
				// The snapshot replaces the accumulated prompt state. Keep seen
				// so a non-system snapshot still reports a breakdown.
				state.contents = nil
				state.sections = nil
				state.tools = nil
				state.apply(*wrapper.SystemMessage)
			}
		}
	}
	if !state.seen {
		return nil
	}
	promptChars := 0
	for _, text := range state.contents {
		promptChars += utf8.RuneCountInString(text)
	}
	if len(state.contents) > 1 {
		promptChars += 2 * (len(state.contents) - 1)
	}
	toolsChars := 0
	skillsChars := 0
	projectChars := 0
	for name, text := range state.sections {
		switch name {
		case "tools":
			toolsChars += utf8.RuneCountInString(text)
		case "skills":
			skillsChars += utf8.RuneCountInString(text)
		case "project_context":
			projectChars += utf8.RuneCountInString(text)
		default:
			promptChars += utf8.RuneCountInString(text)
		}
	}
	if len(state.tools) > 0 {
		toolsChars += 2 + len(state.tools) - 1
		for _, raw := range state.tools {
			toolsChars += utf8.RuneCountInString(string(raw))
		}
	}
	estimate := func(chars int) int { return (chars + 3) / 4 }
	return &ContextBreakdown{
		System:  estimate(promptChars),
		Tools:   estimate(toolsChars),
		Skills:  estimate(skillsChars),
		Project: estimate(projectChars),
	}
}

func oneLine(s string, max int) string {
	s = strings.Join(strings.Fields(s), " ")
	if s == "" {
		return ""
	}
	runes := []rune(s)
	if len(runes) > max {
		return string(runes[:max-1]) + "…"
	}
	return s
}

func samePath(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	ca, err1 := filepath.Abs(a)
	cb, err2 := filepath.Abs(b)
	if err1 == nil && err2 == nil && filepath.Clean(ca) == filepath.Clean(cb) {
		return true
	}
	ia, errA := os.Stat(a)
	ib, errB := os.Stat(b)
	return errA == nil && errB == nil && os.SameFile(ia, ib)
}

// ReadSummary returns a single file's summary without a workspace filter.
func ReadSummary(path string) (Summary, error) {
	if _, err := os.Stat(path); err != nil {
		return Summary{}, err
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return Summary{}, err
	}
	info, err := os.Stat(resolved)
	if err != nil {
		return Summary{}, err
	}
	if !info.Mode().IsRegular() {
		return Summary{}, errors.New("not a regular session file")
	}
	return scanFileCached(path, readCwd(resolved), info)
}

func readCwd(path string) string {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	buf := make([]byte, 64*1024)
	n, _ := f.Read(buf)
	var header sessionHeader
	line := bytes.SplitN(buf[:n], []byte("\n"), 2)[0]
	_ = json.Unmarshal(line, &header)
	return header.Cwd
}

// AllowedPath reports whether path is a JSONL file under a pi session
// directory. allowProject decides whether a project sessionDir may be used;
// pass nil to allow only user-level and standard pi directories.
func AllowedPath(path string, allowProject func(cwd string) bool) bool {
	return AllowedPathWithAgentDirs(path, allowProject, nil)
}

// AllowedPathWithAgentDirs also allows session files under the given agent
// directories, so open sessions stay usable after a profile switch.
func AllowedPathWithAgentDirs(path string, allowProject func(cwd string) bool, agentDirs []string) bool {
	if !strings.HasSuffix(strings.ToLower(path), ".jsonl") {
		return false
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return false
	}
	resolved, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return false
	}
	info, err := os.Stat(resolved)
	if err != nil || !info.Mode().IsRegular() {
		return false
	}
	roots := []string{}
	if base := os.Getenv("PI_CODING_AGENT_SESSION_DIR"); base != "" {
		roots = append(roots, base)
	}
	if agent := AgentDir(); agent != "" {
		roots = append(roots, filepath.Join(agent, "sessions"))
	}
	for _, agent := range agentDirs {
		if agent != "" {
			roots = append(roots, filepath.Join(agent, "sessions"))
		}
	}
	if cwd := readCwd(resolved); cwd != "" {
		roots = append(roots, SessionDirs(cwd, allowProject != nil && allowProject(cwd))...)
	}
	for _, root := range roots {
		rootAbs, err := filepath.Abs(root)
		if err != nil {
			continue
		}
		if resolvedRoot, err := filepath.EvalSymlinks(rootAbs); err == nil {
			rootAbs = resolvedRoot
		}
		rel, err := filepath.Rel(rootAbs, resolved)
		if err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return true
		}
	}
	return false
}
