package sessions

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestIndexPagesAndPersistsSearchText(t *testing.T) {
	base := t.TempDir()
	t.Setenv("PI_CODING_AGENT_SESSION_DIR", base)
	cwd := t.TempDir()
	dir := filepath.Join(base, EncodeWorkspace(cwd))
	now := time.Now()
	var paths []string
	for i, name := range []string{"one", "two", "three"} {
		path := writeSession(t, dir, name+".jsonl", []map[string]any{
			{"type": "session", "version": 3, "id": name, "timestamp": "2026-01-01T00:00:00Z", "cwd": cwd},
			msg("a", "", "user", "task "+name),
			msg("b", "a", "assistant", "token-"+name),
		}, cwd)
		stamp := now.Add(time.Duration(i) * time.Minute)
		if err := os.Chtimes(path, stamp, stamp); err != nil {
			t.Fatal(err)
		}
		paths = append(paths, path)
	}
	indexPath := filepath.Join(t.TempDir(), "session-index.json")
	idx := OpenIndex(indexPath)
	first, err := ListPageIndexed(idx, cwd, 0, 2, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Items) != 2 || !first.HasMore || first.Items[0].ID != "three" {
		t.Fatalf("first page = %+v", first)
	}
	second, err := ListPageIndexed(idx, cwd, 2, 2, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(second.Items) != 1 || second.HasMore || second.Items[0].ID != "one" {
		t.Fatalf("second page = %+v", second)
	}
	if err := idx.Save(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(indexPath); err != nil {
		t.Fatalf("index was not saved: %v", err)
	}
	hits, err := SearchIndexed(idx, cwd, "token-two", 5, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 || hits[0].ID != "two" {
		t.Fatalf("hits = %+v", hits)
	}
	// A rewritten session invalidates the cached entry by size and mtime.
	writeSession(t, dir, "two.jsonl", []map[string]any{
		{"type": "session", "version": 3, "id": "two", "timestamp": "2026-01-01T00:00:00Z", "cwd": cwd},
		msg("a", "", "user", "task two"),
		msg("b", "a", "assistant", "fresh-phrase"),
	}, cwd)
	if err := os.Chtimes(filepath.Join(dir, "two.jsonl"), now.Add(time.Hour), now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	hits, err = SearchIndexed(idx, cwd, "fresh-phrase", 5, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 || hits[0].ID != "two" {
		t.Fatalf("search after rewrite = %+v", hits)
	}
	if len(paths) != 3 {
		t.Fatalf("fixture paths = %v", paths)
	}
}

func TestSearchReadBudgetBoundsColdReads(t *testing.T) {
	base := t.TempDir()
	t.Setenv("PI_CODING_AGENT_SESSION_DIR", base)
	cwd := t.TempDir()
	dir := filepath.Join(base, EncodeWorkspace(cwd))
	now := time.Now()
	for i, name := range []string{"one", "two"} {
		path := writeSession(t, dir, name+".jsonl", []map[string]any{
			{"type": "session", "version": 3, "id": name, "timestamp": "2026-01-01T00:00:00Z", "cwd": cwd},
			msg("a", "", "user", "task "+name),
			msg("b", "a", "assistant", "token-"+name),
		}, cwd)
		stamp := now.Add(time.Duration(i) * time.Minute)
		if err := os.Chtimes(path, stamp, stamp); err != nil {
			t.Fatal(err)
		}
	}
	// A zero read budget still uses cached summaries but cannot read session
	// text, so a query only in message text finds nothing.
	hits, err := searchIndexed(OpenIndex(""), cwd, "token-two", 5, false, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 0 {
		t.Fatalf("budgeted cold search read text: %+v", hits)
	}
	hits, err = SearchIndexed(OpenIndex(""), cwd, "token-two", 5, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 || hits[0].ID != "two" {
		t.Fatalf("unbudgeted search = %+v", hits)
	}
}
