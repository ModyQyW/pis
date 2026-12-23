// Package app exposes PiS's desktop services to the frontend. It owns
// workspace selection, app preferences, and pi discovery. Agent sessions live
// in internal/agent.
package app

import (
	"sync"

	"pis/internal/agent"
	"pis/internal/settings"
)

// Service is bound to the page. Methods on it are safe from any goroutine;
// shared mutable state is guarded.
type Service struct {
	store *settings.Store
	dir   string
	agent *agent.Manager

	mu        sync.Mutex
	pi        PiStatus
	piStarted bool

	// updateMu guards the update download state. The updater plugin keeps its
	// own preferences in updater.json; these fields only describe the
	// download that this window started.
	updateMu      sync.Mutex
	updateReady   bool
	updateVersion string
	updateBusy    bool
}

// New creates the app service. dir is the user data directory. mgr may be nil
// in tests that only exercise preferences.
func New(store *settings.Store, dir string, mgr *agent.Manager) *Service {
	s := &Service{store: store, dir: dir, agent: mgr, pi: PiStatus{Checking: true}}
	if mgr != nil {
		agent.SetSessionSettingsResolver(mgr, s.resolveSessionSettings)
	}
	return s
}
