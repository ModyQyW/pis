package agent

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCloseAndShutdownBeforeProcessStarts(t *testing.T) {
	m := NewManager(func(Event) {})

	m.sessions["starting"] = &session{}
	m.Close("starting")

	m.sessions["shutting-down"] = &session{}
	m.Shutdown()
}

type nopWriter struct{}

func (nopWriter) Write(p []byte) (int, error) { return len(p), nil }
func (nopWriter) Close() error                { return nil }

func fakeProc(done chan struct{}) *process {
	return &process{
		stdin:   nopWriter{},
		done:    done,
		pending: map[string]chan Response{},
	}
}

// A session file has one owner. Opening it again returns the live session,
// and closing the file closes every process that still uses it.
func TestLiveSessionForFileAndCloseByFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "s.jsonl")
	if err := os.WriteFile(path, []byte("{}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	m := NewManager(func(Event) {})
	defer m.coalesce.Close()
	done := make(chan struct{})
	close(done)
	for _, id := range []string{"a", "b"} {
		m.sessions[id] = &session{
			info: SessionInfo{ID: id, File: path},
			proc: fakeProc(done),
		}
	}
	live, ok := m.liveSessionForFile(path)
	if !ok || live.File != path {
		t.Fatalf("liveSessionForFile = %+v, %v", live, ok)
	}
	m.CloseByFile(path)
	if len(m.sessions) != 0 {
		t.Fatalf("sessions left after CloseByFile: %d", len(m.sessions))
	}
}
