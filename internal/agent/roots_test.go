package agent

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestMergeRootsDropsMainDuplicatesAndMissing(t *testing.T) {
	root := t.TempDir()
	main := filepath.Join(root, "main")
	extra := filepath.Join(root, "extra")
	for _, dir := range []string{main, extra} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	missing := filepath.Join(root, "missing")
	got := mergeRoots(main, []string{main, extra, extra, missing, ""}, []string{extra})
	if len(got) != 1 {
		t.Fatalf("roots = %v", got)
	}
	want, _ := filepath.EvalSymlinks(extra)
	if got[0] != want {
		t.Fatalf("root = %q, want %q", got[0], want)
	}
	path := filepath.Join(t.TempDir(), "roots.json")
	if err := writeRootsFile(path, got); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var decoded []string
	if err := json.Unmarshal(data, &decoded); err != nil || len(decoded) != 1 || decoded[0] != want {
		t.Fatalf("roots file = %s err=%v", data, err)
	}
}
