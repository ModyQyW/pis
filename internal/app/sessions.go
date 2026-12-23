package app

import (
	"context"
	"errors"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/egoist/mygo"

	"pis/internal/agent"
	"pis/internal/sessions"
)

// SessionsService exposes pi's session files for display and management.
// Explicit user actions can write session copies, archives, or imports;
// deletion goes through the system trash.
type SessionsService struct {
	agent   *agent.Manager
	trusted func(cwd string) bool
	known   func(cwd string) bool
	dataDir string
	index   *sessions.Index

	mu              sync.Mutex
	schedules       []Schedule
	schedulesLoaded bool
	attempts        map[string]int
	stopCancel      context.CancelFunc
	schedDone       chan struct{}
}

// NewSessions creates the session service. trusted reports whether a project
// may use its own sessionDir; known reports whether a workspace is open in
// PiS. nil skips the corresponding check. dataDir stores saved schedules.
func NewSessions(
	mgr *agent.Manager,
	trusted func(cwd string) bool,
	known func(cwd string) bool,
	dataDir string,
) *SessionsService {
	var idx *sessions.Index
	if dataDir != "" {
		idx = sessions.OpenIndex(filepath.Join(dataDir, "session-index.json"))
	} else {
		idx = sessions.OpenIndex("")
	}
	return &SessionsService{agent: mgr, trusted: trusted, known: known, dataDir: dataDir, index: idx}
}

func (s *SessionsService) allowProject(cwd string) bool {
	return s.trusted != nil && s.trusted(cwd)
}

// agentDirs returns every agent directory whose session files stay usable
// while open, including the default directory and all named profiles.
func (s *SessionsService) agentDirs() []string {
	captureBaseAgentDir()
	var dirs []string
	if baseAgentDirSet {
		if baseAgentDir != "" {
			dirs = append(dirs, baseAgentDir)
		}
	} else if home, err := os.UserHomeDir(); err == nil {
		dirs = append(dirs, filepath.Join(home, ".pi", "agent"))
	}
	if s.dataDir != "" {
		entries, err := os.ReadDir(filepath.Join(s.dataDir, "profiles"))
		if err == nil {
			for _, entry := range entries {
				if entry.IsDir() {
					dirs = append(dirs, filepath.Join(s.dataDir, "profiles", entry.Name(), "agent"))
				}
			}
		}
	}
	return dirs
}

func (s *SessionsService) allowedPath(path string) bool {
	return sessions.AllowedPathWithAgentDirs(path, s.trusted, s.agentDirs())
}

// List returns recent sessions for a workspace.
func (s *SessionsService) List(workspace string, limit int) ([]sessions.Summary, error) {
	if strings.TrimSpace(workspace) == "" {
		return nil, errors.New("empty workspace")
	}
	page, err := sessions.ListPageIndexed(s.index, workspace, 0, limit, s.allowProject(workspace))
	if err != nil {
		return nil, err
	}
	if err := s.index.Save(); err != nil {
		log.Printf("pis: save session index: %v", err)
	}
	return page.Items, nil
}

// ListPage returns one page of recent sessions and reports whether more exist.
func (s *SessionsService) ListPage(workspace string, offset, limit int) (sessions.Page, error) {
	if strings.TrimSpace(workspace) == "" {
		return sessions.Page{}, errors.New("empty workspace")
	}
	page, err := sessions.ListPageIndexed(s.index, workspace, offset, limit, s.allowProject(workspace))
	if err != nil {
		return sessions.Page{}, err
	}
	if err := s.index.Save(); err != nil {
		log.Printf("pis: save session index: %v", err)
	}
	return page, nil
}

// Search returns session text matches for the command palette. It uses the
// persistent session index instead of rescanning each session on every query.
func (s *SessionsService) Search(workspace, query string, limit int) ([]sessions.SearchHit, error) {
	if strings.TrimSpace(workspace) == "" {
		return nil, errors.New("empty workspace")
	}
	return sessions.SearchIndexed(s.index, workspace, query, limit, s.allowProject(workspace))
}

// Read returns the fast display transcript for a session file.
func (s *SessionsService) Read(path string) (sessions.Transcript, error) {
	if !s.allowedPath(path) {
		return sessions.Transcript{}, errors.New("not a pi session file")
	}
	return sessions.Read(path)
}

// ReadAt returns the active branch ending at a specific leaf.
func (s *SessionsService) ReadAt(path, leafID string) (sessions.Transcript, error) {
	if !s.allowedPath(path) {
		return sessions.Transcript{}, errors.New("not a pi session file")
	}
	return sessions.ReadAt(path, leafID)
}

// Summary returns one session's sidebar metadata.
func (s *SessionsService) Summary(path string) (sessions.Summary, error) {
	if !s.allowedPath(path) {
		return sessions.Summary{}, errors.New("not a pi session file")
	}
	return sessions.ReadSummary(path)
}

// Delete closes a live process for the file, then moves it to the trash.
func (s *SessionsService) Delete(path string) error {
	if !s.allowedPath(path) {
		return errors.New("not a pi session file")
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	if s.agent != nil {
		s.agent.CloseByFile(abs)
	}
	return mygo.Shell.TrashItem(abs)
}

// Reveal shows a session file in the file manager.
func (s *SessionsService) Reveal(path string) error {
	if !s.allowedPath(path) {
		return errors.New("not a pi session file")
	}
	if _, err := os.Stat(path); err != nil {
		return err
	}
	return mygo.Shell.OpenPath(filepath.Dir(path))
}

// ExportHtml asks pi to export a session, returning the output path.
func (s *SessionsService) ExportHtml(ctx context.Context, path string) (string, error) {
	if !s.allowedPath(path) {
		return "", errors.New("not a pi session file")
	}
	if s.agent == nil {
		return "", errors.New("agent is not available")
	}
	return s.agent.ExportHtml(ctx, path)
}
