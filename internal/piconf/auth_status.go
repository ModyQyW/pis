package piconf

import (
	"context"
	"encoding/json"
	"errors"
	"os/exec"
	"strings"
	"time"

	"pis/internal/piinfo"
	"pis/internal/settings"
)

func settingsSnapshot(s *Service) settings.Settings {
	if s != nil && s.store != nil {
		return s.store.Snapshot()
	}
	return settings.Defaults()
}

// AuthStatus reports whether pi has a usable model credential. It runs pi's
// own check command; PiS never reads auth.json or returns credentials.
type AuthStatus struct {
	Ready    bool   `json:"ready"`
	Provider string `json:"provider,omitempty"`
	Status   string `json:"status,omitempty"`
	Error    string `json:"error,omitempty"`
}

// AuthReady checks the default provider, or the first few providers from
// pi's model list. It is used by the first-launch checklist.
func (s *Service) AuthReady(workspace string) AuthStatus {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cfg := settingsSnapshot(s)
	st := piinfo.Discover(ctx, cfg.PiPath, cfg.PiBundled)
	if err := piStatusError(st); err != nil {
		return AuthStatus{Error: err.Error()}
	}
	snap, err := s.Inspect(workspace)
	if err != nil && snap.Defaults.Provider == "" {
		return AuthStatus{Error: err.Error()}
	}
	providers := []string{}
	if snap.Defaults.Provider != "" {
		providers = append(providers, snap.Defaults.Provider)
	}
	for _, p := range snap.Providers {
		providers = append(providers, p.ID)
	}
	seen := map[string]bool{}
	for _, p := range providers {
		if p == "" || seen[p] {
			continue
		}
		seen[p] = true
		if status := checkProvider(ctx, st.Path, p); status.Ready {
			return status
		}
	}
	if models, err := s.Models(); err == nil {
		checked := 0
		for _, m := range models {
			if m.Provider == "" || seen[m.Provider] {
				continue
			}
			seen[m.Provider] = true
			checked++
			if status := checkProvider(ctx, st.Path, m.Provider); status.Ready {
				return status
			}
			if checked >= 4 {
				break
			}
		}
	}
	return AuthStatus{Status: "not_ready", Error: "no provider is signed in"}
}

func checkProvider(ctx context.Context, exe, provider string) AuthStatus {
	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cctx, exe, "auth", "check", "--provider", provider, "--json")
	out, err := cmd.Output()
	if err != nil && len(out) == 0 {
		return AuthStatus{Provider: provider, Error: err.Error()}
	}
	var payload struct {
		Status   string `json:"status"`
		Provider string `json:"provider"`
	}
	if err := json.Unmarshal(out, &payload); err != nil {
		// Older pi builds print plain text.
		text := strings.TrimSpace(string(out))
		if text == "ready" {
			return AuthStatus{Ready: true, Provider: provider, Status: "ready"}
		}
		return AuthStatus{Provider: provider, Error: errors.New("unexpected auth check output").Error()}
	}
	if payload.Provider == "" {
		payload.Provider = provider
	}
	return AuthStatus{
		Ready:    payload.Status == "ready",
		Provider: payload.Provider,
		Status:   payload.Status,
	}
}
