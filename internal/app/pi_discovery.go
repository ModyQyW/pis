package app

import (
	"context"
	"path/filepath"
	"strings"
	"time"

	"pis/internal/piinfo"
	"pis/internal/settings"
	"pis/internal/shellpath"
)

// Checks the executable again, synchronously, with the configured path.
func (s *Service) CheckPi() PiStatus {
	s.startPiDiscovery()
	cfg := s.store.Snapshot()
	shellpath.Refresh()
	st := piinfo.Discover(context.Background(), cfg.PiPath, cfg.PiBundled)
	s.setPi(st)
	return s.piStatus()
}

// SetPiPath stores an explicit executable and rechecks it. An empty path
// clears the explicit choice and the forced bundled choice, so automatic
// discovery runs.
func (s *Service) SetPiPath(path string) (PiStatus, error) {
	path = strings.TrimSpace(path)
	if path != "" {
		abs, err := filepath.Abs(path)
		if err != nil {
			return PiStatus{}, err
		}
		path = abs
	}
	if err := s.store.Update(func(c *settings.Settings) error {
		c.PiPath = path
		c.PiBundled = false
		return nil
	}); err != nil {
		return PiStatus{}, err
	}
	return s.CheckPi(), nil
}

// SetPiBundled forces the copy that ships with the app and clears an explicit
// path. It rechecks the result.
func (s *Service) SetPiBundled() (PiStatus, error) {
	if err := s.store.Update(func(c *settings.Settings) error {
		c.PiPath = ""
		c.PiBundled = true
		return nil
	}); err != nil {
		return PiStatus{}, err
	}
	return s.CheckPi(), nil
}

// piRetry is the pause before each follow-up discovery after a failed one. The
// first login shell can be blocked by a macOS permission prompt (iCloud-synced
// rc files), so a failed probe is not final until pi answers. The last gap
// repeats: one probe a minute costs little, and it is how the app recovers
// without a manual check.
var piRetry = []time.Duration{5 * time.Second, 10 * time.Second, 20 * time.Second, 30 * time.Second, time.Minute}

func (s *Service) startPiDiscovery() {
	s.mu.Lock()
	if s.piStarted {
		s.mu.Unlock()
		return
	}
	s.piStarted = true
	s.pi = PiStatus{Checking: true}
	s.mu.Unlock()
	go func() {
		for attempt := 0; ; attempt++ {
			if pause := retryPause(attempt); pause > 0 {
				time.Sleep(pause)
			}
			cfg := s.store.Snapshot()
			shellpath.Refresh()
			st := piinfo.Discover(context.Background(), cfg.PiPath, cfg.PiBundled)
			// The path or bundled choice may have changed while this probe ran;
			// a result computed without it must not win. Look again.
			if latest := s.store.Snapshot(); latest.PiPath != cfg.PiPath || latest.PiBundled != cfg.PiBundled {
				continue
			}
			// A manual check may have found pi while this probe ran; do not
			// overwrite that result with a stale failure.
			if !st.Usable() && s.piStatus().Usable() {
				return
			}
			s.setPi(st)
			PiStatusEvent.Broadcast(PiStatusChanged{Status: s.piStatus()})
			if !retryPiDiscovery(st, cfg.PiPath) {
				return
			}
		}
	}()
}

// retryPause returns the pause before the given attempt. Attempts past the
// schedule keep the last gap: a stale probe that skips ahead must not index
// out of it.
func retryPause(attempt int) time.Duration {
	if attempt <= 0 {
		return 0
	}
	return piRetry[min(attempt, len(piRetry))-1]
}

// retryPiDiscovery reports whether another discovery could change the result. A
// pinned path is deterministic, and so is a version the binary itself reported.
// A missing pi, and a pi that was found but could not run, are not: both can come
// from an incomplete login-shell PATH.
func retryPiDiscovery(st piinfo.Status, explicit string) bool {
	return explicit == "" && !st.Usable() && st.Version == ""
}

func (s *Service) setPi(st piinfo.Status) {
	if s.agent != nil {
		if st.Usable() {
			s.agent.SetExecutable(st.Path)
		} else {
			s.agent.SetExecutable("")
		}
	}
	s.mu.Lock()
	s.pi = PiStatus{
		Found:      st.Found,
		Path:       st.Path,
		Version:    st.Version,
		Compatible: st.Compatible,
		Error:      st.Error,
		Source:     st.Source,
		Checking:   false,
	}
	s.mu.Unlock()
}

func (s *Service) piStatus() PiStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.pi
}
