package sessions

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// Page is one page of session summaries.
type Page struct {
	Items   []Summary `json:"items"`
	HasMore bool      `json:"hasMore"`
}

const (
	indexVersion     = 1
	maxIndexEntries  = 600
	maxIndexTextSize = 8 << 20
	maxIndexMsgs     = 40_000
	maxEntryText     = 256 << 10
	maxEntryMsgs     = 4000
)

type indexedMessage struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

type indexEntry struct {
	ModTime  int64            `json:"modTime"`
	Size     int64            `json:"size"`
	Summary  Summary          `json:"summary"`
	Indexed  bool             `json:"indexed,omitempty"`
	Messages []indexedMessage `json:"messages,omitempty"`
}

type indexFile struct {
	Version int                   `json:"version"`
	Entries map[string]indexEntry `json:"entries"`
}

// Index caches session metadata and searchable text keyed by path, cwd, mtime,
// and size. A non-empty path persists the cache between launches.
type Index struct {
	mu      sync.Mutex
	saveMu  sync.Mutex
	path    string
	entries map[string]indexEntry
	loaded  bool
	dirty   bool
}

// OpenIndex returns an index at path. An empty path keeps it in memory.
func OpenIndex(path string) *Index {
	return &Index{path: path, entries: map[string]indexEntry{}}
}

func (idx *Index) loadLocked() {
	if idx.loaded {
		return
	}
	idx.loaded = true
	if idx.path == "" {
		return
	}
	data, err := os.ReadFile(idx.path)
	if err != nil {
		return
	}
	var file indexFile
	if json.Unmarshal(data, &file) != nil || file.Version != indexVersion || file.Entries == nil {
		return
	}
	idx.entries = file.Entries
}

func (idx *Index) cacheKey(path, cwd string) string {
	return path + "\x00" + cwd
}

// summaryCached returns a summary, scanning the file when it is new or changed.
func (idx *Index) summaryCached(path, cwd string, info os.FileInfo) (Summary, error) {
	entryID := idx.cacheKey(path, cwd)
	idx.mu.Lock()
	idx.loadLocked()
	if entry, ok := idx.entries[entryID]; ok &&
		entry.ModTime == info.ModTime().UnixNano() && entry.Size == info.Size() && entry.Summary.ID != "" {
		sum := entry.Summary
		idx.mu.Unlock()
		return sum, nil
	}
	idx.mu.Unlock()
	sum, err := scanFile(path, cwd, info)
	if err != nil {
		return Summary{}, err
	}
	idx.mu.Lock()
	idx.loadLocked()
	entry := idx.entries[entryID]
	if entry.ModTime != info.ModTime().UnixNano() || entry.Size != info.Size() {
		entry.Messages = nil
		entry.Indexed = false
	}
	entry.ModTime = info.ModTime().UnixNano()
	entry.Size = info.Size()
	entry.Summary = sum
	idx.entries[entryID] = entry
	idx.dirty = true
	idx.mu.Unlock()
	return sum, nil
}

// hasMessages reports whether the index already holds searchable text for
// this exact file version, so a search can skip its read budget.
func (idx *Index) hasMessages(path, cwd string, info os.FileInfo) bool {
	entryID := idx.cacheKey(path, cwd)
	idx.mu.Lock()
	idx.loadLocked()
	entry, ok := idx.entries[entryID]
	idx.mu.Unlock()
	return ok && entry.ModTime == info.ModTime().UnixNano() && entry.Size == info.Size() && entry.Indexed
}

// messagesCached returns the active-branch messages of a session within the
// search window and whether they came from the cache. A changed file is read
// again and replaces the cached text. An entry whose cached text was pruned
// keeps its summary and extracts only the messages.
func (idx *Index) messagesCached(path, cwd string, info os.FileInfo) ([]indexedMessage, bool) {
	entryID := idx.cacheKey(path, cwd)
	idx.mu.Lock()
	idx.loadLocked()
	entry, ok := idx.entries[entryID]
	idx.mu.Unlock()
	valid := ok && entry.ModTime == info.ModTime().UnixNano() && entry.Size == info.Size()
	if valid && entry.Indexed {
		return entry.Messages, true
	}
	msgs := extractMessages(path)
	needSummary := !valid || entry.Summary.ID == ""
	var sum Summary
	if needSummary {
		sum, _ = scanFile(path, cwd, info)
	}
	idx.mu.Lock()
	idx.loadLocked()
	cur := idx.entries[entryID]
	if cur.ModTime == info.ModTime().UnixNano() && cur.Size == info.Size() && cur.Indexed {
		msgs = cur.Messages
		idx.mu.Unlock()
		return msgs, true
	}
	if needSummary && sum.ID != "" {
		cur.Summary = sum
	}
	cur.ModTime = info.ModTime().UnixNano()
	cur.Size = info.Size()
	cur.Indexed = true
	cur.Messages = msgs
	idx.entries[entryID] = cur
	idx.dirty = true
	idx.mu.Unlock()
	return msgs, false
}

