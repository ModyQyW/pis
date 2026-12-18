package bridge

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestEnsureWritesVersionedExtension(t *testing.T) {
	dir := t.TempDir()
	path, err := Ensure(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(path, filepath.Join("pis-bridge-"+Version, "index.ts")) {
		t.Fatalf("path = %s", path)
	}
	for _, name := range []string{"index.ts", "lsp.ts", "dap.ts", "tools_web.ts"} {
		if _, err := os.Stat(filepath.Join(filepath.Dir(path), name)); err != nil {
			t.Fatalf("%s missing: %v", name, err)
		}
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), "pis-navigate") || !strings.Contains(string(data), "pis-plan") {
		t.Fatal("bridge source missing commands")
	}
	if strings.Contains(string(data), "mygo-") {
		t.Fatal("bridge source still uses the old namespace")
	}
	old := filepath.Join(dir, "extensions", "pis-bridge-0.ts")
	if err := os.WriteFile(old, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	oldDir := filepath.Join(dir, "extensions", "pis-bridge-1")
	if err := os.MkdirAll(oldDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(oldDir, "index.ts"), []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	legacy := filepath.Join(dir, "extensions", "mygo-bridge-0.ts")
	if err := os.WriteFile(legacy, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	again, err := Ensure(dir)
	if err != nil || again != path {
		t.Fatalf("second ensure: %q %v", again, err)
	}
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatal("old bridge version was not removed")
	}
	if _, err := os.Stat(legacy); !os.IsNotExist(err) {
		t.Fatal("legacy bridge was not removed")
	}
	if _, err := os.Stat(oldDir); !os.IsNotExist(err) {
		t.Fatal("old bridge directory was not removed")
	}
}

func TestEmbeddedFilesCoverLocalImports(t *testing.T) {
	localImport := regexp.MustCompile(`from\s+"\./([^"]+)"`)
	for name, source := range files {
		for _, match := range localImport.FindAllStringSubmatch(source, -1) {
			dep := match[1]
			if !strings.HasSuffix(dep, ".ts") {
				dep += ".ts"
			}
			if _, ok := files[dep]; !ok {
				t.Fatalf("%s imports %s, which is not embedded", name, dep)
			}
		}
	}
}

func TestVersionIsContentHash(t *testing.T) {
	pattern := regexp.MustCompile(`^[0-9a-f]{12}$`)
	if !pattern.MatchString(Version) {
		t.Fatalf("Version = %q, want 12 lowercase hex characters", Version)
	}
	if got, again := contentHash(files), contentHash(files); got != again {
		t.Fatalf("contentHash is not deterministic: %q != %q", got, again)
	}
	if got := contentHash(files); got != Version {
		t.Fatalf("Version = %q, want content hash %q", Version, got)
	}
	changed := make(map[string]string, len(files))
	for name, source := range files {
		changed[name] = source
	}
	name := entryFile
	original := changed[name]
	if original == "" {
		t.Fatalf("%s is empty", name)
	}
	bytes := []byte(original)
	bytes[0] ^= 0x01
	changed[name] = string(bytes)
	if got := contentHash(changed); got == Version {
		t.Fatalf("changing one byte in %s did not change the hash", name)
	}
}

func TestEnsureRejectsEmptyDir(t *testing.T) {
	if _, err := Ensure(""); err == nil {
		t.Fatal("want error")
	}
	_ = filepath.Separator
}
