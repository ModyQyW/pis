package guard

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

// PackageConflict reports two or more active packages that declare the same
// tool names. pi exits when extensions register the same tool, so the UI
// offers to disable one package.
type PackageConflict struct {
	Sources []string `json:"sources"`
	Tools   []string `json:"tools"`
}

var (
	toolObjectRE = regexp.MustCompile(`(?s)registerTool\s*\(\s*\{.{0,800}?name\s*:\s*["'` + "`" + `]([^"'` + "`" + `]+)["'` + "`" + `]`)
	toolStringRE = regexp.MustCompile(`registerTool\s*\(\s*["'` + "`" + `]([^"'` + "`" + `]+)["'` + "`" + `]`)
	toolCallRE   = regexp.MustCompile(`(?s)(?:pi\s*\.\s*on|\.on)\s*\(\s*["'` + "`" + `]tool_call["'` + "`" + `]`)
)

type packageInfo struct {
	Source string
	Dir    string
	Tools  []string
	Hooks  bool
}

// npmPackageName strips an npm: prefix and a version or tag suffix while
// keeping a scope.
func npmPackageName(source string) string {
	s := strings.TrimSpace(source)
	if strings.HasPrefix(s, "npm:") {
		s = strings.TrimPrefix(s, "npm:")
	} else if strings.Contains(s, ":") || strings.HasPrefix(s, ".") || filepath.IsAbs(s) {
		return ""
	}
	if strings.HasPrefix(s, "@") {
		if idx := strings.LastIndex(s, "@"); idx > 0 {
			s = s[:idx]
		}
		return s
	}
	if idx := strings.LastIndex(s, "@"); idx > 0 {
		s = s[:idx]
	}
	return s
}

