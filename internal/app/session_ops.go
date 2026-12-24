package app

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/egoist/mygo"

	"pis/internal/agent"
	"pis/internal/sessions"
)

// Schedule is one prompt that PiS sends when its session is open at due time.
type Schedule struct {
	ID          string    `json:"id"`
	SessionFile string    `json:"sessionFile"`
	Workspace   string    `json:"workspace"`
	Message     string    `json:"message"`
	DueAt       time.Time `json:"dueAt"`
}

func newScheduleID() string {
	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err != nil {
		return hex.EncodeToString([]byte(time.Now().Format("150405.000")))
	}
	return hex.EncodeToString(buf)
}

func (s *SessionsService) schedulesPath() string {
	return filepath.Join(s.dataDir, "schedules.json")
}

func (s *SessionsService) loadSchedulesLocked() error {
	if s.schedulesLoaded {
		return nil
	}
	path := s.schedulesPath()
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		s.schedulesLoaded = true
		s.attempts = map[string]int{}
		return nil
	}
	if err != nil {
		return err
	}
	var list []Schedule
	if err := json.Unmarshal(data, &list); err != nil {
		backup := fmt.Sprintf("%s.corrupt-%d", path, time.Now().UnixNano())
		if rerr := os.Rename(path, backup); rerr != nil && !errors.Is(rerr, os.ErrNotExist) {
			return rerr
		}
		s.schedules = nil
		s.schedulesLoaded = true
		s.attempts = map[string]int{}
		return nil
	}
	s.schedules = list
	s.schedulesLoaded = true
	s.attempts = map[string]int{}
	return nil
}

