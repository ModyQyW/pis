package app

import (
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"pis/internal/settings"
)

var (
	baseAgentDirOnce sync.Once
	baseAgentDir     string
	baseAgentDirSet  bool
)

func captureBaseAgentDir() {
	baseAgentDirOnce.Do(func() {
		baseAgentDir, baseAgentDirSet = os.LookupEnv("PI_CODING_AGENT_DIR")
	})
}

// ApplyProfileDir points pi at the agent directory of a named profile. An
// empty profile restores the environment that existed at first use.
func ApplyProfileDir(dataDir, profile string) error {
	captureBaseAgentDir()
	if !settings.ValidProfileName(profile) {
		return errors.New("invalid profile name")
	}
	if profile == "" {
		if baseAgentDirSet {
			return os.Setenv("PI_CODING_AGENT_DIR", baseAgentDir)
		}
		return os.Unsetenv("PI_CODING_AGENT_DIR")
	}
	dir := filepath.Join(dataDir, "profiles", profile, "agent")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	return os.Setenv("PI_CODING_AGENT_DIR", dir)
}

// Profiles lists the selectable profile names, default first.
func (s *Service) Profiles() []string {
	out := []string{"default"}
	entries, err := os.ReadDir(filepath.Join(s.dir, "profiles"))
	if err != nil {
		return out
	}
	names := []string{}
	for _, entry := range entries {
		if entry.IsDir() && settings.ValidProfileName(entry.Name()) {
			names = append(names, entry.Name())
		}
	}
	sort.Strings(names)
	return append(out, names...)
}

// SetProfile switches the active profile and persists the choice. Existing
// sessions keep the agent directory they started with.
func (s *Service) SetProfile(name string) error {
	name = strings.TrimSpace(name)
	if name == "default" {
		name = ""
	}
	if !settings.ValidProfileName(name) {
		return errors.New("invalid profile name")
	}
	previous := s.store.Snapshot().Profile
	if err := ApplyProfileDir(s.dir, name); err != nil {
		return err
	}
	if err := s.store.Update(func(c *settings.Settings) error {
		c.Profile = name
		return nil
	}); err != nil {
		_ = ApplyProfileDir(s.dir, previous)
		return err
	}
	s.refreshAgentPolicy()
	s.SyncAgentSettings()
	return nil
}
