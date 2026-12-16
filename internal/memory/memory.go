// Package memory stores short notes for agent prompts in an append-only
// JSONL log. One line is one operation, and reads replay the lines in order.
// A malformed line or an unknown operation is skipped so one bad write does
// not hide the rest of the store.
package memory

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	maxEntries         = 500
	maxText            = 4000
	maxTags            = 12
	maxTagLen          = 40
	defaultPromptChars = 4000
	maxPromptChars     = 20000
)

// Entry is one stored note. Source is "agent" or "user".
type Entry struct {
	ID        string    `json:"id"`
	Text      string    `json:"text"`
	Tags      []string  `json:"tags,omitempty"`
	Pinned    bool      `json:"pinned,omitempty"`
	Source    string    `json:"source,omitempty"` // "agent" or "user"
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// Store reads and appends to one memory log. A mutex serializes operations
// within a process; separate Store values pointed at the same file see each
// other's appends. Across processes an append is a single write of one
// complete line with O_APPEND, so lines are not interleaved.
type Store struct {
	path string
	mu   sync.Mutex
}

// Open returns a store backed by the log at path. It does not read or create
// the file until an operation needs it.
func Open(path string) *Store {
	return &Store{path: path}
}

// List returns the live entries, newest first.
func (s *Store) List() ([]Entry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	entries, err := s.loadLocked()
	if err != nil {
		return nil, err
	}
	sortNewest(entries)
	return entries, nil
}

// Add validates and appends a new entry. Source defaults to "agent" and is
// set to "agent" for any value other than "user".
func (s *Store) Add(text string, tags []string, pinned bool, source string) (Entry, error) {
	text, err := normalizeText(text)
	if err != nil {
		return Entry{}, err
	}
	tags, err = normalizeTags(tags)
	if err != nil {
		return Entry{}, err
	}
	if source != "user" {
		source = "agent"
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	entries, err := s.loadLocked()
	if err != nil {
		return Entry{}, err
	}
	if len(entries) >= maxEntries {
		return Entry{}, fmt.Errorf("memory: store is full (%d entries)", maxEntries)
	}
	id, err := newID()
	if err != nil {
		return Entry{}, err
	}
	now := nextTime(entries)
	entry := Entry{
		ID:        id,
		Text:      text,
		Tags:      tags,
		Pinned:    pinned,
		Source:    source,
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := s.appendLocked(addOp{Op: "add", Entry: entry}); err != nil {
		return Entry{}, err
	}
	return entry, nil
}

// Update replaces the text and tags of an entry. A nil pinned keeps the old
// value. To change only the pin or tags, pass the existing text.
func (s *Store) Update(id, text string, tags []string, pinned *bool) (Entry, error) {
	text, err := normalizeText(text)
	if err != nil {
		return Entry{}, err
	}
	tags, err = normalizeTags(tags)
	if err != nil {
		return Entry{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	entries, err := s.loadLocked()
	if err != nil {
		return Entry{}, err
	}
	entry, ok := find(entries, id)
	if !ok {
		return Entry{}, fmt.Errorf("memory: entry %q not found", id)
	}
	entry.Text = text
	entry.Tags = tags
	if pinned != nil {
		entry.Pinned = *pinned
	}
	entry.UpdatedAt = nextTime(entries)
	if tags == nil {
		tags = []string{}
	}
	err = s.appendLocked(updateOp{
		Op:        "update",
		ID:        id,
		Text:      text,
		Tags:      tags,
		Pinned:    entry.Pinned,
		UpdatedAt: entry.UpdatedAt,
	})
	if err != nil {
		return Entry{}, err
	}
	return entry, nil
}

// Forget appends a forget operation. Forgetting an unknown ID is not an
// error, so repeating a forget is safe.
func (s *Store) Forget(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.appendLocked(forgetOp{Op: "forget", ID: id})
}

// Prompt renders the entries as bullets, pinned first and newest first inside
// each group. maxChars bounds the result, defaulting to 4000 and capped at
// 20000. A cut occurs between bullets and ends with an ellipsis line.
func (s *Store) Prompt(maxChars int) (string, error) {
	if maxChars <= 0 {
		maxChars = defaultPromptChars
	}
	if maxChars > maxPromptChars {
		maxChars = maxPromptChars
	}

	s.mu.Lock()
	entries, err := s.loadLocked()
	s.mu.Unlock()
	if err != nil {
		return "", err
	}
	if len(entries) == 0 {
		return "", nil
	}

	sort.SliceStable(entries, func(i, j int) bool {
		if entries[i].Pinned != entries[j].Pinned {
			return entries[i].Pinned
		}
		return newer(entries[i], entries[j])
	})

	newline := strings.NewReplacer("\r\n", " ", "\n", " ", "\r", " ")
	lines := make([]string, 0, len(entries))
	for _, entry := range entries {
		line := "- " + newline.Replace(entry.Text)
		if len(entry.Tags) > 0 {
			line += " (" + strings.Join(entry.Tags, ", ") + ")"
		}
		lines = append(lines, line)
	}
	return truncateLines(lines, maxChars), nil
}

// addOp is one appended entry.
type addOp struct {
	Op    string `json:"op"`
	Entry Entry  `json:"entry"`
}

// updateOp records the new state of an existing entry.
type updateOp struct {
	Op        string    `json:"op"`
	ID        string    `json:"id"`
	Text      string    `json:"text"`
	Tags      []string  `json:"tags"`
	Pinned    bool      `json:"pinned"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// forgetOp removes an entry.
type forgetOp struct {
	Op string `json:"op"`
	ID string `json:"id"`
}

// rawOp is the union read back from the log.
type rawOp struct {
	Op        string    `json:"op"`
	Entry     *Entry    `json:"entry"`
	ID        string    `json:"id"`
	Text      string    `json:"text"`
	Tags      []string  `json:"tags"`
	Pinned    *bool     `json:"pinned"`
	UpdatedAt time.Time `json:"updatedAt"`
}

func (s *Store) loadLocked() ([]Entry, error) {
	file, err := os.Open(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("memory: read %s: %w", s.path, err)
	}
	defer file.Close()
	return fold(file)
}

func (s *Store) appendLocked(op any) error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return fmt.Errorf("memory: create directory: %w", err)
	}
	file, err := os.OpenFile(s.path, os.O_RDWR|os.O_CREATE|os.O_APPEND, 0o600)
	if err != nil {
		return fmt.Errorf("memory: open %s: %w", s.path, err)
	}
	data, err := json.Marshal(op)
	if err != nil {
		file.Close()
		return fmt.Errorf("memory: encode: %w", err)
	}
	data = append(data, '\n')
	// A partial write leaves a line without its newline. Start the new record
	// on a fresh line so a torn line cannot swallow the next record.
	if info, err := file.Stat(); err == nil && info.Size() > 0 {
		last := make([]byte, 1)
		if _, err := file.ReadAt(last, info.Size()-1); err == nil && last[0] != '\n' {
			if _, err := file.Write([]byte("\n")); err != nil {
				file.Close()
				return fmt.Errorf("memory: write %s: %w", s.path, err)
			}
		}
	}
	n, err := file.Write(data)
	if err != nil {
		file.Close()
		return fmt.Errorf("memory: write %s: %w", s.path, err)
	}
	if n != len(data) {
		file.Close()
		return fmt.Errorf("memory: write %s: %w", s.path, io.ErrShortWrite)
	}
	if err := file.Sync(); err != nil {
		file.Close()
		return fmt.Errorf("memory: sync %s: %w", s.path, err)
	}
	if err := file.Close(); err != nil {
		return fmt.Errorf("memory: close %s: %w", s.path, err)
	}
	return nil
}

// fold replays the log. Lines that are not valid JSON, ops with an unknown
// name, and ops that point at a missing entry are ignored.
func fold(r io.Reader) ([]Entry, error) {
	byID := map[string]Entry{}
	reader := bufio.NewReader(r)
	for {
		line, err := reader.ReadString('\n')
		if len(line) > 0 {
			apply(byID, strings.TrimSpace(line))
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return nil, fmt.Errorf("memory: read: %w", err)
		}
	}

	entries := make([]Entry, 0, len(byID))
	for _, entry := range byID {
		entries = append(entries, entry)
	}
	return entries, nil
}

func apply(byID map[string]Entry, line string) {
	if line == "" {
		return
	}
	var op rawOp
	if json.Unmarshal([]byte(line), &op) != nil {
		return
	}
	switch op.Op {
	case "add":
		if op.Entry == nil || op.Entry.ID == "" || op.Entry.Text == "" {
			return
		}
		byID[op.Entry.ID] = *op.Entry
	case "update":
		entry, ok := byID[op.ID]
		if !ok || op.Text == "" {
			return
		}
		entry.Text = op.Text
		entry.Tags = op.Tags
		if op.Pinned != nil {
			entry.Pinned = *op.Pinned
		}
		if !op.UpdatedAt.IsZero() {
			entry.UpdatedAt = op.UpdatedAt
		}
		byID[op.ID] = entry
	case "forget":
		delete(byID, op.ID)
	}
}

func normalizeText(text string) (string, error) {
	text = strings.TrimSpace(text)
	n := utf8.RuneCountInString(text)
	if n < 1 || n > maxText {
		return "", fmt.Errorf("memory: text must be 1-%d characters", maxText)
	}
	return text, nil
}

func normalizeTags(tags []string) ([]string, error) {
	out := make([]string, 0, len(tags))
	seen := make(map[string]bool, len(tags))
	for _, tag := range tags {
		tag = strings.ToLower(strings.TrimSpace(tag))
		if tag == "" || seen[tag] {
			continue
		}
		if utf8.RuneCountInString(tag) > maxTagLen {
			return nil, fmt.Errorf("memory: tag %q exceeds %d characters", tag, maxTagLen)
		}
		seen[tag] = true
		out = append(out, tag)
		if len(out) > maxTags {
			return nil, fmt.Errorf("memory: at most %d tags", maxTags)
		}
	}
	if len(out) == 0 {
		return nil, nil
	}
	sort.Strings(out)
	return out, nil
}

func newID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", fmt.Errorf("memory: generate id: %w", err)
	}
	return hex.EncodeToString(b[:]), nil
}

// nextTime returns a timestamp later than every entry timestamp, so order is
// stable even when two operations land in the same clock tick.
func nextTime(entries []Entry) time.Time {
	now := time.Now().UTC()
	latest := time.Time{}
	for _, entry := range entries {
		if entry.CreatedAt.After(latest) {
			latest = entry.CreatedAt
		}
		if entry.UpdatedAt.After(latest) {
			latest = entry.UpdatedAt
		}
	}
	if latest.IsZero() || latest.Before(now) {
		return now
	}
	return latest.Add(time.Nanosecond)
}

func sortNewest(entries []Entry) {
	sort.SliceStable(entries, func(i, j int) bool {
		return newer(entries[i], entries[j])
	})
}

func newer(a, b Entry) bool {
	if a.CreatedAt.Equal(b.CreatedAt) {
		return a.ID > b.ID
	}
	return a.CreatedAt.After(b.CreatedAt)
}

func find(entries []Entry, id string) (Entry, bool) {
	for _, entry := range entries {
		if entry.ID == id {
			return entry, true
		}
	}
	return Entry{}, false
}

func truncateLines(lines []string, max int) string {
	if len(lines) == 0 {
		return ""
	}
	joined := strings.Join(lines, "\n")
	if utf8.RuneCountInString(joined) <= max {
		return joined
	}

	// Reserve room for "\n…" so the result stays within max.
	limit := max - 2
	kept := make([]string, 0, len(lines))
	used := 0
	for _, line := range lines {
		add := utf8.RuneCountInString(line)
		if len(kept) > 0 {
			add++
		}
		if used+add > limit {
			continue
		}
		kept = append(kept, line)
		used += add
	}
	if len(kept) == 0 {
		if max <= 0 {
			return ""
		}
		return "…"
	}
	return strings.Join(kept, "\n") + "\n…"
}
