package jsonx

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

// WithFileLock runs fn while holding pi's settings lock: a "<path>.lock"
// directory. pi uses the same protocol, so a concurrent pi write waits for
// PiS instead of losing a change. A lock older than 30 seconds is stale after
// a crash.
func WithFileLock(path string, fn func() error) error {
	lock := ResolvePath(path) + ".lock"
	if err := os.MkdirAll(filepath.Dir(lock), 0o700); err != nil {
		return fmt.Errorf("create config directory: %w", err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		err := os.Mkdir(lock, 0o700)
		if err == nil {
			break
		}
		if !errors.Is(err, fs.ErrExist) {
			return fmt.Errorf("lock %s: %w", filepath.Base(path), err)
		}
		if info, statErr := os.Stat(lock); statErr == nil && time.Since(info.ModTime()) > 30*time.Second {
			// Rename the stale directory before removal so only one waiter removes that path.
			stale := fmt.Sprintf("%s.stale.%d.%d", lock, os.Getpid(), time.Now().UnixNano())
			if os.Rename(lock, stale) == nil {
				_ = os.RemoveAll(stale)
			}
			continue
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("%s is locked by pi; try again", filepath.Base(path))
		}
		time.Sleep(20 * time.Millisecond)
	}
	defer os.Remove(lock)
	return fn()
}