func (s *SessionsService) persistSchedulesLocked() error {
	if s.dataDir == "" {
		return errors.New("data directory is not available")
	}
	if err := os.MkdirAll(s.dataDir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(s.schedules, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(s.dataDir, ".schedules-*.json")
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
	return os.Rename(name, s.schedulesPath())
}

// Schedules returns saved schedules sorted by due time.
func (s *SessionsService) Schedules() []Schedule {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.loadSchedulesLocked(); err != nil {
		return []Schedule{}
	}
	out := append([]Schedule(nil), s.schedules...)
	sort.Slice(out, func(i, j int) bool { return out[i].DueAt.Before(out[j].DueAt) })
	return out
}

// AddSchedule stores a prompt for a session at a future time. The prompt runs
// after the session is open; a closed session waits until it opens again.
func (s *SessionsService) AddSchedule(sessionFile, workspace, message, dueAt string) (Schedule, error) {
	sessionFile = strings.TrimSpace(sessionFile)
	if !s.allowedPath(sessionFile) {
		return Schedule{}, errors.New("not a pi session file")
	}
	if info, err := os.Stat(sessionFile); err != nil || info.IsDir() {
		return Schedule{}, errors.New("session file not found")
	}
	cwd := strings.TrimSpace(workspace)
	if cwd == "" {
		sum, err := sessions.ReadSummary(sessionFile)
		if err != nil || strings.TrimSpace(sum.Cwd) == "" {
			return Schedule{}, errors.New("session file has no workspace")
		}
		cwd = strings.TrimSpace(sum.Cwd)
	}
	if err := s.requireWorkspace(cwd); err != nil {
		return Schedule{}, err
	}
	message = strings.TrimSpace(message)
	if message == "" {
		return Schedule{}, errors.New("empty prompt")
	}
	if len(message) > 4000 {
		return Schedule{}, errors.New("prompt is too long")
	}
	due, err := time.Parse(time.RFC3339, strings.TrimSpace(dueAt))
	if err != nil {
		return Schedule{}, errors.New("due time must be an RFC 3339 timestamp")
	}
	if !due.After(time.Now()) {
		return Schedule{}, errors.New("due time must be in the future")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.loadSchedulesLocked(); err != nil {
		return Schedule{}, err
	}
	item := Schedule{ID: newScheduleID(), SessionFile: sessionFile, Workspace: cwd, Message: message, DueAt: due}
	s.schedules = append(s.schedules, item)
	if err := s.persistSchedulesLocked(); err != nil {
		s.schedules = s.schedules[:len(s.schedules)-1]
		return Schedule{}, err
	}
	return item, nil
}

// CancelSchedule removes a saved schedule.
func (s *SessionsService) CancelSchedule(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.loadSchedulesLocked(); err != nil {
		return err
	}
	previous := s.schedules
	next := make([]Schedule, 0, len(s.schedules))
	found := false
	for _, item := range s.schedules {
		if item.ID == id {
			found = true
			continue
		}
		next = append(next, item)
	}
	if !found {
		return errors.New("schedule not found")
	}
	s.schedules = next
	if err := s.persistSchedulesLocked(); err != nil {
		s.schedules = previous
		return err
	}
	delete(s.attempts, id)
	return nil
}

// StartScheduler starts the background loop that sends due prompts.
func StartScheduler(s *SessionsService) { s.startScheduler() }

func (s *SessionsService) startScheduler() {
	s.mu.Lock()
	if s.stopCancel != nil {
		s.mu.Unlock()
		return
	}
	prevDone := s.schedDone
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	s.stopCancel = cancel
	s.schedDone = done
	s.mu.Unlock()
	go func() {
		defer close(done)
		if prevDone != nil {
			select {
			case <-prevDone:
			case <-ctx.Done():
				return
			}
		}
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.runDueSchedulesWithContext(ctx)
			}
		}
	}()
}

// ShutdownSessions stops the scheduler loop.
func ShutdownSessions(s *SessionsService) { s.shutdown() }

func (s *SessionsService) shutdown() {
	s.mu.Lock()
	if s.stopCancel != nil {
		s.stopCancel()
		s.stopCancel = nil
	}
	s.mu.Unlock()
}

func (s *SessionsService) runDueSchedules() {
	s.runDueSchedulesWithContext(context.Background())
}

func (s *SessionsService) runDueSchedulesWithContext(parent context.Context) {
	now := time.Now()
	s.mu.Lock()
	if err := s.loadSchedulesLocked(); err != nil {
		s.mu.Unlock()
		return
	}
	var due []Schedule
	for _, item := range s.schedules {
		if !item.DueAt.After(now) {
			due = append(due, item)
		}
	}
	s.mu.Unlock()
	if len(due) == 0 || s.agent == nil {
		return
	}
	for _, item := range due {
		if parent.Err() != nil {
			return
		}
		live, err := agent.LiveSessionByFile(s.agent, item.SessionFile)
		if err != nil || live.Streaming || live.Compacting {
			continue
		}
		ctx, cancel := context.WithTimeout(parent, 30*time.Second)
		_, err = s.agent.Prompt(ctx, agent.PromptRequest{SessionID: live.ID, Message: item.Message})
		cancel()
		s.mu.Lock()
		if err == nil {
			s.removeScheduleLocked(item.ID)
		} else if parent.Err() == nil {
			s.attempts[item.ID]++
			if s.attempts[item.ID] >= 3 {
				s.removeScheduleLocked(item.ID)
			}
		}
		s.mu.Unlock()
	}
}

// removeScheduleLocked removes a due schedule from memory before it attempts
// to persist, so a failed write cannot send the same prompt again on each tick.
func (s *SessionsService) removeScheduleLocked(id string) {
	next := make([]Schedule, 0, len(s.schedules))
	for _, item := range s.schedules {
		if item.ID != id {
			next = append(next, item)
		}
	}
	s.schedules = next
	delete(s.attempts, id)
	if err := s.persistSchedulesLocked(); err != nil {
		log.Printf("pis: persist schedules: %v", err)
	}
}

// Pack writes a session file to a tar.gz archive chosen in a save dialog.
func (s *SessionsService) Pack(path string) (string, error) {
	if !s.allowedPath(path) {
		return "", errors.New("not a pi session file")
	}
	chosen, err := mygo.Dialog.Save(mygo.SaveDialogOptions{
		Title:       "Pack session",
		DefaultPath: "session.tar.gz",
		Filters:     []mygo.FileFilter{{Name: "Session archive", Extensions: []string{"tar.gz", "tgz"}}},
	})
	if err != nil || chosen == "" {
		return "", err
	}
	dest := chosen
	if !strings.HasSuffix(strings.ToLower(dest), ".tar.gz") && !strings.HasSuffix(strings.ToLower(dest), ".tgz") {
		dest += ".tar.gz"
	}
	if err := sessions.Pack(path, dest); err != nil {
		return "", err
	}
	return dest, nil
}

// Unpack installs a packed session into the session directory for cwd. The
// archive always comes from a file dialog.
func (s *SessionsService) Unpack(cwd string) (string, error) {
	if err := s.requireWorkspace(cwd); err != nil {
		return "", err
	}
	archive, err := pickFile("Unpack session", []string{"tar.gz", "tgz"})
	if err != nil || archive == "" {
		return "", err
	}
	return sessions.Unpack(archive, cwd, s.allowProject(cwd))
}

// Import converts a session from another agent into pi's format. The source
// always comes from a file dialog.
func (s *SessionsService) Import(cwd string) (string, error) {
	if err := s.requireWorkspace(cwd); err != nil {
		return "", err
	}
	source, err := pickFile("Import session", []string{"jsonl", "json"})
	if err != nil || source == "" {
		return "", err
	}
	return sessions.Import("", source, cwd, s.allowProject(cwd))
}

// Redact writes a copy of a session with secrets and email addresses masked.
// The destination always comes from a save dialog.
func (s *SessionsService) Redact(path string) (string, error) {
	if !s.allowedPath(path) {
		return "", errors.New("not a pi session file")
	}
	base := strings.TrimSuffix(filepath.Base(path), ".jsonl") + ".redacted.jsonl"
	dest, err := mygo.Dialog.Save(mygo.SaveDialogOptions{
		Title:       "Save redacted session",
		DefaultPath: base,
		Filters:     []mygo.FileFilter{{Name: "Session file", Extensions: []string{"jsonl"}}},
	})
	if err != nil || dest == "" {
		return "", err
	}
	return sessions.Redact(path, dest)
}

// Collect moves old sessions for a known workspace into the archive folder.
func (s *SessionsService) Collect(workspace string, olderDays int) ([]string, error) {
	if err := s.requireWorkspace(workspace); err != nil {
		return nil, err
	}
	if olderDays < 1 {
		olderDays = 30
	}
	if olderDays > 3650 {
		olderDays = 3650
	}
	cutoff := time.Now().AddDate(0, 0, -olderDays)
	isOpen := func(path string) bool {
		return s.agent != nil && agent.IsFileOpen(s.agent, path)
	}
	return sessions.Collect(workspace, cutoff, 5, s.allowProject(workspace), isOpen)
}

func (s *SessionsService) requireWorkspace(cwd string) error {
	if strings.TrimSpace(cwd) == "" {
		return errors.New("empty workspace")
	}
	if s.known != nil && !s.known(cwd) {
		return errors.New("workspace is not open in PiS")
	}
	info, err := os.Stat(cwd)
	if err != nil || !info.IsDir() {
		return errors.New("workspace is not a directory")
	}
	return nil
}

func pickFile(title string, extensions []string) (string, error) {
	filters := []mygo.FileFilter{}
	if len(extensions) > 0 {
		filters = append(filters, mygo.FileFilter{Name: title, Extensions: extensions})
	}
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Title: title, Filters: filters})
	if err != nil || len(paths) == 0 {
		return "", err
	}
	return paths[0], nil
}
