package app

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/egoist/mygo"

	"pis/internal/settings"
)

// ChooseProject shows a directory picker and adds the result to recents.
// It returns a zero Workspace when the user cancels.
func (s *Service) ChooseProject(ctx context.Context) (Workspace, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent:            mygo.CallerWindow(ctx),
		Title:             "Open a project",
		ButtonLabel:       "Open",
		Directory:         true,
		CreateDirectories: true,
	})
	if err != nil || len(paths) == 0 {
		return Workspace{}, err
	}
	return s.OpenProject(paths[0])
}

// OpenProject validates and records a workspace.
func (s *Service) OpenProject(path string) (Workspace, error) {
	abs, err := normalizeDir(path)
	if err != nil {
		return Workspace{}, err
	}
	ws := Workspace{Path: abs, Name: filepath.Base(abs), LastOpened: time.Now()}
	err = s.store.Update(func(c *settings.Settings) error {
		next := c.Recents[:0]
		for _, r := range c.Recents {
			if canonicalPath(r.Path) != abs {
				next = append(next, r)
			}
		}
		next = append(next, settings.Recent{Path: abs, Name: ws.Name, LastOpened: ws.LastOpened})
		sort.SliceStable(next, func(i, j int) bool { return next[i].LastOpened.After(next[j].LastOpened) })
		if len(next) > 20 {
			next = next[:20]
		}
		c.Recents = next
		c.LastWorkspace = abs
		return nil
	})
	if err != nil {
		return Workspace{}, err
	}
	s.refreshAgentPolicy()
	s.SyncAgentSettings()
	return ws, nil
}

// RemoveRecent forgets a workspace without deleting any files. It works after
// the project folder is gone, so a stale entry can always be cleared.
func (s *Service) RemoveRecent(path string) error {
	path = strings.TrimSpace(path)
	if path == "" {
		return errors.New("empty path")
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	abs = canonicalPath(abs)
	if err := s.store.Update(func(c *settings.Settings) error {
		next := c.Recents[:0]
		for _, r := range c.Recents {
			if canonicalPath(r.Path) != abs {
				next = append(next, r)
			}
		}
		c.Recents = next
		if canonicalPath(c.LastWorkspace) == abs {
			c.LastWorkspace = ""
		}
		return nil
	}); err != nil {
		return err
	}
	s.refreshAgentPolicy()
	s.SyncAgentSettings()
	return nil
}

// SetTheme persists the appearance choice.
func (s *Service) SetTheme(theme string) error {
	t := settings.Theme(theme)
	if t != settings.ThemeSystem && t != settings.ThemeLight && t != settings.ThemeDark {
		return fmt.Errorf("unknown theme %q", theme)
	}
	if err := s.store.Update(func(c *settings.Settings) error {
		c.Theme = t
		return nil
	}); err != nil {
		return err
	}
	ApplyTheme(t)
	return nil
}

// ApplyTheme forces the app appearance. Pages follow it through
// prefers-color-scheme, so CSS needs no separate theme class.
func ApplyTheme(t settings.Theme) {
	switch t {
	case settings.ThemeLight:
		mygo.Theme.SetSource(mygo.ThemeLight)
	case settings.ThemeDark:
		mygo.Theme.SetSource(mygo.ThemeDark)
	default:
		mygo.Theme.SetSource(mygo.ThemeSystem)
	}
}

func recents(cfg settings.Settings) []Workspace {
	out := make([]Workspace, 0, len(cfg.Recents))
	seen := map[string]bool{}
	for _, r := range cfg.Recents {
		path := canonicalPath(r.Path)
		if path == "" || seen[path] {
			continue
		}
		seen[path] = true
		out = append(out, Workspace{Path: path, Name: filepath.Base(path), LastOpened: r.LastOpened})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].LastOpened.After(out[j].LastOpened) })
	return out
}

func normalizeDir(path string) (string, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return "", errors.New("empty path")
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	// macOS exposes /tmp as a symlink to /private/tmp. pi records the real
	// path in session files, so keep recents and workspace comparisons in the
	// same canonical form.
	abs = canonicalPath(abs)
	info, err := os.Stat(abs)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", fmt.Errorf("%s is not a directory", abs)
	}
	return abs, nil
}

// canonicalPath resolves symlinks. A path that no longer exists resolves
// through its parent, so a deleted project keeps the same identity.
func canonicalPath(path string) string {
	if path == "" {
		return ""
	}
	path = filepath.Clean(path)
	if resolved, err := filepath.EvalSymlinks(path); err == nil {
		return resolved
	}
	dir, base := filepath.Split(path)
	if base != "" {
		if resolved, err := filepath.EvalSymlinks(dir); err == nil {
			return filepath.Join(resolved, base)
		}
	}
	return path
}
