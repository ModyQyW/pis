package memory

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"
)

func newStore(t *testing.T) *Store {
	t.Helper()
	return Open(filepath.Join(t.TempDir(), "memory.jsonl"))
}

func mustAdd(t *testing.T, store *Store, text string, tags []string, pinned bool, source string) Entry {
	t.Helper()
	entry, err := store.Add(text, tags, pinned, source)
	if err != nil {
		t.Fatalf("Add(%q): %v", text, err)
	}
	return entry
}

func TestAddListUpdateForget(t *testing.T) {
	store := newStore(t)

	entry := mustAdd(t, store, "  first note  ", []string{"Work", " work ", "Dev"}, true, "")
	if entry.Text != "first note" {
		t.Errorf("Text = %q, want %q", entry.Text, "first note")
	}
	if got, want := strings.Join(entry.Tags, ","), "dev,work"; got != want {
		t.Errorf("Tags = %q, want %q", got, want)
	}
	if !entry.Pinned {
		t.Error("Pinned = false, want true")
	}
	if entry.Source != "agent" {
		t.Errorf("Source = %q, want %q", entry.Source, "agent")
	}
	if len(entry.ID) != 32 {
		t.Errorf("ID = %q, want 32 hex characters", entry.ID)
	}
	if entry.CreatedAt.IsZero() || !entry.CreatedAt.Equal(entry.UpdatedAt) {
		t.Errorf("timestamps = %v/%v, want equal and non-zero", entry.CreatedAt, entry.UpdatedAt)
	}

	list, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || !reflect.DeepEqual(list[0], entry) {
		t.Fatalf("List = %+v, want the added entry", list)
	}

	user := mustAdd(t, store, "from the user", nil, false, "user")
	if user.Source != "user" {
		t.Errorf("Source = %q, want %q", user.Source, "user")
	}
	other := mustAdd(t, store, "from elsewhere", nil, false, "system")
	if other.Source != "agent" {
		t.Errorf("Source = %q, want %q", other.Source, "agent")
	}

	updated, err := store.Update(entry.ID, "second note", []string{"Release"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if updated.Text != "second note" || updated.Pinned != entry.Pinned || updated.Source != entry.Source {
		t.Errorf("Update = %+v, want new text and kept pin/source", updated)
	}
	if !updated.CreatedAt.Equal(entry.CreatedAt) {
		t.Errorf("CreatedAt = %v, want %v", updated.CreatedAt, entry.CreatedAt)
	}
	if !updated.UpdatedAt.After(entry.UpdatedAt) {
		t.Errorf("UpdatedAt = %v, want after %v", updated.UpdatedAt, entry.UpdatedAt)
	}

	pin := false
	unpinned, err := store.Update(entry.ID, "second note", []string{"release"}, &pin)
	if err != nil {
		t.Fatal(err)
	}
	if unpinned.Pinned {
		t.Error("Pinned = true after Update with false")
	}

	if err := store.Forget(entry.ID); err != nil {
		t.Fatal(err)
	}
	if err := store.Forget(entry.ID); err != nil {
		t.Fatalf("second Forget: %v", err)
	}
	if err := store.Forget("missing"); err != nil {
		t.Fatalf("Forget unknown: %v", err)
	}

	list, err = store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("List length = %d, want 2", len(list))
	}
	for _, item := range list {
		if item.ID == entry.ID {
			t.Fatalf("forgotten entry still listed: %+v", item)
		}
	}

	if _, err := store.Update("missing", "text", nil, nil); err == nil {
		t.Fatal("Update unknown ID returned no error")
	}
}

func TestListNewestFirst(t *testing.T) {
	store := newStore(t)
	first := mustAdd(t, store, "one", nil, false, "")
	second := mustAdd(t, store, "two", nil, false, "")
	third := mustAdd(t, store, "three", nil, false, "")

	list, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	got := []string{list[0].ID, list[1].ID, list[2].ID}
	want := []string{third.ID, second.ID, first.ID}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("List order = %v, want %v", got, want)
		}
	}
}

// A torn line at the end of the log must not merge with the next record.
func TestAppendHealsTornTail(t *testing.T) {
	path := filepath.Join(t.TempDir(), "memory.jsonl")
	if err := os.WriteFile(path, []byte(`{"op":"add","entry":`), 0o600); err != nil {
		t.Fatal(err)
	}
	store := Open(path)
	if _, err := store.Add("note after a torn write", nil, false, "user"); err != nil {
		t.Fatal(err)
	}
	entries, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Text != "note after a torn write" {
		t.Fatalf("entries = %+v", entries)
	}
}

