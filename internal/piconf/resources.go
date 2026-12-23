package piconf

import (
	"encoding/json"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"pis/internal/jsonx"
)

func defaultsFrom(root map[string]any) Defaults {
	return Defaults{
		Provider: stringValue(root["defaultProvider"]),
		Model:    stringValue(root["defaultModel"]),
		Thinking: stringValue(root["defaultThinkingLevel"]),
	}
}

func providersFrom(path string, warnings []string) ([]Provider, []string) {
	root, jsonc, warn := readModels(path)
	if warn != nil {
		warnings = append(warnings, fmt.Sprintf("models.json: %v", warn))
	}
	if jsonc {
		warnings = append(warnings, "models.json uses comments or trailing commas; saving from PiS writes plain JSON.")
	}
	raw, _ := root["providers"].(map[string]any)
	out := make([]Provider, 0, len(raw))
	for id, value := range raw {
		entry, _ := value.(map[string]any)
		if entry == nil {
			continue
		}
		p := Provider{
			ID:        id,
			Name:      stringValue(entry["name"]),
			API:       stringValue(entry["api"]),
			BaseURL:   stringValue(entry["baseUrl"]),
			APIKeySet: stringValue(entry["apiKey"]) != "",
			APIKeyEnv: strings.HasPrefix(stringValue(entry["apiKey"]), "$"),
		}
		if list, ok := entry["models"].([]any); ok {
			for _, item := range list {
				m, _ := item.(map[string]any)
				if m == nil {
					continue
				}
				id := stringValue(m["id"])
				if id == "" {
					continue
				}
				p.Models = append(p.Models, ProviderModel{
					ID:            id,
					Name:          stringValue(m["name"]),
					ContextWindow: intValue(m["contextWindow"]),
					MaxTokens:     intValue(m["maxTokens"]),
					Reasoning:     m["reasoning"] == true,
				})
			}
		}
		sort.Slice(p.Models, func(i, j int) bool { return p.Models[i].ID < p.Models[j].ID })
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, warnings
}

type sourceDir struct {
	path      string
	source    string
	active    bool
	ref       string
	project   bool
	overrides []string
	base      string
}

func resourcePatterns(root map[string]any, key string) []string {
	var out []string
	for _, raw := range resourcePaths(root, key) {
		raw = strings.TrimSpace(raw)
		if strings.HasPrefix(raw, "!") || strings.HasPrefix(raw, "+") || strings.HasPrefix(raw, "-") {
			out = append(out, raw)
		}
	}
	return out
}

func discoverSkills(user, project map[string]any, agentDir, ws string, trusted bool) []Resource {
	userPatterns := resourcePatterns(user, "skills")
	projectPatterns := resourcePatterns(project, "skills")
	dirs := []sourceDir{{
		path: filepath.Join(agentDir, "skills"), source: "user", active: true,
		base: agentDir, overrides: userPatterns,
	}}
	if home, err := os.UserHomeDir(); err == nil {
		agentsDir := filepath.Join(home, ".agents", "skills")
		dirs = append(dirs, sourceDir{
			path: agentsDir, source: "agents", active: true,
			base: agentDir, overrides: userPatterns,
		})
	}
	var unresolved []Resource
	if ws != "" {
		if trusted {
			projectBase := filepath.Join(ws, ".pi")
			dirs = append(dirs, sourceDir{
				path: filepath.Join(projectBase, "skills"), source: "project", active: true,
				project: true, base: projectBase, overrides: projectPatterns,
			})
			for current := ws; ; current = filepath.Dir(current) {
				agentsDir := filepath.Join(current, ".agents", "skills")
				dirs = append(dirs, sourceDir{
					path: agentsDir, source: "project", active: true, project: true,
					base: projectBase, overrides: projectPatterns,
				})
				if _, err := os.Stat(filepath.Join(current, ".git")); err == nil {
					break
				}
				parent := filepath.Dir(current)
				if parent == current {
					break
				}
			}
		} else {
			unresolved = configuredEntries(project, "skills", filepath.Join(ws, ".pi"))
		}
	}
	dirs = append(dirs, configuredDirs(user, "skills", agentDir, "configured", true, false)...)
	if ws != "" && trusted {
		dirs = append(dirs, configuredDirs(project, "skills", filepath.Join(ws, ".pi"), "configured", true, true)...)
	}
	out := skillsIn(dirs)
	return append(out, unresolved...)
}

func discoverExtensions(user, project map[string]any, agentDir, ws string, trusted bool) []Resource {
	userPatterns := resourcePatterns(user, "extensions")
	projectPatterns := resourcePatterns(project, "extensions")
	dirs := []sourceDir{{
		path: filepath.Join(agentDir, "extensions"), source: "user", active: true,
		base: agentDir, overrides: userPatterns,
	}}
	var unresolved []Resource
	if ws != "" {
		if trusted {
			projectBase := filepath.Join(ws, ".pi")
			dirs = append(dirs, sourceDir{
				path: filepath.Join(projectBase, "extensions"), source: "project", active: true,
				project: true, base: projectBase, overrides: projectPatterns,
			})
		} else {
			unresolved = configuredEntries(project, "extensions", filepath.Join(ws, ".pi"))
		}
	}
	dirs = append(dirs, configuredDirs(user, "extensions", agentDir, "configured", true, false)...)
	if ws != "" && trusted {
		dirs = append(dirs, configuredDirs(project, "extensions", filepath.Join(ws, ".pi"), "configured", true, true)...)
	}
	out := extensionsIn(dirs)
	return append(out, unresolved...)
}

// configuredDirs limits project-controlled lists to 500 entries.
func configuredDirs(root map[string]any, key, base, source string, active, project bool) []sourceDir {
	patterns := resourcePatterns(root, key)
	var out []sourceDir
	for _, raw := range resourcePaths(root, key) {
		if len(out) >= 500 {
			break
		}
		raw = strings.TrimSpace(raw)
		if strings.HasPrefix(raw, "-") {
			rest := strings.TrimSpace(raw[1:])
			if rest == "" || strings.ContainsAny(rest, "*?") ||
				key == "extensions" && strings.HasPrefix(rest, "builtin:") {
				continue
			}
			path := resolvePath(base, rest)
			if path == "" {
				continue
			}
			out = append(out, sourceDir{
				path: path, source: source, active: false, ref: raw, project: project,
				base: base, overrides: patterns,
			})
			continue
		}
		if isResourcePattern(raw) || key == "extensions" && skipExtensionEntry(raw) {
			continue
		}
		path := resolvePath(base, raw)
		if path == "" {
			continue
		}
		out = append(out, sourceDir{
			path: path, source: source, active: active, ref: raw, project: project,
			base: base, overrides: patterns,
		})
	}
	return out
}

// configuredEntries lists project paths without reading or walking them before project trust.
func configuredEntries(root map[string]any, key, base string) []Resource {
	var out []Resource
	for _, raw := range resourcePaths(root, key) {
		if len(out) >= 500 {
			break
		}
		if isResourcePattern(raw) || key == "extensions" && skipExtensionEntry(raw) {
			continue
		}
		path := resolvePath(base, raw)
		if path == "" {
			continue
		}
		out = append(out, Resource{
			Name:    filepath.Base(path),
			Path:    path,
			Source:  "configured",
			Project: true,
			Ref:     raw,
		})
	}
	return out
}

func isResourcePattern(raw string) bool {
	raw = strings.TrimSpace(raw)
	return strings.HasPrefix(raw, "!") || strings.HasPrefix(raw, "+") ||
		strings.HasPrefix(raw, "-") || strings.ContainsAny(raw, "*?")
}

func skipExtensionEntry(raw string) bool {
	raw = strings.TrimSpace(raw)
	return strings.HasPrefix(raw, "builtin:") || isResourcePattern(raw)
}

func resolvePath(base, path string) string {
	path = strings.TrimSpace(path)
	if path == "" {
		return ""
	}
	if path == "~" {
		home, err := os.UserHomeDir()
		if err != nil {
			return ""
		}
		return home
	}
	if strings.HasPrefix(path, "~/") {
		home, err := os.UserHomeDir()
		if err != nil {
			return ""
		}
		return filepath.Join(home, path[2:])
	}
	if filepath.IsAbs(path) {
		return filepath.Clean(path)
	}
	return filepath.Join(base, path)
}

func skillsIn(dirs []sourceDir) []Resource {
	var out []Resource
	seen := map[string]bool{}
	for _, dir := range dirs {
		if len(out) >= 1000 {
			break
		}
		entries := skillFiles(dir.path)
		added := 0
		for _, skillPath := range entries {
			key := filepath.Clean(skillPath)
			if seen[key] {
				continue
			}
			skillFile := filepath.Join(skillPath, "SKILL.md")
			if info, err := os.Stat(skillPath); err == nil && !info.IsDir() {
				skillFile = skillPath
			}
			name, description := readSkill(skillFile)
			if description == "" {
				continue
			}
			seen[key] = true
			if name == "" {
				name = strings.TrimSuffix(filepath.Base(skillPath), filepath.Ext(skillPath))
			}
			active := dir.active && enabledByOverrides(skillFile, dir.overrides, dir.base)
			added++
			out = append(out, Resource{
				Name:        name,
				Description: description,
				Path:        skillPath,
				Source:      dir.source,
				Project:     dir.project,
				Active:      active,
				Ref:         dir.ref,
			})
		}
		if added == 0 && dir.ref != "" {
			key := filepath.Clean(dir.path)
			if !seen[key] {
				seen[key] = true
				out = append(out, Resource{
					Name:    filepath.Base(dir.path),
					Path:    dir.path,
					Source:  dir.source,
					Project: dir.project,
					Ref:     dir.ref,
				})
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Source != out[j].Source {
			return out[i].Source < out[j].Source
		}
		return out[i].Name < out[j].Name
	})
	return out
}

// skillFiles walks a root directory and limits depth, visited directories, and result count.
func skillFiles(root string) []string {
	info, err := os.Stat(root)
	if err != nil {
		return nil
	}
	if !info.IsDir() {
		if filepath.Base(root) == "SKILL.md" {
			return []string{filepath.Dir(root)}
		}
		if strings.EqualFold(filepath.Ext(root), ".md") {
			return []string{root}
		}
		return nil
	}
	var out []string
	visited := map[string]bool{}
	var walk func(path string, depth int)
	walk = func(path string, depth int) {
		if depth > 8 || len(out) >= 500 {
			return
		}
		real, err := filepath.EvalSymlinks(path)
		if err != nil {
			real = path
		}
		if visited[real] {
			return
		}
		visited[real] = true
		info, err := os.Stat(path)
		if err != nil || !info.IsDir() {
			return
		}
		if _, err := os.Stat(filepath.Join(path, "SKILL.md")); err == nil {
			out = append(out, path)
			return
		}
		entries, err := os.ReadDir(path)
		if err != nil {
			return
		}
		for _, entry := range entries {
			if len(out) >= 500 {
				return
			}
			name := entry.Name()
			child := filepath.Join(path, name)
			if entry.IsDir() || entry.Type()&os.ModeSymlink != 0 {
				switch name {
				case "node_modules", ".git", "scripts", "references", "assets":
					continue
				}
				if entry.Type()&os.ModeSymlink != 0 {
					target, err := os.Stat(child)
					if err == nil && !target.IsDir() {
						if depth == 0 && strings.EqualFold(filepath.Ext(name), ".md") {
							out = append(out, child)
						}
						continue
					}
				}
				walk(child, depth+1)
				continue
			}
			if depth == 0 && strings.EqualFold(filepath.Ext(name), ".md") {
				out = append(out, child)
			}
		}
	}
	walk(root, 0)
	return out
}

func readSkill(path string) (string, string) {
	file, err := os.Open(path)
	if err != nil {
		return "", ""
	}
	defer file.Close()
	buf := make([]byte, 32*1024)
	n, _ := file.Read(buf)
	text := strings.TrimPrefix(strings.ReplaceAll(string(buf[:n]), "\r\n", "\n"), "\ufeff")
	lines := strings.Split(text, "\n")
	if len(lines) < 3 || strings.TrimSpace(lines[0]) != "---" {
		return "", ""
	}
	var name, description string
	for i := 1; i < len(lines); i++ {
		line := lines[i]
		if strings.TrimSpace(line) == "---" {
			break
		}
		key, value, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		value = strings.TrimSpace(value)
		if strings.HasPrefix(value, ">") || strings.HasPrefix(value, "|") {
			var parts []string
			for i+1 < len(lines) && (strings.HasPrefix(lines[i+1], " ") || strings.HasPrefix(lines[i+1], "\t")) {
				i++
				parts = append(parts, strings.TrimSpace(lines[i]))
			}
			value = strings.Join(parts, " ")
		}
		value = strings.Trim(value, `"'`)
		switch key {
		case "name":
			name = value
		case "description":
			description = value
		}
	}
	if len([]rune(description)) > 280 {
		description = string([]rune(description)[:279]) + "…"
	}
	return name, description
}

func extensionsIn(dirs []sourceDir) []Resource {
	var out []Resource
	seen := map[string]bool{}
	add := func(path, name, source, ref string, project, active bool) {
		key := filepath.Clean(path)
		if seen[key] || len(out) >= 2000 {
			return
		}
		seen[key] = true
		out = append(out, Resource{
			Name:    name,
			Path:    path,
			Source:  source,
			Project: project,
			Active:  active,
			Ref:     ref,
		})
	}
	for _, dir := range dirs {
		info, err := os.Stat(dir.path)
		if err != nil {
			if dir.ref != "" {
				add(dir.path, filepath.Base(dir.path), dir.source, dir.ref, dir.project, false)
			}
			continue
		}
		if !info.IsDir() {
			valid := isExtensionFile(info.Name())
			if dir.ref == "" && !valid {
				continue
			}
			active := dir.active && valid && enabledByOverrides(dir.path, dir.overrides, dir.base)
			add(dir.path, strings.TrimSuffix(filepath.Base(dir.path), filepath.Ext(dir.path)), dir.source, dir.ref, dir.project, active)
			continue
		}
		if dir.ref != "" && isExtensionDir(dir.path) {
			active := dir.active && enabledByOverrides(dir.path, dir.overrides, dir.base)
			add(dir.path, filepath.Base(dir.path), dir.source, dir.ref, dir.project, active)
			continue
		}
		entries, err := os.ReadDir(dir.path)
		if err != nil {
			if dir.ref != "" {
				add(dir.path, filepath.Base(dir.path), dir.source, dir.ref, dir.project, false)
			}
			continue
		}
		added := 0
		for _, entry := range entries {
			if strings.HasPrefix(entry.Name(), ".") || added >= 500 {
				continue
			}
			path := filepath.Join(dir.path, entry.Name())
			name := strings.TrimSuffix(entry.Name(), filepath.Ext(entry.Name()))
			if entry.IsDir() {
				valid := isExtensionDir(path)
				if dir.ref == "" && !valid {
					continue
				}
				active := dir.active && valid && enabledByOverrides(path, dir.overrides, dir.base)
				add(path, entry.Name(), dir.source, dir.ref, dir.project, active)
				added++
				continue
			}
			valid := isExtensionFile(entry.Name())
			if dir.ref == "" && !valid {
				continue
			}
			active := dir.active && valid && enabledByOverrides(path, dir.overrides, dir.base)
			add(path, name, dir.source, dir.ref, dir.project, active)
			added++
		}
		if added == 0 && dir.ref != "" {
			add(dir.path, filepath.Base(dir.path), dir.source, dir.ref, dir.project, false)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Source != out[j].Source {
			return out[i].Source < out[j].Source
		}
		return out[i].Name < out[j].Name
	})
	return out
}

// enabledByOverrides evaluates resource patterns in pi's order:
// glob exclusions first, exact inclusions second, and exact exclusions last.
func enabledByOverrides(filePath string, overrides []string, base string) bool {
	if len(overrides) == 0 {
		return true
	}
	target := newMatchTarget(filePath, base)
	enabled := true
	for _, raw := range overrides {
		raw = strings.TrimSpace(raw)
		if strings.HasPrefix(raw, "!") && matchesResourceGlob(target, raw[1:]) {
			enabled = false
		}
	}
	for _, raw := range overrides {
		raw = strings.TrimSpace(raw)
		if strings.HasPrefix(raw, "+") && matchesResourceExact(target, raw[1:]) {
			enabled = true
		}
	}
	for _, raw := range overrides {
		raw = strings.TrimSpace(raw)
		if strings.HasPrefix(raw, "-") && matchesResourceExact(target, raw[1:]) {
			enabled = false
		}
	}
	return enabled
}

type matchTarget struct {
	rel        string
	name       string
	abs        string
	parentRel  string
	parentName string
	parentAbs  string
	hasParent  bool
}

func newMatchTarget(filePath, base string) matchTarget {
	filePath = filepath.Clean(filePath)
	base = filepath.Clean(base)
	rel, err := filepath.Rel(base, filePath)
	if err != nil {
		rel = filePath
	}
	target := matchTarget{
		rel:  filepath.ToSlash(rel),
		name: filepath.Base(filePath),
		abs:  filepath.ToSlash(filePath),
	}
	if target.name == "SKILL.md" {
		parent := filepath.Dir(filePath)
		parentRel, err := filepath.Rel(base, parent)
		if err != nil {
			parentRel = parent
		}
		target.parentRel = filepath.ToSlash(parentRel)
		target.parentName = filepath.Base(parent)
		target.parentAbs = filepath.ToSlash(parent)
		target.hasParent = true
	}
	return target
}

func normalizeResourcePattern(pattern string) string {
	pattern = strings.TrimSpace(pattern)
	if pattern == "" {
		return ""
	}
	pattern = strings.ReplaceAll(pattern, "\\", "/")
	if pattern == "~" || strings.HasPrefix(pattern, "~/") {
		if home, err := os.UserHomeDir(); err == nil {
			if pattern == "~" {
				pattern = filepath.ToSlash(home)
			} else {
				pattern = filepath.ToSlash(filepath.Join(home, pattern[2:]))
			}
		}
	}
	pattern = strings.TrimPrefix(pattern, "./")
	if pattern == "" || pattern == "." {
		return ""
	}
	return path.Clean(pattern)
}

func matchesResourceExact(target matchTarget, pattern string) bool {
	pattern = normalizeResourcePattern(pattern)
	if pattern == "" {
		return false
	}
	if pattern == target.rel || pattern == target.abs {
		return true
	}
	return target.hasParent && (pattern == target.parentRel || pattern == target.parentAbs)
}

func matchesResourceGlob(target matchTarget, pattern string) bool {
	pattern = normalizeResourcePattern(pattern)
	if pattern == "" {
		return false
	}
	matcher, err := resourceGlobRegexp(pattern)
	if err != nil {
		return false
	}
	if matcher.MatchString(target.rel) || matcher.MatchString(target.name) || matcher.MatchString(target.abs) {
		return true
	}
	return target.hasParent &&
		(matcher.MatchString(target.parentRel) || matcher.MatchString(target.parentName) || matcher.MatchString(target.parentAbs))
}

func resourceGlobRegexp(pattern string) (*regexp.Regexp, error) {
	runes := []rune(pattern)
	var out strings.Builder
	out.WriteString("^")
	for i := 0; i < len(runes); {
		switch runes[i] {
		case '*':
			j := i
			for j < len(runes) && runes[j] == '*' {
				j++
			}
			if j-i >= 2 {
				if j < len(runes) && runes[j] == '/' {
					out.WriteString("(?:[^/]+/)*")
					j++
				} else {
					out.WriteString(".*")
				}
			} else {
				out.WriteString("[^/]*")
			}
			i = j
		case '?':
			out.WriteString("[^/]")
			i++
		case '[':
			end := -1
			for j := i + 1; j < len(runes); j++ {
				if runes[j] == ']' {
					end = j
					break
				}
			}
			if end < 0 {
				out.WriteString(`\[`)
				i++
				continue
			}
			class := string(runes[i+1 : end])
			if strings.HasPrefix(class, "!") {
				class = "^" + class[1:]
			}
			out.WriteByte('[')
			out.WriteString(class)
			out.WriteByte(']')
			i = end + 1
		default:
			out.WriteString(regexp.QuoteMeta(string(runes[i])))
			i++
		}
	}
	out.WriteString("$")
	return regexp.Compile(out.String())
}

func isExtensionDir(path string) bool {
	for _, name := range []string{"index.ts", "index.js"} {
		if info, err := os.Stat(filepath.Join(path, name)); err == nil && !info.IsDir() {
			return true
		}
	}
	data, exists, err := jsonx.ReadFile(filepath.Join(path, "package.json"), 1<<20)
	if err != nil || !exists {
		return false
	}
	var manifest struct {
		Pi struct {
			Extensions any `json:"extensions"`
		} `json:"pi"`
	}
	if json.Unmarshal(data, &manifest) != nil {
		return false
	}
	return manifest.Pi.Extensions != nil
}

func isExtensionFile(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".ts", ".js":
		return true
	}
	return false
}

func packagesFrom(user, project map[string]any, trusted bool) []Package {
	var out []Package
	for _, item := range packageEntries(user["packages"]) {
		if len(out) >= 500 {
			break
		}
		if source := packageSource(item); source != "" {
			out = append(out, Package{Source: source, Active: true})
		}
	}
	for _, item := range packageEntries(project["packages"]) {
		if len(out) >= 1000 {
			break
		}
		if source := packageSource(item); source != "" {
			out = append(out, Package{Source: source, Project: true, Active: trusted})
		}
	}
	return out
}

func packageEntries(value any) []any {
	if list, ok := value.([]any); ok {
		return list
	}
	return nil
}

func packageSource(value any) string {
	switch item := value.(type) {
	case string:
		return item
	case map[string]any:
		return stringValue(item["source"])
	}
	return ""
}
