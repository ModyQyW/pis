package sessions

import (
	"os"
	"path/filepath"
	"testing"
)

func FuzzSessionJSONL(f *testing.F) {
	f.Add([]byte(`{"type":"session","version":3,"id":"s1","timestamp":"2026-01-01T00:00:00Z","cwd":"/tmp/ws"}` + "\n" +
		`{"type":"message","id":"m1","parentId":"","timestamp":"2026-01-01T00:00:01Z","message":{"role":"user","content":"hello"}}` + "\n"))
	f.Add([]byte(`{"type":"session","id":"cyc","cwd":"/tmp/ws"}` + "\n" +
		`{"type":"message","id":"a","parentId":"b","message":{"role":"user","content":"loop"}}` + "\n" +
		`{"type":"message","id":"b","parentId":"a","message":{"role":"assistant","content":[{"type":"text","text":"reply"}]}}` + "\n"))
	f.Add([]byte(`{"type":"message","id":"x","message":{"role":"user","content":"<skill name=\"demo\">body</skill>\nreal prompt"}}` + "\n"))
	f.Add([]byte("{bad json\n\xff\xfe\n"))
	f.Add([]byte(""))

	f.Fuzz(func(t *testing.T, data []byte) {
		if len(data) > 256<<10 {
			return
		}
		dir := t.TempDir()
		path := filepath.Join(dir, "fuzz.jsonl")
		if err := os.WriteFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = scanFile(path, "/tmp/ws", info)
		_, _ = Read(path)
	})
}