func TestMalformedLinesAreSkipped(t *testing.T) {
	path := filepath.Join(t.TempDir(), "memory.jsonl")
	store := Open(path)
	mustAdd(t, store, "one", nil, false, "")

	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	raw := "not json\n" +
		"{\"op\":\"mystery\"}\n" +
		"{\"op\":\"add\",\"entry\":{\"id\":\"\",\"text\":\"no id\"}}\n" +
		"{\"op\":\"update\",\"id\":\"missing\",\"text\":\"lost\"}\n" +
		"{\"op\":\"add\",\"entry\":{\"id\":\"abc\",\"text\":\"two\"}}\n"
	if _, err := f.WriteString(raw); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}

	mustAdd(t, store, "three", nil, false, "")

	// A write cut before its newline must not hide the entries before it.
	f, err = os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString("{\"op\":\"add\",\"entry\":"); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}

	list, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 3 {
		t.Fatalf("List length = %d, want 3: %+v", len(list), list)
	}
	found := map[string]bool{}
	for _, entry := range list {
		found[entry.Text] = true
	}
	for _, text := range []string{"one", "two", "three"} {
		if !found[text] {
			t.Errorf("missing entry %q in %+v", text, list)
		}
	}
	if found["lost"] || found["no id"] {
		t.Errorf("malformed ops changed the store: %+v", list)
	}

	if _, err := os.Stat(path); err != nil {
		t.Fatal(err)
	}
}

func TestValidation(t *testing.T) {
	store := newStore(t)

	if _, err := store.Add("", nil, false, ""); err == nil {
		t.Error("Add empty text returned no error")
	}
	if _, err := store.Add("   \n\t", nil, false, ""); err == nil {
		t.Error("Add blank text returned no error")
	}
	if _, err := store.Add(strings.Repeat("a", 4001), nil, false, ""); err == nil {
		t.Error("Add 4001-character text returned no error")
	}
	if _, err := store.Add(strings.Repeat("a", 4000), nil, false, ""); err != nil {
		t.Errorf("Add 4000-character text: %v", err)
	}

	tags := make([]string, 13)
	for i := range tags {
		tags[i] = fmt.Sprintf("tag%d", i)
	}
	if _, err := store.Add("many tags", tags, false, ""); err == nil {
		t.Error("Add 13 tags returned no error")
	}
	if _, err := store.Add(strings.Repeat("t", 41), []string{strings.Repeat("t", 41)}, false, ""); err == nil {
		t.Error("Add 41-character tag returned no error")
	}

	entry := mustAdd(t, store, "ok", []string{"a", "A", "b"}, false, "")
	if got, want := strings.Join(entry.Tags, ","), "a,b"; got != want {
		t.Errorf("Tags = %q, want %q", got, want)
	}

	if _, err := store.Update(entry.ID, "  ", nil, nil); err == nil {
		t.Error("Update blank text returned no error")
	}
}

func TestEntryCap(t *testing.T) {
	store := newStore(t)
	for i := range 500 {
		mustAdd(t, store, fmt.Sprintf("entry %d", i), nil, false, "")
	}
	if _, err := store.Add("overflow", nil, false, ""); err == nil {
		t.Fatal("Add at 500 entries returned no error")
	}
	list, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 500 {
		t.Errorf("List length = %d, want 500", len(list))
	}
}

func TestPromptOrdering(t *testing.T) {
	store := newStore(t)
	pinnedOld := mustAdd(t, store, "Pinned older", nil, true, "")
	mustAdd(t, store, "Loose older", nil, false, "")
	pinnedNew := mustAdd(t, store, "Pinned newer", nil, true, "")
	mustAdd(t, store, "Loose newer", nil, false, "")
	tagged := mustAdd(t, store, "Tagged", []string{"B", "a", "A"}, false, "")
	if !pinnedOld.CreatedAt.Before(pinnedNew.CreatedAt) {
		t.Fatalf("setup timestamps not increasing: %v, %v", pinnedOld.CreatedAt, pinnedNew.CreatedAt)
	}
	if !tagged.CreatedAt.After(pinnedNew.CreatedAt) {
		t.Fatalf("setup timestamp not newest: %v", tagged.CreatedAt)
	}

	prompt, err := store.Prompt(1000)
	if err != nil {
		t.Fatal(err)
	}
	want := "- Pinned newer\n" +
		"- Pinned older\n" +
		"- Tagged (a, b)\n" +
		"- Loose newer\n" +
		"- Loose older"
	if prompt != want {
		t.Fatalf("Prompt =\n%s\nwant:\n%s", prompt, want)
	}
}

