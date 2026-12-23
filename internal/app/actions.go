package app

import (
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"

	"github.com/egoist/mygo"
)

// Notify shows a native completion notification when the user enabled them.
// id groups notifications by session; title and body are truncated by the
// platform, but are bounded here so a long session name cannot bloat state.
func (s *Service) Notify(id, title, body string) error {
	if !s.store.Snapshot().Notifications {
		return nil
	}
	title = strings.TrimSpace(title)
	body = strings.TrimSpace(body)
	if title == "" {
		title = "PiS"
	}
	if len([]rune(title)) > 120 {
		title = string([]rune(title)[:119]) + "…"
	}
	if len([]rune(body)) > 240 {
		body = string([]rune(body)[:239]) + "…"
	}
	if !mygo.NotificationsSupported() {
		return errors.New("desktop notifications are not available in this build")
	}
	return mygo.NewNotification(mygo.NotificationOptions{
		ID:    "session:" + strings.TrimSpace(id),
		Title: title,
		Body:  body,
		Group: "PiS sessions",
	}).Show()
}

// Reveal shows a path in the file manager. It never opens the file with its
// default application, which could execute a script or app bundle.
func (s *Service) Reveal(path string) error {
	if path == "" {
		return errors.New("empty path")
	}
	mygo.Shell.ShowItemInFolder(path)
	return nil
}

// OpenExternal opens an http(s) or mailto URL with the system handler.
func (s *Service) OpenExternal(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return err
	}
	if u.Scheme != "http" && u.Scheme != "https" && u.Scheme != "mailto" {
		return fmt.Errorf("refusing to open scheme %q", u.Scheme)
	}
	return mygo.Shell.OpenExternal(u.String())
}

// Diagnostics returns paths and versions for a support report.
func (s *Service) Diagnostics() Diagnostics {
	d := Diagnostics{
		AppVersion: mygo.App.Version(),
		Platform:   osPlatform(),
		Arch:       osArch(),
		DataDir:    s.dir,
		Settings:   filepath.Join(s.dir, "settings.json"),
		LogDir:     filepath.Join(s.dir, "logs"),
		Pi:         s.piStatus(),
	}
	if err := s.store.LoadError(); err != nil {
		d.SettingsErr = err.Error()
	}
	d.Notes = []string{
		"Logs contain operational metadata only; prompts and credentials are never written.",
		"pi owns sessions, auth, models, and its own settings.",
	}
	return d
}
