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
	// A tool_call hook alone can observe or annotate a call. Only a hook that
	// returns a true block decision replaces PiS approvals.
	blockSignalRE = regexp.MustCompile(`\bblock\s*:\s*true\b`)
	// relativeImportRE finds local module specifiers in import, export, and
	// require statements. Package specifiers are ignored.
	relativeImportRE = regexp.MustCompile(`(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](\.\.?/[^"']+)["']`)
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
	} else if idx := strings.LastIndex(s, "@"); idx > 0 {
		s = s[:idx]
	}
	clean := filepath.ToSlash(filepath.Clean(s))
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") || strings.Contains(clean, "/../") || strings.HasPrefix(clean, "/") || strings.ContainsRune(clean, 0) {
		return ""
	}
	return clean
}

func withinDir(root, target string) bool {
	rootAbs, err := filepath.Abs(root)
	if err != nil {
		return false
	}
	targetAbs, err := filepath.Abs(target)
	if err != nil {
		return false
	}
	if resolvedRoot, err := filepath.EvalSymlinks(rootAbs); err == nil {
		rootAbs = resolvedRoot
	}
	if resolvedTarget, err := filepath.EvalSymlinks(targetAbs); err == nil {
		targetAbs = resolvedTarget
	}
	rel, err := filepath.Rel(rootAbs, targetAbs)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func packageDirs(agentDir, workspace string, trusted bool, source string) []string {
	var dirs []string
	seen := map[string]bool{}
	addWithin := func(root, dir string) {
		if root == "" || dir == "" || seen[dir] {
			return
		}
		if !withinDir(root, dir) {
			return
		}
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			seen[dir] = true
			dirs = append(dirs, dir)
		}
	}
	addAbs := func(dir string) {
		if dir == "" || seen[dir] {
			return
		}
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			seen[dir] = true
			dirs = append(dirs, dir)
		}
	}
	if name := npmPackageName(source); name != "" {
		nodeModules := filepath.Join(agentDir, "npm", "node_modules")
		addWithin(nodeModules, filepath.Join(nodeModules, filepath.FromSlash(name)))
		if workspace != "" && trusted {
			wsNodeModules := filepath.Join(workspace, ".pi", "npm", "node_modules")
			addWithin(wsNodeModules, filepath.Join(wsNodeModules, filepath.FromSlash(name)))
		}
	}
	raw := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(source), "file:"))
	if raw != "" && !strings.Contains(raw, "://") && !strings.Contains(raw, "git+") {
		if filepath.IsAbs(raw) {
			addAbs(raw)
		} else if strings.HasPrefix(raw, ".") || strings.ContainsAny(raw, `/\`) {
			addWithin(agentDir, filepath.Join(agentDir, raw))
			if workspace != "" && trusted {
				addWithin(workspace, filepath.Join(workspace, raw))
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
		info, err := os.Lstat(path)
		if err != nil || !info.Mode().IsRegular() || info.Size() > 1<<20 || !withinDir(dir, path) {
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

// manifestExtensions returns the extension paths in package.json. The second
// result reports whether a pi manifest exists, so an explicit manifest with no
// extensions does not fall back to scanning helper files.
func manifestExtensions(dir string) ([]string, bool) {
	data, err := os.ReadFile(filepath.Join(dir, "package.json"))
	if err != nil {
		return nil, false
	}
	var root struct {
		Pi json.RawMessage `json:"pi"`
	}
	if json.Unmarshal(data, &root) != nil || len(root.Pi) == 0 || string(root.Pi) == "null" {
		return nil, false
	}
	var manifest struct {
		Extension  json.RawMessage `json:"extension"`
		Extensions json.RawMessage `json:"extensions"`
	}
	if json.Unmarshal(root.Pi, &manifest) != nil {
		return nil, true
	}
	out := []string{}
	for _, raw := range []json.RawMessage{manifest.Extension, manifest.Extensions} {
		if len(raw) == 0 {
			continue
		}
		var one string
		if json.Unmarshal(raw, &one) == nil {
			if strings.TrimSpace(one) != "" {
				out = append(out, one)
			}
			continue
		}
		var list []string
		if json.Unmarshal(raw, &list) == nil {
			for _, item := range list {
				if strings.TrimSpace(item) != "" {
					out = append(out, item)
				}
			}
		}
	}
	return out, true
}

func hasToolCallHook(dir string) bool {
	absDir, err := filepath.Abs(dir)
	if err != nil {
		return false
	}
	seen := map[string]bool{}
	queue := []string{}
	enqueue := func(path string) bool {
		if len(queue) >= 300 {
			return false
		}
		switch strings.ToLower(filepath.Ext(path)) {
		case ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs":
		default:
			return false
		}
		info, err := os.Lstat(path)
		if err != nil || !info.Mode().IsRegular() || info.Size() > 1<<20 {
			return false
		}
		abs, err := filepath.Abs(path)
		if err != nil || seen[abs] || !withinDir(absDir, abs) {
			return false
		}
		seen[abs] = true
		queue = append(queue, abs)
		return true
	}
	walk := func(root string) {
		_ = filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if d.IsDir() {
				if path != root && (d.Name() == "node_modules" || d.Name() == ".git" || strings.HasPrefix(d.Name(), ".")) {
					return filepath.SkipDir
				}
				return nil
			}
			if !enqueue(path) && len(queue) >= 300 {
				return filepath.SkipAll
			}
			return nil
		})
	}
	// Prefer the extension entry points from the pi manifest. Child helper
	// extensions in the same package are not loaded by pi, so they must not
	// classify the package as an approval guard unless the entry imports them.
	extensions, hasManifest := manifestExtensions(dir)
	if hasManifest && len(extensions) == 0 {
		return false
	}
	if len(extensions) == 0 {
		walk(absDir)
	} else {
		for _, rel := range extensions {
			rel = strings.TrimPrefix(filepath.Clean(filepath.FromSlash(rel)), string(filepath.Separator))
			target := filepath.Join(absDir, rel)
			if !withinDir(absDir, target) {
				continue
			}
			info, statErr := os.Lstat(target)
			if statErr != nil || info.Mode()&os.ModeSymlink != 0 {
				continue
			}
			if info.IsDir() {
				walk(target)
			} else {
				enqueue(target)
			}
		}
	}
	hasHook := false
	hasBlock := false
	for scanned := 0; scanned < 300 && len(queue) > 0; scanned++ {
		path := queue[0]
		queue = queue[1:]
		data, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		if toolCallRE.Match(data) {
			hasHook = true
		}
		if blockSignalRE.Match(data) {
			hasBlock = true
		}
		if hasHook && hasBlock {
			return true
		}
		for _, match := range relativeImportRE.FindAllStringSubmatch(string(data), -1) {
			next := resolveLocalImport(absDir, path, match[1])
			if next != "" {
				enqueue(next)
			}
		}
	}
	return false
}

// resolveLocalImport resolves a relative import or require specifier to one
// source file inside root. TypeScript and JavaScript extensions are tried when
// the specifier omits an extension or names a JavaScript output path.
func resolveLocalImport(root, fromFile, spec string) string {
	base := filepath.Join(filepath.Dir(fromFile), filepath.FromSlash(spec))
	candidates := []string{base}
	ext := strings.ToLower(filepath.Ext(base))
	if ext == "" {
		for _, suffix := range []string{".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"} {
			candidates = append(candidates, base+suffix)
		}
		for _, suffix := range []string{".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"} {
			candidates = append(candidates, filepath.Join(base, "index"+suffix))
		}
	} else if ext == ".js" || ext == ".jsx" || ext == ".mjs" || ext == ".cjs" {
		stem := strings.TrimSuffix(base, filepath.Ext(base))
		candidates = append(candidates, stem+".ts", stem+".tsx")
	}
	for _, candidate := range candidates {
		info, err := os.Lstat(candidate)
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		abs, err := filepath.Abs(candidate)
		if err != nil || !withinDir(root, abs) {
			continue
		}
		return abs
	}
	return ""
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
