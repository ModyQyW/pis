package guard

import (
	"encoding/json"
	"os"
	"path/filepath"
)

// configuredSources returns the package source strings pi loads. User
// settings come first; a project-local package counts only when the project
// is trusted.
func configuredSources(agentDir, workspace string, trusted bool) []string {
	paths := []string{filepath.Join(agentDir, "settings.json")}
	if workspace != "" && trusted {
		paths = append(paths, filepath.Join(workspace, ".pi", "settings.json"))
	}
	var out []string
	for _, path := range paths {
		data, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		var cfg struct {
			Packages []any `json:"packages"`
		}
		if json.Unmarshal(data, &cfg) != nil {
			continue
		}
		for _, raw := range cfg.Packages {
			switch v := raw.(type) {
			case string:
				out = append(out, v)
			case map[string]any:
				if !packageActive(v) {
					continue
				}
				if s, ok := v["source"].(string); ok {
					out = append(out, s)
				}
			}
		}
	}
	return out
}

// installedSources returns the rel package paths that pi installed. User
// packages come first; project packages count only when the project is
// trusted.
func installedSources(agentDir, workspace string, trusted bool, rels []string) []string {
	roots := []string{filepath.Join(agentDir, "npm", "node_modules")}
	if workspace != "" && trusted {
		// pi installs project packages under <workspace>/.pi/npm/node_modules.
		roots = append(roots, filepath.Join(workspace, ".pi", "npm", "node_modules"))
	}
	var out []string
	for _, root := range roots {
		for _, rel := range rels {
			if _, err := os.Stat(filepath.Join(root, rel, "package.json")); err == nil {
				out = append(out, rel)
			}
		}
	}
	return out
}
