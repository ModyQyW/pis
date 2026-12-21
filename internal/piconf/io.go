package piconf

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"pis/internal/jsonx"
)

// readModels accepts the comments and trailing commas that pi's model loader
// accepts. Saving rewrites plain JSON, so the caller warns when the input used
// them.
func readModels(path string) (map[string]any, bool, error) {
	data, exists, err := jsonx.ReadFile(path, 4<<20)
	if err != nil {
		return map[string]any{}, false, fmt.Errorf("read %s: %w", filepath.Base(path), err)
	}
	if !exists {
		return map[string]any{}, false, nil
	}
	clean, changed := jsonx.StripJSONC(data)
	var root map[string]any
	if err := json.Unmarshal(clean, &root); err != nil {
		return map[string]any{}, changed, fmt.Errorf("parse %s: %w", filepath.Base(path), err)
	}
	if root == nil {
		root = map[string]any{}
	}
	return root, changed, nil
}

// updateModels serializes one models.json edit with pi's own write, the way a
// settings.json edit is serialized. The file is read inside the lock, so an
// edit never starts from content another writer already replaced.
func updateModels(path string, fn func(map[string]any) error) error {
	return withFileLock(path, func() error {
		root, _, err := readModels(path)
		if err != nil {
			return err
		}
		if err := fn(root); err != nil {
			return err
		}
		return writeObject(path, root)
	})
}

// withFileLock takes pi's settings lock: a "<path>.lock" directory. pi uses
// the same protocol, so a concurrent pi write waits for PiS instead of losing
// a change. A lock older than 30 seconds is stale after a crash.
func withFileLock(path string, fn func() error) error {
	lock := jsonx.ResolvePath(path) + ".lock"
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
			_ = os.RemoveAll(lock)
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

// readObject reads a JSON object. A missing file is an empty object.
func readObject(path string) (map[string]any, error) {
	root, _, err := readObjectStrict(path)
	return root, err
}

// readObjectStrict also reports whether the file existed. Parse errors must
// stop writes: replacing a file PiS cannot understand would lose settings.
func readObjectStrict(path string) (map[string]any, bool, error) {
	data, exists, err := jsonx.ReadFile(path, 4<<20)
	if err != nil {
		return map[string]any{}, exists, fmt.Errorf("read %s: %w", filepath.Base(path), err)
	}
	if !exists {
		return map[string]any{}, false, nil
	}
	var root map[string]any
	if err := json.Unmarshal(data, &root); err != nil {
		return map[string]any{}, true, fmt.Errorf("parse %s: %w", filepath.Base(path), err)
	}
	if root == nil {
		root = map[string]any{}
	}
	return root, true, nil
}

func writeObject(path string, root map[string]any) error {
	return writeObjectAt(path, root, true)
}

func writeObjectAt(path string, root map[string]any, followSymlink bool) error {
	if followSymlink {
		// Dotfile setups often symlink the config into a repository. Replace the
		// target, not the link, so the link keeps working even when it dangles.
		path = jsonx.ResolvePath(path)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fmt.Errorf("create config directory: %w", err)
	}
	data, err := json.MarshalIndent(root, "", "  ")
	if err != nil {
		return fmt.Errorf("encode %s: %w", filepath.Base(path), err)
	}
	data = append(data, '\n')
	mode := os.FileMode(0o600)
	if filepath.Base(path) == "settings.json" {
		mode = 0o644
		if info, err := os.Stat(path); err == nil {
			mode = info.Mode().Perm()
		}
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".*")
	if err != nil {
		return fmt.Errorf("create temp file: %w", err)
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("write %s: %w", filepath.Base(path), err)
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return fmt.Errorf("sync %s: %w", filepath.Base(path), err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close %s: %w", filepath.Base(path), err)
	}
	if err := os.Chmod(name, mode); err != nil {
		return fmt.Errorf("chmod %s: %w", filepath.Base(path), err)
	}
	if err := os.Rename(name, path); err != nil {
		return fmt.Errorf("replace %s: %w", filepath.Base(path), err)
	}
	return nil
}
