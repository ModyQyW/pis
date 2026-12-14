// Package piinfo finds pi and checks its version. It prefers an installed pi
// and uses the copy that ships with the app as a fallback. It never installs,
// updates, or authenticates pi.
package piinfo

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"

	"github.com/egoist/mygo"

	"pis/internal/sessions"
)

// Min is the oldest supported pi version (inclusive).
const Min = "1.6.0"

// MaxMajor is the last supported major version (exclusive of the next).
const MaxMajor = 2

// Status is the result of discovery, safe to send to the UI.
type Status struct {
	Found      bool   `json:"found"`
	Path       string `json:"path,omitempty"`
	Version    string `json:"version,omitempty"`
	Compatible bool   `json:"compatible"`
	Error      string `json:"error,omitempty"`
	Source     string `json:"source,omitempty"`
}

// Usable reports whether this status can start a session: pi is present,
// supported, and the probe did not fail (a found pi can still be unrunnable,
// for example when its node is missing from PATH).
func (s Status) Usable() bool {
	return s.Found && s.Compatible && s.Error == ""
}

var versionRE = regexp.MustCompile(`(\d+)\.(\d+)\.(\d+)`)

// Version is a parsed semantic version.
type Version struct {
	Major, Minor, Patch int
}

// String formats a version.
func (v Version) String() string { return fmt.Sprintf("%d.%d.%d", v.Major, v.Minor, v.Patch) }

// ParseVersion finds the first x.y.z in text.
func ParseVersion(text string) (Version, bool) {
	m := versionRE.FindStringSubmatch(text)
	if m == nil {
		return Version{}, false
	}
	var v Version
	fmt.Sscanf(strings.Join(m[1:], "."), "%d.%d.%d", &v.Major, &v.Minor, &v.Patch)
	return v, true
}

// Compatible reports whether v is within the supported range.
func Compatible(v Version) bool {
	min, ok := ParseVersion(Min)
	if !ok {
		return false
	}
	if v.Major != min.Major {
		return v.Major > min.Major && v.Major < MaxMajor
	}
	return v.Minor > min.Minor || (v.Minor == min.Minor && v.Patch >= min.Patch)
}

// Discover finds pi. explicit is the user's configured path, if any.
//
// An explicit path is authoritative: when it cannot run, Discover reports
// that path's error instead of using another installation. Without one,
// Discover checks PIS_PI, then a compatible installed pi, then the copy that
// ships with the app. An installed pi that cannot run or has an unsupported
// version does not block the bundled copy.
//
// preferBundled puts the bundled copy before the installed copies. An
// explicit path and PIS_PI still win.
func Discover(ctx context.Context, explicit string, preferBundled bool) Status {
	explicit = strings.TrimSpace(explicit)
	if explicit != "" {
		st, err := check(ctx, explicit, "settings")
		if err != nil {
			return Status{Error: err.Error()}
		}
		return st
	}
	type candidate struct {
		path   string
		source string
		strict bool
	}
	var candidates []candidate
	if env := strings.TrimSpace(os.Getenv("PIS_PI")); env != "" {
		// PIS_PI is an explicit development override. Report a copy that runs
		// but has an unsupported version instead of hiding it.
		candidates = append(candidates, candidate{env, "environment", true})
	}
	bundled := bundledPath()
	if preferBundled && bundled != "" {
		candidates = append(candidates, candidate{bundled, "bundled", false})
	}
	if p, err := exec.LookPath("pi"); err == nil {
		candidates = append(candidates, candidate{p, "PATH", false})
	}
	for _, p := range listCommonPaths() {
		candidates = append(candidates, candidate{p, "common", false})
	}
	if bundled != "" {
		candidates = append(candidates, candidate{bundled, "bundled", false})
	}
	seen := map[string]bool{}
	var firstErr, envErr string
	var unsupported *Status
	for _, c := range candidates {
		if c.path == "" || seen[c.path] {
			continue
		}
		seen[c.path] = true
		st, err := check(ctx, c.path, c.source)
		if err == nil {
			if st.Usable() {
				return st
			}
			if c.strict {
				return st
			}
			// Keep the first copy that runs but is unsupported. It explains
			// why no compatible pi started when nothing else works.
			if unsupported == nil {
				s := st
				unsupported = &s
			}
			continue
		}
		// A path that exists but cannot run is more useful than a candidate
		// that was never installed.
		if _, statErr := os.Stat(c.path); statErr == nil && firstErr == "" {
			firstErr = err.Error()
		}
		if c.source == "environment" {
			envErr = err.Error()
		}
	}
	if unsupported != nil {
		return *unsupported
	}
	if firstErr != "" {
		return Status{Error: firstErr}
	}
	if envErr != "" {
		return Status{Error: envErr}
	}
	return Status{Error: "pi was not found"}
}

