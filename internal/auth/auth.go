// Package auth runs pi's own login command in a pty. Output stays in memory
// and is never logged or persisted by the app.
package auth

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/creack/pty"

	"pis/internal/shellpath"
)

// Info identifies a running login terminal.
type Info struct {
	ID       string `json:"id"`
	Provider string `json:"provider"`
}

// Output is a chunk of terminal output.
type Output struct {
	ID   string `json:"id"`
	Data string `json:"data"`
}

// Exit reports that the login process ended.
type Exit struct {
	ID   string `json:"id"`
	Code int    `json:"code"`
	Err  string `json:"error,omitempty"`
}

type session struct {
	id       string
	provider string
	cmd      *exec.Cmd
	ptmx     *os.File
	writeMu  sync.Mutex
	done     chan struct{}
	readDone chan struct{}
	once     sync.Once
}

// Manager owns at most one login terminal at a time.
type Manager struct {
	mu       sync.Mutex
	active   *session
	exec     func() string
	emit     func(Output)
	emitExit func(Exit)
}

// New creates a login manager. exec resolves the pi executable.
func New(executable func() string, emit func(Output), emitExit func(Exit)) *Manager {
	return &Manager{exec: executable, emit: emit, emitExit: emitExit}
}

var providerRE = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)

// Start launches `pi auth login <provider>` (account) or with --api-key.
func (m *Manager) Start(provider string, apiKey bool) (Info, error) {
	shellpath.Apply()
	provider = strings.TrimSpace(provider)
	if !providerRE.MatchString(provider) || strings.Contains(provider, "..") {
		return Info{}, errors.New("provider must be a simple id such as anthropic or openai")
	}
	exe := m.exec()
	if exe == "" {
		return Info{}, errors.New("pi was not found")
	}
	m.mu.Lock()
	busy := m.active != nil
	m.mu.Unlock()
	if busy {
		return Info{}, errors.New("a login terminal is already open")
	}
	args := []string{"auth", "login", provider}
	if apiKey {
		args = append(args, "--api-key")
	}
	cmd := exec.Command(exe, args...)
	cmd.Env = append(os.Environ(),
		"TERM=xterm-256color",
		"COLORTERM=truecolor",
		"PIS=1",
	)
	ptmx, err := pty.Start(cmd)
	if err != nil {
		return Info{}, fmt.Errorf("start pi auth: %w", err)
	}
	id := fmt.Sprintf("login-%d", time.Now().UnixNano())
	s := &session{
		id: id, provider: provider, cmd: cmd, ptmx: ptmx,
		done: make(chan struct{}), readDone: make(chan struct{}),
	}

	m.mu.Lock()
	if m.active != nil {
		m.mu.Unlock()
		ptmx.Close()
		_ = cmd.Process.Kill()
		// No reader owns this child, so reap it here instead of leaving a zombie.
		go func() { _ = cmd.Wait() }()
		return Info{}, errors.New("a login terminal is already open")
	}
	m.active = s
	m.mu.Unlock()

	go m.read(s)
	go m.wait(s)
	return Info{ID: id, Provider: provider}, nil
}

func (m *Manager) read(s *session) {
	defer close(s.readDone)
	buf := make([]byte, 4096)
	var carry []byte
	for {
		n, err := s.ptmx.Read(buf)
		if n > 0 {
			complete, rest := splitCompleteUTF8(append(carry, buf[:n]...))
			carry = append([]byte(nil), rest...)
			if len(complete) > 0 {
				m.emit(Output{ID: s.id, Data: string(complete)})
			}
		}
		if err != nil {
			if len(carry) > 0 {
				m.emit(Output{ID: s.id, Data: string(carry)})
			}
			return
		}
	}
}

// splitCompleteUTF8 returns the complete prefix of b and an incomplete
// trailing UTF-8 sequence. The sequence waits for the next read, so a chunk
// boundary cannot create a replacement character in the renderer.
func splitCompleteUTF8(b []byte) (complete, rest []byte) {
	for i := len(b) - 1; i >= 0 && i >= len(b)-utf8.UTFMax; i-- {
		if !utf8.RuneStart(b[i]) {
			continue
		}
		if utf8.FullRune(b[i:]) {
			return b, nil
		}
		return b[:i], b[i:]
	}
	return b, nil
}

func (m *Manager) wait(s *session) {
	err := s.cmd.Wait()
	code := 0
	msg := ""
	if err != nil {
		msg = err.Error()
		if exit, ok := err.(*exec.ExitError); ok {
			code = exit.ExitCode()
		}
	}
	s.once.Do(func() {
		// The child can exit while the pty still has the final bytes buffered.
		// Let the reader drain them before closing the descriptor and telling
		// the UI that the login ended.
		t := time.NewTimer(2 * time.Second)
		select {
		case <-s.readDone:
			t.Stop()
		case <-t.C:
		}
		close(s.done)
		m.mu.Lock()
		if m.active == s {
			m.active = nil
		}
		m.mu.Unlock()
		_ = s.ptmx.Close()
		m.emitExit(Exit{ID: s.id, Code: code, Err: msg})
	})
}

// Write sends terminal input.
func (m *Manager) Write(id, data string) error {
	m.mu.Lock()
	s := m.active
	m.mu.Unlock()
	if s == nil || s.id != id {
		return errors.New("login terminal not found")
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	_, err := io.WriteString(s.ptmx, data)
	return err
}

// Resize changes the terminal size.
func (m *Manager) Resize(id string, cols, rows int) error {
	m.mu.Lock()
	s := m.active
	m.mu.Unlock()
	if s == nil || s.id != id {
		return errors.New("login terminal not found")
	}
	if cols <= 0 || rows <= 0 {
		return nil
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return pty.Setsize(s.ptmx, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
}

// Cancel interrupts the login and kills it if it does not exit.
func (m *Manager) Cancel(id string) error {
	m.mu.Lock()
	s := m.active
	m.mu.Unlock()
	if s == nil || s.id != id {
		return nil
	}
	s.writeMu.Lock()
	_, _ = s.ptmx.Write([]byte{3})
	s.writeMu.Unlock()
	go func() {
		t := time.NewTimer(2 * time.Second)
		select {
		case <-s.done:
			t.Stop()
		case <-t.C:
			_ = s.cmd.Process.Kill()
		}
	}()
	return nil
}

// Shutdown stops a login left open when the app quits.
func (m *Manager) Shutdown() {
	m.mu.Lock()
	s := m.active
	m.active = nil
	m.mu.Unlock()
	if s != nil {
		_ = s.cmd.Process.Kill()
		s.writeMu.Lock()
		_ = s.ptmx.Close()
		s.writeMu.Unlock()
		t := time.NewTimer(2 * time.Second)
		select {
		case <-s.done:
			t.Stop()
		case <-t.C:
		}
	}
}
