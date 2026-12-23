package app

import (
	"context"
	"errors"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/updater"
)

// UpdateStatus is the update state shown in Settings and the top bar.
type UpdateStatus struct {
	Current   string `json:"current"`
	Available string `json:"available,omitempty"`
	// Ready reports that a new version is downloaded and waits for a restart.
	Ready              bool   `json:"ready"`
	LastCheck          string `json:"lastCheck,omitempty"`
	AutomaticChecks    bool   `json:"automaticChecks"`
	AutomaticDownloads bool   `json:"automaticDownloads"`
	// Blocked reports that a run is active and the setting forbids updating.
	Blocked bool `json:"blocked"`
}

var errUpdateRunning = errors.New("a session is running; stop it before updating")

// UpdateStatus reads the updater state and the app settings. It is safe to
// call repeatedly; the page calls it when Settings opens and after a change.
func (s *Service) UpdateStatus() UpdateStatus {
	s.updateMu.Lock()
	ready, version := s.updateReady, s.updateVersion
	s.updateMu.Unlock()
	available := version
	if available == "" {
		available = updater.AvailableVersion()
	}
	st := UpdateStatus{
		Current:            mygo.App.Version(),
		Available:          available,
		Ready:              ready,
		AutomaticChecks:    updater.AutomaticChecks(),
		AutomaticDownloads: updater.AutomaticDownloads(),
		Blocked:            s.updateBlocked(),
	}
	if last := updater.LastCheck(); !last.IsZero() {
		st.LastCheck = last.Format(time.RFC3339)
	}
	return st
}

// CheckUpdates opens the update window and checks for a new release, as the
// menu item and the Settings button do. It returns an error while a chat runs
// if the setting blocks updates during a run.
func (s *Service) CheckUpdates() error {
	if s.updateBlocked() {
		return errUpdateRunning
	}
	updater.CheckForUpdates()
	return nil
}

// DownloadUpdate checks for a release and stages it, without restarting. The
// top-bar button applies it after a restart.
func (s *Service) DownloadUpdate() (UpdateStatus, error) {
	if s.updateBlocked() {
		return s.UpdateStatus(), errUpdateRunning
	}
	s.updateMu.Lock()
	if s.updateBusy {
		s.updateMu.Unlock()
		return s.UpdateStatus(), errors.New("an update is already downloading")
	}
	s.updateBusy = true
	s.updateMu.Unlock()
	defer func() {
		s.updateMu.Lock()
		s.updateBusy = false
		s.updateMu.Unlock()
		s.broadcastUpdate()
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	defer cancel()
	up, err := mygo.Updater.Check(ctx)
	if err != nil {
		return s.UpdateStatus(), updateError(err)
	}
	if up == nil {
		return s.UpdateStatus(), nil
	}
	if err := up.Install(ctx, nil); err != nil {
		return s.UpdateStatus(), updateError(err)
	}
	s.updateMu.Lock()
	s.updateReady = true
	s.updateVersion = up.Version
	s.updateMu.Unlock()
	return s.UpdateStatus(), nil
}

// MarkUpdateInstalled records an update the plugin installed in the
// background, so the top-bar button appears. It is a package-level helper so
// it stays off the Desktop IPC binding.
func MarkUpdateInstalled(s *Service) {
	s.updateMu.Lock()
	s.updateReady = true
	s.updateMu.Unlock()
	s.broadcastUpdate()
}

// RestartToUpdate quits and starts the app again into the staged update. The
// page forgets the last chat first when the user turned off resume.
func (s *Service) RestartToUpdate() error {
	if s.updateBlocked() {
		return errUpdateRunning
	}
	mygo.App.Relaunch()
	return nil
}

// UpdatePreferences are the two update choices that live in updater.json.
type UpdatePreferences struct {
	AutomaticChecks    *bool `json:"automaticChecks,omitempty"`
	AutomaticDownloads *bool `json:"automaticDownloads,omitempty"`
}

// SetUpdatePreferences writes the choices that the updater plugin keeps, and
// returns the state after the change.
func (s *Service) SetUpdatePreferences(p UpdatePreferences) UpdateStatus {
	if p.AutomaticChecks != nil {
		updater.SetAutomaticChecks(*p.AutomaticChecks)
	}
	if p.AutomaticDownloads != nil {
		updater.SetAutomaticDownloads(*p.AutomaticDownloads)
	}
	s.broadcastUpdate()
	return s.UpdateStatus()
}

// BroadcastUpdateStatus publishes the current update state. It is a package
// function so it stays off the Desktop IPC binding.
func BroadcastUpdateStatus(s *Service) {
	if s != nil {
		s.broadcastUpdate()
	}
}

// updateError replaces the plugin's development-build error with a sentence
// that names the next step.
func updateError(err error) error {
	if errors.Is(err, mygo.ErrUpdatesDisabled) {
		return errors.New("this build cannot update itself; download a new version from the release page")
	}
	return err
}

func (s *Service) broadcastUpdate() {
	UpdateStatusEvent.Broadcast(UpdateStatusChanged{Status: s.UpdateStatus()})
}

// running reports whether any session is working.
func (s *Service) running() bool {
	return s.agent != nil && s.agent.RunningCount() > 0
}

// updateBlocked reports whether the setting forbids updates during a run.
func (s *Service) updateBlocked() bool {
	return s.store.Snapshot().BlockUpdateWhileRunning && s.running()
}