func TestPromptSkipsOversizedEntry(t *testing.T) {
	store := newStore(t)
	mustAdd(t, store, "Short note", nil, true, "")
	mustAdd(t, store, strings.Repeat("x", 4000), nil, true, "")

	prompt, err := store.Prompt(100)
	if err != nil {
		t.Fatal(err)
	}
	want := "- Short note\n…"
	if prompt != want {
		t.Fatalf("Prompt(100) = %q, want %q", prompt, want)
	}
}

func TestPromptTruncation(t *testing.T) {
	store := newStore(t)
	mustAdd(t, store, "Pinned older", nil, true, "")
	mustAdd(t, store, "Loose older", nil, false, "")
	mustAdd(t, store, "Pinned newer", nil, true, "")
	mustAdd(t, store, "Loose newer", nil, false, "")

	prompt, err := store.Prompt(40)
	if err != nil {
		t.Fatal(err)
	}
	want := "- Pinned newer\n- Pinned older\n…"
	if prompt != want {
		t.Fatalf("Prompt(40) = %q, want %q", prompt, want)
	}
	if n := utf8.RuneCountInString(prompt); n > 40 {
		t.Errorf("Prompt(40) length = %d, want <= 40", n)
	}

	tiny, err := store.Prompt(1)
	if err != nil {
		t.Fatal(err)
	}
	if tiny != "…" {
		t.Errorf("Prompt(1) = %q, want %q", tiny, "…")
	}

	full, err := store.Prompt(0)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(full, "…") {
		t.Errorf("Prompt(0) unexpectedly truncated: %q", full)
	}
}

func TestPromptCap(t *testing.T) {
	store := newStore(t)
	for range 6 {
		mustAdd(t, store, strings.Repeat("x", 4000), nil, false, "")
	}
	prompt, err := store.Prompt(1 << 20)
	if err != nil {
		t.Fatal(err)
	}
	if n := utf8.RuneCountInString(prompt); n > 20000 {
		t.Errorf("Prompt above the cap length = %d, want <= 20000", n)
	}
	if !strings.HasSuffix(prompt, "…") {
		t.Errorf("Prompt above the cap does not end with an ellipsis")
	}
	exact, err := store.Prompt(20000)
	if err != nil {
		t.Fatal(err)
	}
	if exact != prompt {
		t.Errorf("Prompt(20000) has %d runes, capped prompt has %d",
			utf8.RuneCountInString(exact), utf8.RuneCountInString(prompt))
	}
}

func TestPromptEmpty(t *testing.T) {
	store := newStore(t)
	prompt, err := store.Prompt(100)
	if err != nil {
		t.Fatal(err)
	}
	if prompt != "" {
		t.Errorf("Prompt on empty store = %q, want empty", prompt)
	}
}

func TestTwoStoresSeeAppends(t *testing.T) {
	path := filepath.Join(t.TempDir(), "nested", "memory.jsonl")
	first := Open(path)
	second := Open(path)

	one := mustAdd(t, first, "one", nil, false, "")
	list, err := second.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].ID != one.ID {
		t.Fatalf("second store List = %+v, want the first store's entry", list)
	}

	two := mustAdd(t, second, "two", nil, false, "")
	list, err = first.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("first store List length = %d, want 2", len(list))
	}
	if list[0].ID != two.ID {
		t.Errorf("newest = %q, want %q", list[0].ID, two.ID)
	}

	if err := second.Forget(one.ID); err != nil {
		t.Fatal(err)
	}
	list, err = first.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].ID != two.ID {
		t.Fatalf("after Forget from second store, List = %+v", list)
	}

	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Errorf("file mode = %o, want 600", perm)
	}
	dir, err := os.Stat(filepath.Dir(path))
	if err != nil {
		t.Fatal(err)
	}
	if perm := dir.Mode().Perm(); perm != 0o700 {
		t.Errorf("directory mode = %o, want 700", perm)
	}
}

func TestLogLineShape(t *testing.T) {
	path := filepath.Join(t.TempDir(), "memory.jsonl")
	store := Open(path)
	entry := mustAdd(t, store, "note", []string{"x"}, false, "")

	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var op struct {
		Op    string `json:"op"`
		Entry Entry  `json:"entry"`
	}
	if err := json.Unmarshal(raw, &op); err != nil {
		t.Fatalf("log line is not JSON: %v (%q)", err, raw)
	}
	if op.Op != "add" || op.Entry.ID != entry.ID {
		t.Fatalf("log line = %+v, want add op for %s", op, entry.ID)
	}
}

func TestForgetUnknownDoesNotFailStore(t *testing.T) {
	store := newStore(t)
	if err := store.Forget("nope"); err != nil {
		t.Fatal(err)
	}
	list, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 0 {
		t.Fatalf("List length = %d, want 0", len(list))
	}
	if _, err := os.Stat(store.path); err != nil && !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
}
