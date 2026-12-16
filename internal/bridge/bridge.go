// Package bridge writes the bundled pi extension to app data so pi can load
// it with -e. The extension provides namespaced tools and commands, and its
// helper modules for language servers and debug adapters.
package bridge

import (
	_ "embed"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// Version changes whenever the extension source changes.
const Version = "12"

const (
	extensionPrefix = "pis-bridge-"
	// Older releases wrote the same extension under the product's former name.
	legacyExtensionPrefix = "mygo-bridge-"
	entryFile             = "index.ts"
)

var (
	//go:embed bridge.ts
	bridgeSource string
	//go:embed lsp.ts
	lspSource string
	//go:embed dap.ts
	dapSource string
	//go:embed workflows.ts
	workflowsSource string
	//go:embed tools_extra.ts
	toolsExtraSource string
	//go:embed tools_web.ts
	toolsWebSource string
)

var files = map[string]string{
	entryFile:        bridgeSource,
	"lsp.ts":         lspSource,
	"dap.ts":         dapSource,
	"workflows.ts":   workflowsSource,
	"tools_extra.ts": toolsExtraSource,
	"tools_web.ts":   toolsWebSource,
}

// Ensure writes the bridge extension under dir/extensions and returns its
// entry file.
func Ensure(dir string) (string, error) {
	if dir == "" {
		return "", fmt.Errorf("empty app data directory")
	}
	extDir := filepath.Join(dir, "extensions")
	if err := os.MkdirAll(extDir, 0o755); err != nil {
		return "", err
	}
	root := filepath.Join(extDir, extensionPrefix+Version)
	if err := os.MkdirAll(root, 0o700); err != nil {
		return "", err
	}
	for name, source := range files {
		if err := writeFile(filepath.Join(root, name), source); err != nil {
			return "", err
		}
	}
	cleanupOld(extDir, filepath.Base(root))
	return filepath.Join(root, entryFile), nil
}

// writeFile replaces one extension file when its content changed. A matching
// file is left alone so a quiet launch does not touch app data.
func writeFile(path, source string) error {
	if data, err := os.ReadFile(path); err == nil && string(data) == source {
		return nil
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".pis-bridge-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.WriteString(source); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(name, 0o600); err != nil {
		return err
	}
	return os.Rename(name, path)
}

// cleanupOld removes earlier bridge versions. Only files and directories that
// carry one of the bridge prefixes are touched.
func cleanupOld(dir, keep string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		name := entry.Name()
		if name == keep {
			continue
		}
		if !strings.HasPrefix(name, extensionPrefix) && !strings.HasPrefix(name, legacyExtensionPrefix) {
			continue
		}
		if entry.IsDir() {
			_ = os.RemoveAll(filepath.Join(dir, name))
			continue
		}
		if strings.HasSuffix(name, ".ts") {
			_ = os.Remove(filepath.Join(dir, name))
		}
	}
}
