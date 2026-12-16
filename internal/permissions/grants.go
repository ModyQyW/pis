package permissions

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"os"
	"strings"
)

// MaxGrants bounds the file the bridge appends. A stale or edited file must
// not grow the Settings page without limit.
const (
	MaxGrants    = 200
	MaxGrantSize = 256 << 10
)

// Grant is one "Always allow" choice saved by the bridge. The bridge matches
// the same tool and command or path again in a later session.
type Grant struct {
	Tool    string `json:"tool"`
	Command string `json:"command,omitempty"`
	Path    string `json:"path,omitempty"`
}

// String returns a short line for Settings.
func (g Grant) String() string {
	target := g.Command
	if target == "" {
		target = g.Path
	}
	if target == "" {
		return g.Tool
	}
	return g.Tool + ": " + target
}

// ReadGrants returns the saved grants. A missing file is not an error. Bad
// lines are skipped: the bridge writes this file, and one partial write must
// not hide the valid grants around it.
func ReadGrants(path string) ([]Grant, error) {
	if path == "" {
		return nil, nil
	}
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()

	out := []Grant{}
	seen := map[string]bool{}
	scanner := bufio.NewScanner(io.LimitReader(file, MaxGrantSize))
	scanner.Buffer(make([]byte, 0, 64<<10), MaxGrantSize+1)
	for scanner.Scan() {
		var grant Grant
		if json.Unmarshal(scanner.Bytes(), &grant) != nil {
			continue
		}
		grant.Tool = strings.TrimSpace(grant.Tool)
		grant.Command = strings.TrimSpace(grant.Command)
		grant.Path = strings.TrimSpace(grant.Path)
		if grant.Tool == "" || (grant.Command == "" && grant.Path == "") {
			continue
		}
		key := grant.Tool + "\x00" + grant.Command + "\x00" + grant.Path
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, grant)
		if len(out) == MaxGrants {
			break
		}
	}
	if err := scanner.Err(); err != nil && !errors.Is(err, io.EOF) {
		return out, err
	}
	return out, nil
}

// ClearGrants removes the grant file. The bridge recreates it on the next
// "Always allow"; open sessions keep their grants until they restart.
func ClearGrants(path string) error {
	if path == "" {
		return nil
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}