func packageDirs(agentDir, workspace string, trusted bool, source string) []string {
	var dirs []string
	seen := map[string]bool{}
	add := func(dir string) {
		if dir == "" || seen[dir] {
			return
		}
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			seen[dir] = true
			dirs = append(dirs, dir)
		}
	}
	if name := npmPackageName(source); name != "" {
		add(filepath.Join(agentDir, "npm", "node_modules", filepath.FromSlash(name)))
		if workspace != "" && trusted {
			add(filepath.Join(workspace, ".pi", "npm", "node_modules", filepath.FromSlash(name)))
		}
	}
	raw := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(source), "file:"))
	if raw != "" && !strings.Contains(raw, "://") && !strings.Contains(raw, "git+") {
		if filepath.IsAbs(raw) {
			add(raw)
		} else if strings.HasPrefix(raw, ".") || strings.ContainsAny(raw, `/\`) {
			add(filepath.Join(agentDir, raw))
			if workspace != "" && trusted {
				add(filepath.Join(workspace, raw))
			}
		}
	}
	return dirs
}

func declaredTools(dir string) []string {
	tools := map[string]bool{}
	add := func(name string) {
		name = strings.TrimSpace(name)
		if name != "" && len(name) < 120 {
			tools[name] = true
		}
	}
	// package.json can declare tools directly.
	if data, err := os.ReadFile(filepath.Join(dir, "package.json")); err == nil {
		var manifest struct {
			Pi struct {
				Tools []any `json:"tools"`
			} `json:"pi"`
			Tools []any `json:"tools"`
		}
		if json.Unmarshal(data, &manifest) == nil {
			for _, list := range [][]any{manifest.Pi.Tools, manifest.Tools} {
				for _, item := range list {
					switch v := item.(type) {
					case string:
						add(v)
					case map[string]any:
						if name, ok := v["name"].(string); ok {
							add(name)
						}
					}
				}
			}
		}
	}
	scanned := 0
	_ = filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if path != dir && (d.Name() == "node_modules" || d.Name() == ".git" || strings.HasPrefix(d.Name(), ".")) {
				return filepath.SkipDir
			}
			return nil
		}
		if scanned >= 400 {
			return filepath.SkipAll
		}
		switch strings.ToLower(filepath.Ext(d.Name())) {
		case ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs":
		default:
			return nil
		}
		info, err := d.Info()
		if err != nil || info.Size() > 1<<20 {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return nil
		}
		scanned++
		text := string(data)
		for _, match := range toolObjectRE.FindAllStringSubmatch(text, -1) {
			add(match[1])
		}
		for _, match := range toolStringRE.FindAllStringSubmatch(text, -1) {
			add(match[1])
		}
		return nil
	})
	out := make([]string, 0, len(tools))
	for name := range tools {
		out = append(out, name)
	}
	sort.Strings(out)
	return out
}

func hasToolCallHook(dir string) bool {
	scanned := 0
	found := false
	_ = filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err != nil || found {
			return nil
		}
		if d.IsDir() {
			if path != dir && (d.Name() == "node_modules" || d.Name() == ".git" || strings.HasPrefix(d.Name(), ".")) {
				return filepath.SkipDir
			}
			return nil
		}
		if scanned >= 250 {
			return filepath.SkipAll
		}
		switch strings.ToLower(filepath.Ext(d.Name())) {
		case ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs":
		default:
			return nil
		}
		info, err := d.Info()
		if err != nil || info.Size() > 1<<20 {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return nil
		}
		scanned++
		if toolCallRE.Match(data) {
			found = true
			return filepath.SkipAll
		}
		return nil
	})
	return found
}

func scanPackage(agentDir, workspace string, trusted bool, source string) packageInfo {
	info := packageInfo{Source: source}
	for _, dir := range packageDirs(agentDir, workspace, trusted, source) {
		info.Dir = dir
		info.Tools = declaredTools(dir)
		info.Hooks = hasToolCallHook(dir)
		if len(info.Tools) > 0 || info.Hooks {
			break
		}
	}
	return info
}

// configuredPackages returns active package entries from user and trusted
// project settings in a stable order.
func configuredPackages(agentDir, workspace string, trusted bool) []string {
	return configuredSources(agentDir, workspace, trusted)
}

func activePackageInfos(agentDir, workspace string, trusted bool) []packageInfo {
	return configuredPackageInfos(configuredPackages(agentDir, workspace, trusted), agentDir, workspace, trusted)
}

func configuredPackageInfos(sources []string, agentDir, workspace string, trusted bool) []packageInfo {
	seen := map[string]bool{}
	out := []packageInfo{}
	for _, source := range sources {
		if seen[source] {
			continue
		}
		seen[source] = true
		info := scanPackage(agentDir, workspace, trusted, source)
		if info.Dir == "" && npmPackageName(source) == "" {
			continue
		}
		out = append(out, info)
	}
	return out
}

// Conflicts returns shared declared tool names between active packages.
func Conflicts(agentDir, workspace string, trusted bool) []PackageConflict {
	return conflictsFrom(activePackageInfos(agentDir, workspace, trusted))
}

func conflictsFrom(infos []packageInfo) []PackageConflict {
	byTool := map[string][]string{}
	for _, pkg := range infos {
		for _, tool := range pkg.Tools {
			byTool[tool] = append(byTool[tool], pkg.Source)
		}
	}
	pairs := map[string]*PackageConflict{}
	for tool, sources := range byTool {
		if len(sources) < 2 {
			continue
		}
		sources = append([]string(nil), sources...)
		sort.Strings(sources)
		key := strings.Join(sources, "\x00")
		c := pairs[key]
		if c == nil {
			c = &PackageConflict{Sources: sources}
			pairs[key] = c
		}
		c.Tools = append(c.Tools, tool)
	}
	out := make([]PackageConflict, 0, len(pairs))
	for _, c := range pairs {
		sort.Strings(c.Tools)
		out = append(out, *c)
	}
	sort.SliceStable(out, func(i, j int) bool {
		return strings.Join(out[i].Sources, "|") < strings.Join(out[j].Sources, "|")
	})
	return out
}
