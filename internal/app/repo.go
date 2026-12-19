package app

import (
	"context"
	"errors"
	"path/filepath"
	"strings"

	"github.com/egoist/mygo"

	"pis/internal/agent"
	"pis/internal/piconf"
	"pis/internal/sessions"
	"pis/internal/settings"
)

// resolvedSettings merges user settings with a workspace repository config
// and records the resolved page locale.
func (s *Service) resolvedSettings(workspace string, trusted bool) settings.ResolvedSettings {
	out := settings.ResolveRepo(s.store.Snapshot(), workspace, trusted)
	out.Locale = ResolveLocale(out.Settings.Language)
	return out
}

// applyResolvedLanguage updates the native shell and menu when the effective
// language changes.
func applyResolvedLanguage(language string) {
	activeLanguageMu.RLock()
	previous := activeLanguage
	activeLanguageMu.RUnlock()
	if previous == language {
		return
	}
	ApplyLanguage(language)
	if menuRefresh != nil {
		menuRefresh()
	}
}

// EffectiveSettings returns user settings merged with the repository config
// for workspace and records which source supplied each overridable field.
func (s *Service) EffectiveSettings(workspace string) settings.ResolvedSettings {
	ws := strings.TrimSpace(workspace)
	trusted := false
	abs := ""
	if ws != "" {
		if normalized, err := normalizeDir(ws); err == nil {
			abs = normalized
		} else {
			abs = canonicalPath(ws)
		}
		trusted = workspaceTrusted(s.store.Snapshot(), abs)
	}
	out := s.resolvedSettings(abs, trusted)
	applyResolvedLanguage(out.Settings.Language)
	return out
}

// SetRepoConfig validates and saves a repository config, then returns the
// merged result. It writes only after an explicit user action.
func (s *Service) SetRepoConfig(workspace string, cfg settings.RepoConfig) (settings.ResolvedSettings, error) {
	abs, err := normalizeDir(workspace)
	if err != nil {
		return settings.ResolvedSettings{}, err
	}
	if _, err := settings.SaveRepo(abs, cfg); err != nil {
		return settings.ResolvedSettings{}, err
	}
	out := s.resolvedSettings(abs, workspaceTrusted(s.store.Snapshot(), abs))
	applyResolvedLanguage(out.Settings.Language)
	return out, nil
}

// ChooseWorkspaceRoot shows a directory picker for an extra workspace root.
func (s *Service) ChooseWorkspaceRoot(ctx context.Context) (string, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent:      mygo.CallerWindow(ctx),
		Title:       "Add a workspace root",
		ButtonLabel: "Add root",
		Directory:   true,
	})
	if err != nil || len(paths) == 0 {
		return "", err
	}
	abs, err := normalizeDir(paths[0])
	if err != nil {
		return "", err
	}
	return abs, nil
}

// SetWorkspaceRoots stores extra roots in the repository config. A typed
// relative path resolves from the workspace. When an open non-sandboxed
// session id in this workspace is given and the project is trusted, its live
// roots file changes at once; a sandboxed session keeps its start boundary.
func (s *Service) SetWorkspaceRoots(workspace string, roots []string, sessionID string) ([]string, error) {
	abs, err := normalizeDir(workspace)
	if err != nil {
		return nil, err
	}
	repo, _, err := settings.LoadRepo(abs)
	if err != nil {
		return nil, err
	}
	cleaned := make([]string, 0, len(roots))
	for _, root := range roots {
		root = strings.TrimSpace(root)
		if root == "" {
			continue
		}
		if !filepath.IsAbs(root) {
			root = filepath.Join(abs, root)
		}
		normalized, err := normalizeDir(root)
		if err != nil {
			return nil, err
		}
		cleaned = append(cleaned, normalized)
	}
	repo.ExtraRoots = cleaned
	var live *agent.SessionInfo
	sessionID = strings.TrimSpace(sessionID)
	if sessionID != "" && s.agent != nil {
		info := s.agent.Info(sessionID)
		if info.ID != "" {
			if canonicalPath(info.Cwd) != abs {
				return nil, errors.New("session is not in this workspace")
			}
			live = &info
		}
	}
	if _, err := settings.SaveRepo(abs, repo); err != nil {
		return nil, err
	}
	resolved := settings.ResolveRoots(abs, repo.ExtraRoots)
	if live != nil {
		trusted := workspaceTrusted(s.store.Snapshot(), abs)
		if trusted && !live.Sandboxed {
			if _, err := agent.SetSessionRoots(s.agent, sessionID, resolved); err != nil &&
				!errors.Is(err, agent.ErrNoSession) {
				return nil, err
			}
		}
	}
	return resolved, nil
}

// RemoveWorkspaceRoot removes one root and updates the repository config.
func (s *Service) RemoveWorkspaceRoot(workspace, root, sessionID string) ([]string, error) {
	base, err := normalizeDir(workspace)
	if err != nil {
		return nil, err
	}
	repo, _, err := settings.LoadRepo(base)
	if err != nil {
		return nil, err
	}
	candidate := strings.TrimSpace(root)
	if candidate != "" && !filepath.IsAbs(candidate) {
		candidate = filepath.Join(base, candidate)
	}
	target, err := normalizeDir(candidate)
	if err != nil {
		target = filepath.Clean(candidate)
	}
	next := make([]string, 0, len(repo.ExtraRoots))
	for _, item := range repo.ExtraRoots {
		abs := item
		if !filepath.IsAbs(abs) {
			abs = filepath.Join(base, abs)
		}
		if normalized, err := normalizeDir(abs); err == nil {
			if normalized == target {
				continue
			}
		} else if filepath.Clean(abs) == target {
			continue
		}
		next = append(next, item)
	}
	return s.SetWorkspaceRoots(base, next, sessionID)
}

// DisableGuardPackage marks one conflicting pi package inactive in pi
// settings. The package stays installed. The user picks the package in the
// conflict warning.
func (s *Service) DisableGuardPackage(workspace, source string) error {
	cfg := s.store.Snapshot()
	ws := strings.TrimSpace(workspace)
	if ws == "" {
		ws = cfg.LastWorkspace
	}
	abs := canonicalPath(ws)
	if _, err := piconf.DisablePackage(sessions.AgentDir(), abs, workspaceTrusted(cfg, abs), source); err != nil {
		return err
	}
	s.refreshAgentPolicy()
	s.SyncAgentSettings()
	return nil
}
