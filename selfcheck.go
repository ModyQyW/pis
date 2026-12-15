package main

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"github.com/egoist/mygo"

	"pis/internal/app"
	"pis/internal/bridge"
	"pis/internal/collab"
	"pis/internal/security"
	"pis/internal/sessions"
	"pis/internal/settings"
)

// runSelfCheck checks the core runtime services without opening a window. CI
// runs it on Windows, Linux, and macOS to catch platform-specific failures.
func runSelfCheck() error {
	dir, err := os.MkdirTemp("", "pis-selfcheck-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	store, err := settings.Open(dir)
	if err != nil {
		return fmt.Errorf("open settings: %w", err)
	}
	if err := store.Update(func(c *settings.Settings) error {
		c.Theme = settings.ThemeLight
		return nil
	}); err != nil {
		return fmt.Errorf("update settings: %w", err)
	}
	if got := store.Snapshot().Theme; got != settings.ThemeLight {
		return fmt.Errorf("settings round trip returned %q", got)
	}
	bridgePath, err := bridge.Ensure(dir)
	if err != nil {
		return fmt.Errorf("write bridge: %w", err)
	}
	if _, err := os.Stat(bridgePath); err != nil {
		return fmt.Errorf("bridge file: %w", err)
	}
	workspace := filepath.Join(dir, "workspace")
	if err := os.MkdirAll(workspace, 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(workspace, "safe.txt"), []byte("self-check\n"), 0o600); err != nil {
		return err
	}
	idx := sessions.OpenIndex(filepath.Join(dir, "session-index.json"))
	if err := idx.Save(); err != nil {
		return fmt.Errorf("session index: %w", err)
	}
	scan := security.New(dir)
	if _, err := scan.Scan(workspace, ""); err != nil {
		return fmt.Errorf("security scan: %w", err)
	}
	collabSvc := collab.New(dir)
	rec, err := collabSvc.StartRecording("self-check", "Self check", workspace)
	if err != nil {
		return fmt.Errorf("recording: %w", err)
	}
	if _, err := collabSvc.StopRecording("self-check"); err != nil {
		return fmt.Errorf("stop recording: %w", err)
	}
	if len(rec.ID) == 0 {
		return fmt.Errorf("recording id missing")
	}
	collabSvc.Shutdown()
	appSvc := app.New(store, dir, nil)
	diag := appSvc.Diagnostics()
	if diag.Platform == "" || diag.Arch == "" {
		return fmt.Errorf("diagnostics missing platform")
	}
	fmt.Printf("pis self-check ok version=%s platform=%s/%s go=%s time=%s\n",
		mygo.App.Version(), runtime.GOOS, runtime.GOARCH, runtime.Version(), time.Now().UTC().Format(time.RFC3339))
	return nil
}

// localUpdateSource serves a locally built update directory through the same
// signed manifest path as a release feed. The update self-check uses it.
type localUpdateSource struct {
	dir string
}

func (s localUpdateSource) Manifest(context.Context, bool) (io.ReadCloser, error) {
	name := "update-" + runtime.GOOS + "-" + runtime.GOARCH + ".json"
	return os.Open(filepath.Join(s.dir, name))
}

func (s localUpdateSource) Open(_ context.Context, rawURL string) (io.ReadCloser, error) {
	name := filepath.Base(rawURL)
	if name == "." || name == string(filepath.Separator) {
		return nil, fmt.Errorf("invalid update URL %q", rawURL)
	}
	return os.Open(filepath.Join(s.dir, name))
}

// runSelfCheckUpdate installs the newer signed update from dir into the
// running app's install location. The caller starts the updated app again to
// confirm its version.
func runSelfCheckUpdate(dir string) error {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return err
	}
	mygo.Updater.SetSource(localUpdateSource{dir: abs})
	defer mygo.Updater.SetSource(nil)
	if !mygo.Updater.Enabled() {
		return fmt.Errorf("this build cannot update itself")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	up, err := mygo.Updater.Check(ctx)
	if err != nil {
		return err
	}
	if up == nil {
		return fmt.Errorf("no newer version is available")
	}
	fmt.Printf("update self-check installing %s from %s\n", up.Version, mygo.App.Version())
	return up.Install(ctx, nil)
}
