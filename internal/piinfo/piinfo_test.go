package piinfo

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/egoist/mygo"
)

func TestParseVersion(t *testing.T) {
	cases := []struct {
		in   string
		want string
		ok   bool
	}{
		{"1.6.0", "1.6.0", true},
		{"pi 1.6.0\n", "1.6.0", true},
		{"v1.10.3-beta.1", "1.10.3", true},
		{"nope", "", false},
	}
	for _, c := range cases {
		v, ok := ParseVersion(c.in)
		if ok != c.ok {
			t.Fatalf("%q: ok=%v want %v", c.in, ok, c.ok)
		}
		if ok && v.String() != c.want {
			t.Fatalf("%q: got %s want %s", c.in, v, c.want)
		}
	}
}

func TestCompatibleBoundaries(t *testing.T) {
	cases := map[string]bool{
		"1.5.9": false,
		"1.6.0": true,
		"1.9.2": true,
		"2.0.0": false,
		"0.9.0": false,
	}
	for raw, want := range cases {
		v, ok := ParseVersion(raw)
		if !ok {
			t.Fatalf("parse %s", raw)
		}
		if got := Compatible(v); got != want {
			t.Fatalf("%s: got %v want %v", raw, got, want)
		}
	}
}

func TestDiscoverExplicitExecutable(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "pi")
	script := "#!/bin/sh\necho '1.6.0'\n"
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	st := Discover(context.Background(), path, false)
	if !st.Found || !st.Compatible || st.Version != "1.6.0" || st.Source != "settings" {
		t.Fatalf("unexpected status: %+v", st)
	}
}

func TestDiscoverRejectsUnsupported(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "pi")
	if err := os.WriteFile(path, []byte("#!/bin/sh\necho '2.1.0'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	st := Discover(context.Background(), path, false)
	if !st.Found || st.Compatible || st.Error == "" {
		t.Fatalf("unexpected status: %+v", st)
	}
}

func TestDiscoverExplicitDoesNotFallBack(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	dir := t.TempDir()
	working := filepath.Join(dir, "working-pi")
	if err := os.WriteFile(working, []byte("#!/bin/sh\necho '1.6.0'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PIS_PI", working)
	missing := filepath.Join(dir, "missing-pi")
	st := Discover(context.Background(), missing, false)
	if st.Found {
		t.Fatalf("explicit path fell back to another pi: %+v", st)
	}
	if !strings.Contains(st.Error, missing) {
		t.Fatalf("error %q does not name the configured path", st.Error)
	}
}

func TestDiscoverReportsBrokenEnvironmentPath(t *testing.T) {
	stubCommonPaths(t, nil)
	t.Setenv("PATH", t.TempDir())
	missing := filepath.Join(t.TempDir(), "missing-pi")
	t.Setenv("PIS_PI", missing)
	st := Discover(context.Background(), "", false)
	if st.Found || !strings.Contains(st.Error, missing) {
		t.Fatalf("error %q does not name PIS_PI", st.Error)
	}
}

func TestDiscoverFindsBundled(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	path := stubBundled(t, "1.9.1")
	stubCommonPaths(t, nil)
	t.Setenv("PIS_PI", "")
	t.Setenv("PATH", t.TempDir())
	st := Discover(context.Background(), "", false)
	if !st.Found || !st.Compatible || st.Path != path || st.Source != "bundled" {
		t.Fatalf("unexpected status: %+v", st)
	}
}

func TestDiscoverPrefersInstalledPi(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	stubBundled(t, "1.9.1")
	stubCommonPaths(t, nil)
	t.Setenv("PIS_PI", "")
	dir := t.TempDir()
	path := writePi(t, dir, "1.7.0")
	t.Setenv("PATH", dir)
	st := Discover(context.Background(), "", false)
	if !st.Found || !st.Compatible || st.Path != path || st.Source != "PATH" {
		t.Fatalf("installed pi did not win: %+v", st)
	}
}

func TestDiscoverSkipsUnsupportedInstalledPi(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	bundled := stubBundled(t, "1.9.1")
	stubCommonPaths(t, nil)
	t.Setenv("PIS_PI", "")
	dir := t.TempDir()
	writePi(t, dir, "1.5.0")
	t.Setenv("PATH", dir)
	st := Discover(context.Background(), "", false)
	if !st.Found || !st.Compatible || st.Path != bundled || st.Source != "bundled" {
		t.Fatalf("bundled pi did not replace the unsupported one: %+v", st)
	}
}

func TestDiscoverSkipsInstalledPiThatCannotRun(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	bundled := stubBundled(t, "1.9.1")
	stubCommonPaths(t, nil)
	t.Setenv("PIS_PI", "")
	dir := t.TempDir()
	path := filepath.Join(dir, "pi")
	if err := os.WriteFile(path, []byte("#!/bin/sh\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)
	st := Discover(context.Background(), "", false)
	if !st.Found || !st.Compatible || st.Path != bundled || st.Source != "bundled" {
		t.Fatalf("bundled pi did not replace the broken one: %+v", st)
	}
}

func TestDiscoverPrefersBundledOnRequest(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	bundled := stubBundled(t, "1.9.1")
	stubCommonPaths(t, nil)
	t.Setenv("PIS_PI", "")
	dir := t.TempDir()
	writePi(t, dir, "1.10.0")
	t.Setenv("PATH", dir)
	st := Discover(context.Background(), "", true)
	if !st.Found || !st.Compatible || st.Path != bundled || st.Source != "bundled" {
		t.Fatalf("bundled pi did not win: %+v", st)
	}
}

func TestDiscoverFindsManagedInstall(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	agentDir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(agentDir, "bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(agentDir, "bin", "pi")
	if err := os.WriteFile(path, []byte("#!/bin/sh\necho '1.7.0'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	t.Setenv("PIS_PI", "")
	t.Setenv("PATH", t.TempDir())
	st := Discover(context.Background(), "", false)
	if !st.Found || !st.Compatible || st.Path != path || st.Source != "common" {
		t.Fatalf("unexpected status: %+v", st)
	}
}

func TestDiscoverFindsBunInstall(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture")
	}
	bun := t.TempDir()
	if err := os.MkdirAll(filepath.Join(bun, "bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(bun, "bin", "pi")
	if err := os.WriteFile(path, []byte("#!/bin/sh\necho '1.7.0'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("BUN_INSTALL", bun)
	t.Setenv("PI_CODING_AGENT_DIR", t.TempDir())
	t.Setenv("PIS_PI", "")
	t.Setenv("PATH", t.TempDir())
	st := Discover(context.Background(), "", false)
	if !st.Found || !st.Compatible || st.Path != path || st.Source != "common" {
		t.Fatalf("unexpected status: %+v", st)
	}
}

func writePi(t *testing.T, dir, version string) string {
	t.Helper()
	path := filepath.Join(dir, "pi")
	script := "#!/bin/sh\necho '" + version + "'\n"
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func stubBundled(t *testing.T, version string) string {
	t.Helper()
	resources := t.TempDir()
	if err := os.MkdirAll(filepath.Join(resources, "pi"), 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(resources, "pi", "pi")
	script := "#!/bin/sh\necho '" + version + "'\n"
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	mygo.App.SetPath(mygo.PathResources, resources)
	t.Cleanup(func() { mygo.App.SetPath(mygo.PathResources, "") })
	return path
}

func stubCommonPaths(t *testing.T, paths []string) {
	t.Helper()
	old := listCommonPaths
	listCommonPaths = func() []string { return paths }
	t.Cleanup(func() { listCommonPaths = old })
}