// bundledPath returns the pi executable among the app's resources, or "".
// The build installs pi's standalone package as pi/pi; on Windows it is
// pi/pi.exe. The package holds its own runtime.
func bundledPath() string {
	dir, err := mygo.App.Path(mygo.PathResources)
	if err != nil {
		return ""
	}
	name := "pi"
	if runtime.GOOS == "windows" {
		name = "pi.exe"
	}
	path := filepath.Join(dir, "pi", name)
	if _, err := os.Stat(path); err != nil {
		return ""
	}
	return path
}

// listCommonPaths lists the fixed install locations. Tests replace it to keep
// machine state out of discovery.
var listCommonPaths = commonPaths

func commonPaths() []string {
	home, _ := os.UserHomeDir()
	var paths []string
	// The official installer puts its launcher in <agent-dir>/bin.
	// The launcher adds its own node to PATH. It runs without a shell profile.
	// It comes first because the other scripts need node from PATH.
	if agentDir := sessions.AgentDir(); agentDir != "" {
		launcher := "pi"
		if runtime.GOOS == "windows" {
			launcher = "pi.cmd"
		}
		paths = append(paths, filepath.Join(agentDir, "bin", launcher))
	}
	// Bun installs global packages into $BUN_INSTALL/bin (default ~/.bun/bin).
	bunInstalls := []string{os.Getenv("BUN_INSTALL")}
	if home != "" {
		bunInstalls = append(bunInstalls, filepath.Join(home, ".bun"))
	}
	for _, dir := range bunInstalls {
		if dir != "" {
			paths = append(paths, filepath.Join(dir, "bin", "pi"))
		}
	}
	if home != "" {
		paths = append(paths,
			filepath.Join(home, "Library", "pnpm", "pi"),
			filepath.Join(home, ".local", "share", "pnpm", "pi"),
			filepath.Join(home, ".npm-global", "bin", "pi"),
			filepath.Join(home, ".volta", "bin", "pi"),
		)
	}
	paths = append(paths,
		"/opt/homebrew/bin/pi",
		"/usr/local/bin/pi",
	)
	if home != "" {
		paths = append(paths, filepath.Join(home, ".local", "bin", "pi"))
	}
	if runtime.GOOS == "windows" {
		if appData := os.Getenv("APPDATA"); appData != "" {
			paths = append(paths, filepath.Join(appData, "npm", "pi.cmd"))
		}
		if home != "" {
			paths = append(paths,
				filepath.Join(home, ".bun", "bin", "pi.exe"),
				filepath.Join(home, ".bun", "bin", "pi.cmd"),
			)
		}
	}
	return paths
}

func check(ctx context.Context, path, source string) (Status, error) {
	info, err := os.Stat(path)
	if err != nil {
		return Status{}, fmt.Errorf("%s: %w", path, err)
	}
	if info.IsDir() {
		return Status{}, fmt.Errorf("%s is a directory, not the pi executable", path)
	}
	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(cctx, path, "--version").CombinedOutput()
	if err != nil {
		detail := strings.TrimSpace(string(out))
		if detail != "" {
			return Status{}, fmt.Errorf("%s --version: %w (%s)", path, err, detail)
		}
		return Status{}, fmt.Errorf("%s --version: %w", path, err)
	}
	v, ok := ParseVersion(string(out))
	if !ok {
		return Status{}, fmt.Errorf("%s --version returned no version", path)
	}
	st := Status{Found: true, Path: path, Version: v.String(), Source: source}
	if !Compatible(v) {
		st.Error = fmt.Sprintf("pi %s is outside the supported range (>=%s, <%d.0.0)", v, Min, MaxMajor)
		return st, nil
	}
	st.Compatible = true
	return st, nil
}
