// Package bridge writes the bundled pi extension to app data so pi can load
// it with -e. The extension provides namespaced tools and commands, and its
// helper modules for language servers and debug adapters.
package bridge

import (
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

const (
	extensionPrefix = "pis-bridge-"
	// Older releases wrote the same extension under the product's former name.
	legacyExtensionPrefix = "mygo-bridge-"
	entryFile             = "index.ts"
)

var (
	//go:embed bridge.ts
	bridgeSource string
	//go:embed bridge-tools.ts
	bridgeToolsSource string
	//go:embed risk.ts
	riskSource string
	//go:embed lsp.ts
	lspSource string
	//go:embed lsp-client.ts
	lspClientSource string
	//go:embed lsp-helpers.ts
	lspHelpersSource string
	//go:embed lsp-types.ts
	lspTypesSource string
	//go:embed dap.ts
	dapSource string
	//go:embed dap-channel.ts
	dapChannelSource string
	//go:embed dap-config.ts
	dapConfigSource string
	//go:embed dap-protocol.ts
	dapProtocolSource string
	//go:embed dap-session.ts
	dapSessionSource string
	//go:embed workflows.ts
	workflowsSource string
	//go:embed workflows-helpers.ts
	workflowsHelpersSource string
	//go:embed tools_extra.ts
	toolsExtraSource string
	//go:embed tools_web.ts
	toolsWebSource string
	//go:embed policy.ts
	policySource string
	//go:embed shell-parse.ts
	shellParseSource string
	//go:embed rules.ts
	rulesSource string
	//go:embed workspace.ts
	workspaceSource string
	//go:embed memory_store.ts
	memoryStoreSource string
	//go:embed agents_client.ts
	agentsClientSource string
)

var files = map[string]string{
	entryFile:              bridgeSource,
	"bridge-tools.ts":      bridgeToolsSource,
	"risk.ts":              riskSource,
	"lsp.ts":               lspSource,
	"lsp-client.ts":        lspClientSource,
	"lsp-helpers.ts":       lspHelpersSource,
	"lsp-types.ts":         lspTypesSource,
	"dap.ts":               dapSource,
	"dap-channel.ts":       dapChannelSource,
	"dap-config.ts":        dapConfigSource,
	"dap-protocol.ts":      dapProtocolSource,
	"dap-session.ts":       dapSessionSource,
	"workflows.ts":         workflowsSource,
	"workflows-helpers.ts": workflowsHelpersSource,
	"tools_extra.ts":       toolsExtraSource,
	"tools_web.ts":         toolsWebSource,
	"policy.ts":            policySource,
	"shell-parse.ts":       shellParseSource,
	"rules.ts":             rulesSource,
	"workspace.ts":         workspaceSource,
	"memory_store.ts":      memoryStoreSource,
	"agents_client.ts":     agentsClientSource,
}

// Version is the first 12 hex characters of the SHA-256 digest of the
// embedded extension files. It changes when any embedded file changes.
var Version = contentHash(files)

// contentHash hashes each file name, a NUL byte, the content length in
// decimal, a NUL byte, and the content, in sorted file-name order.
func contentHash(source map[string]string) string {
	names := make([]string, 0, len(source))
	for name := range source {
		names = append(names, name)
	}
	slices.Sort(names)
	digest := sha256.New()
	for _, name := range names {
		content := source[name]
		digest.Write([]byte(name))
		digest.Write([]byte{0})
		digest.Write([]byte(strconv.Itoa(len(content))))
		digest.Write([]byte{0})
		digest.Write([]byte(content))
	}
	return hex.EncodeToString(digest.Sum(nil)[:6])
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

// writeFile replaces an extension file when its content changes. It keeps an
// unchanged file intact so a quiet launch does not rewrite app data.
func writeFile(path, source string) error {
	if data, err := os.ReadFile(path); err == nil && string(data) == source {
		return os.Chmod(path, 0o600)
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

// cleanupOld removes earlier bridge versions. It removes only files and
// directories that start with a bridge prefix.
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
		if strings.HasPrefix(name, ".pis-bridge-") && !entry.IsDir() {
			_ = os.Remove(filepath.Join(dir, name))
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