func extractMessages(path string) []indexedMessage {
	chain, err := readTailChain(path, maxSearchBytes)
	if err != nil {
		return []indexedMessage{}
	}
	out := []indexedMessage{}
	budget := maxEntryText
	for i := len(chain) - 1; i >= 0 && len(out) < maxEntryMsgs; i-- {
		entry, ok := displayEntry(chain[i])
		if !ok || (entry.Role != "user" && entry.Role != "assistant") {
			continue
		}
		text := textFromMessage(entry.Message)
		if text == "" {
			continue
		}
		if len(text) > budget {
			if budget <= 0 {
				break
			}
			text = truncateBytes(text, budget)
		}
		budget -= len(text)
		out = append(out, indexedMessage{Role: entry.Role, Text: text})
		if budget <= 0 {
			break
		}
	}
	// Reverse to oldest-first so search reports the first matching turn.
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out
}

func truncateBytes(s string, limit int) string {
	if len(s) <= limit {
		return s
	}
	if limit <= 0 {
		return ""
	}
	// Back off to a UTF-8 rune boundary.
	cut := limit
	for cut > 0 && s[cut]&0xC0 == 0x80 {
		cut--
	}
	return s[:cut]
}

// trimLocked bounds the number of indexed sessions and the cached search text.
// Summaries stay available; older search text is dropped first and extracted
// again within a search budget when a query needs it.
func (idx *Index) trimLocked() {
	type item struct {
		id string
		at time.Time
	}
	if len(idx.entries) > maxIndexEntries {
		list := make([]item, 0, len(idx.entries))
		for id, entry := range idx.entries {
			list = append(list, item{id: id, at: entry.Summary.UpdatedAt})
		}
		for len(list) > maxIndexEntries {
			oldest := 0
			for i := 1; i < len(list); i++ {
				if list[i].at.Before(list[oldest].at) {
					oldest = i
				}
			}
			delete(idx.entries, list[oldest].id)
			list[oldest] = list[len(list)-1]
			list = list[:len(list)-1]
			idx.dirty = true
		}
	}
	list := make([]item, 0, len(idx.entries))
	for id, entry := range idx.entries {
		if len(entry.Messages) > 0 {
			list = append(list, item{id: id, at: entry.Summary.UpdatedAt})
		}
	}
	sort.Slice(list, func(i, j int) bool { return list[i].at.After(list[j].at) })
	textBytes := 0
	msgs := 0
	for _, it := range list {
		entry := idx.entries[it.id]
		size := 0
		for _, msg := range entry.Messages {
			size += len(msg.Text)
		}
		if textBytes+size > maxIndexTextSize || msgs+len(entry.Messages) > maxIndexMsgs {
			entry.Messages = nil
			entry.Indexed = false
			idx.entries[it.id] = entry
			idx.dirty = true
			continue
		}
		textBytes += size
		msgs += len(entry.Messages)
	}
}

// Save writes a persistent index atomically. It does nothing when no entry
// changed or the index has no path.
func (idx *Index) Save() error {
	if idx == nil || idx.path == "" {
		return nil
	}
	idx.saveMu.Lock()
	defer idx.saveMu.Unlock()
	idx.mu.Lock()
	idx.loadLocked()
	if !idx.dirty {
		idx.mu.Unlock()
		return nil
	}
	idx.trimLocked()
	data, err := json.Marshal(indexFile{Version: indexVersion, Entries: idx.entries})
	if err != nil {
		idx.mu.Unlock()
		return err
	}
	path := idx.path
	idx.dirty = false
	idx.mu.Unlock()
	fail := func(err error) error {
		idx.mu.Lock()
		idx.dirty = true
		idx.mu.Unlock()
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fail(err)
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".session-index-*")
	if err != nil {
		return fail(err)
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return fail(err)
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fail(err)
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return fail(err)
	}
	if err := tmp.Close(); err != nil {
		return fail(err)
	}
	if err := os.Rename(name, path); err != nil {
		return fail(err)
	}
	return nil
}

func searchTextMessages(messages []indexedMessage, query string) (string, string, bool) {
	for _, msg := range messages {
		if snippet, ok := searchText(msg.Text, query); ok {
			return snippet, msg.Role, true
		}
	}
	return "", "", false
}

type candidateFile struct {
	path string
	info os.FileInfo
}

func sortCandidates(candidates []candidateFile) {
	sort.SliceStable(candidates, func(i, j int) bool {
		return candidates[i].info.ModTime().After(candidates[j].info.ModTime())
	})
}

func sessionCandidates(cwd string, allowProject bool) []candidateFile {
	abs, err := filepath.Abs(cwd)
	if err != nil {
		return nil
	}
	seen := map[string]bool{}
	var candidates []candidateFile
	for _, dir := range SessionDirs(abs, allowProject) {
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, ent := range entries {
			if ent.IsDir() || !strings.HasSuffix(ent.Name(), ".jsonl") {
				continue
			}
			path := filepath.Join(dir, ent.Name())
			if seen[path] {
				continue
			}
			seen[path] = true
			info, err := ent.Info()
			if err != nil {
				continue
			}
			candidates = append(candidates, candidateFile{path: path, info: info})
		}
	}
	sortCandidates(candidates)
	return candidates
}
