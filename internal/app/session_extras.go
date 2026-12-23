package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"pis/internal/gitx"
	"pis/internal/sessions"
)

type pinFile struct {
	Paths []string `json:"paths"`
}

var branchName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$`)

func (s *SessionsService) pinsPath() string {
	return filepath.Join(s.dataDir, "session-pins.json")
}

func (s *SessionsService) readPins() ([]string, error) {
	data, err := os.ReadFile(s.pinsPath())
	if errors.Is(err, os.ErrNotExist) {
		return []string{}, nil
	}
	if err != nil {
		return nil, err
	}
	var file pinFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, err
	}
	out := make([]string, 0, len(file.Paths))
	for _, path := range file.Paths {
		if strings.TrimSpace(path) == "" {
			continue
		}
		if _, err := os.Stat(path); err != nil {
			continue
		}
		out = append(out, path)
	}
	return out, nil
}

func (s *SessionsService) writePins(paths []string) error {
	sort.Strings(paths)
	paths = uniqueStrings(paths)
	if err := os.MkdirAll(s.dataDir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(pinFile{Paths: paths}, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	path := s.pinsPath()
	tmp, err := os.CreateTemp(s.dataDir, ".pins-*.json")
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
	return os.Rename(name, path)
}

func uniqueStrings(in []string) []string {
	out := make([]string, 0, len(in))
	for _, item := range in {
		if item == "" || (len(out) > 0 && out[len(out)-1] == item) {
			continue
		}
		out = append(out, item)
	}
	return out
}

// Pinned returns the pinned session paths that still exist.
func (s *SessionsService) Pinned() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	paths, err := s.readPins()
	if err != nil {
		return []string{}
	}
	return paths
}

// SetPinned adds or removes one session path from the pinned list.
func (s *SessionsService) SetPinned(path string, pinned bool) error {
	if !s.allowedPath(path) {
		return errors.New("not a pi session file")
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	if _, err := os.Stat(abs); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	paths, err := s.readPins()
	if err != nil {
		return err
	}
	out := make([]string, 0, len(paths)+1)
	found := false
	for _, item := range paths {
		if item == abs {
			found = true
			if pinned {
				out = append(out, item)
			}
			continue
		}
		out = append(out, item)
	}
	if pinned && !found {
		out = append(out, abs)
	}
	return s.writePins(out)
}

// MoveResult identifies the new worktree and the session copy in it.
type MoveResult struct {
	Worktree string `json:"worktree"`
	Branch   string `json:"branch"`
	Session  string `json:"session"`
}

// MoveToWorktree creates a new branch and worktree, copies uncommitted and
// untracked changes, and prepares a session copy there. The original working
// tree, session, and live process stay open until the caller opens the copy.
func (s *SessionsService) MoveToWorktree(
	ctx context.Context,
	sessionPath, workspace, branch, path string,
) (MoveResult, error) {
	if !s.allowedPath(sessionPath) {
		return MoveResult{}, errors.New("not a pi session file")
	}
	if err := s.requireWorkspace(workspace); err != nil {
		return MoveResult{}, err
	}
	abs, err := filepath.Abs(workspace)
	if err != nil {
		return MoveResult{}, err
	}
	branch = strings.TrimSpace(branch)
	if !branchName.MatchString(branch) || strings.Contains(branch, "..") || strings.HasSuffix(branch, "/") {
		return MoveResult{}, errors.New("invalid branch name")
	}
	target := strings.TrimSpace(path)
	if target == "" {
		target = filepath.Join(filepath.Dir(abs), filepath.Base(abs)+"-"+strings.ReplaceAll(branch, "/", "-"))
	}
	target, err = filepath.Abs(target)
	if err != nil {
		return MoveResult{}, err
	}
	if _, err := os.Stat(target); err == nil {
		return MoveResult{}, errors.New("the worktree path already exists")
	}
	git := gitx.New()
	if err := git.AddWorktree(ctx, abs, target, branch, true); err != nil {
		return MoveResult{}, fmt.Errorf("create worktree: %w", err)
	}
	cleanup := func() {
		_ = git.RemoveWorktree(context.Background(), abs, target, true)
		_ = gitx.DeleteBranch(context.Background(), abs, branch)
	}
	if err := gitx.CopyWorkingChanges(ctx, abs, target); err != nil {
		cleanup()
		return MoveResult{}, err
	}
	copied, err := sessions.CloneToWorkspace(sessionPath, target, s.allowProject(target))
	if err != nil {
		cleanup()
		return MoveResult{}, fmt.Errorf("clone session: %w", err)
	}
	return MoveResult{Worktree: target, Branch: branch, Session: copied}, nil
}
