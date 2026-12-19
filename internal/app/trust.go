package app

import (
	"errors"

	"pis/internal/guard"
	"pis/internal/sessions"
	"pis/internal/settings"
	"pis/internal/trust"
)

// WorkspaceTrust reports whether project-local pi resources may load.
func (s *Service) WorkspaceTrust(workspace string) (trust.Info, error) {
	abs, err := normalizeDir(workspace)
	if err != nil {
		return trust.Info{}, err
	}
	snap := s.store.Snapshot()
	return trust.Inspect(abs, sessions.AgentDir(), snap.Trust, snap.TrustResources), nil
}

// workspaceTrusted reports whether the stored trust decision covers the
// current resources in workspace.
func workspaceTrusted(cfg settings.Settings, workspace string) bool {
	if workspace == "" {
		return false
	}
	return trust.Inspect(workspace, sessions.AgentDir(), cfg.Trust, cfg.TrustResources).Effective
}

// DetectedGuards returns guard packages visible to pi for the last workspace.
func DetectedGuards(cfg settings.Settings) []guard.GuardPackage {
	return guard.Detected(sessions.AgentDir(), cfg.LastWorkspace, workspaceTrusted(cfg, cfg.LastWorkspace))
}

// SetTrust persists the app's trust decision for one workspace. Pi's own
// trust store is never written.
func (s *Service) SetTrust(workspace, decision string) (trust.Info, error) {
	abs, err := normalizeDir(workspace)
	if err != nil {
		return trust.Info{}, err
	}
	var d settings.TrustDecision
	switch decision {
	case "trusted":
		d = settings.TrustTrusted
	case "untrusted":
		d = settings.TrustUntrusted
	case "undecided", "":
		d = settings.TrustUnknown
	default:
		return trust.Info{}, errors.New("trust decision must be trusted, untrusted, or undecided")
	}
	fingerprint := trust.Fingerprint(trust.Inspect(abs, sessions.AgentDir(), nil, nil).Resources)
	if err := s.store.Update(func(c *settings.Settings) error {
		if c.TrustResources == nil {
			c.TrustResources = map[string]string{}
		}
		switch d {
		case settings.TrustUnknown:
			delete(c.Trust, abs)
			delete(c.TrustResources, abs)
		case settings.TrustUntrusted:
			c.Trust[abs] = d
			delete(c.TrustResources, abs)
		default:
			c.Trust[abs] = d
			c.TrustResources[abs] = fingerprint
		}
		return nil
	}); err != nil {
		return trust.Info{}, err
	}
	s.refreshAgentPolicy()
	s.SyncAgentSettings()
	snap := s.store.Snapshot()
	return trust.Inspect(abs, sessions.AgentDir(), snap.Trust, snap.TrustResources), nil
}
