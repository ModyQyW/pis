package piconf

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"pis/internal/jsonx"
	"pis/internal/settings"
	"pis/internal/trust"
)

// SetDefaults writes startup model choices to user settings.
// Empty values remove the key so pi uses its automatic choice.
func (s *Service) SetDefaults(provider, model, thinking string) error {
	provider = strings.TrimSpace(provider)
	model = strings.TrimSpace(model)
	thinking = strings.TrimSpace(thinking)
	if !validThinking(thinking) {
		return fmt.Errorf("unknown thinking level %q", thinking)
	}
	if len(provider) > 200 || len(model) > 200 {
		return errors.New("provider or model name is too long")
	}
	if (provider == "") != (model == "") {
		return errors.New("set both the default provider and model, or neither")
	}
	return s.updateSettings(func(root map[string]any) error {
		setOrDelete(root, "defaultProvider", provider)
		setOrDelete(root, "defaultModel", model)
		setOrDelete(root, "defaultThinkingLevel", thinking)
		return nil
	})
}

// SaveProvider creates or updates a provider in models.json.
func (s *Service) SaveProvider(in ProviderInput) error {
	in.ID = strings.TrimSpace(in.ID)
	in.Name = strings.TrimSpace(in.Name)
	in.API = strings.TrimSpace(in.API)
	in.BaseURL = strings.TrimSpace(in.BaseURL)
	in.APIKey = strings.TrimSpace(in.APIKey)
	if !validProviderID(in.ID) {
		return fmt.Errorf("invalid provider id %q", in.ID)
	}
	if len(in.Name) > 200 || len(in.API) > 80 || len(in.BaseURL) > 2048 || len(in.APIKey) > 8192 {
		return errors.New("provider field is too long")
	}
	if in.BaseURL != "" && !strings.HasPrefix(in.BaseURL, "http://") && !strings.HasPrefix(in.BaseURL, "https://") {
		return errors.New("base URL must start with http:// or https://")
	}
	if in.ClearKey && in.APIKey != "" {
		return errors.New("type a new key or remove the stored key, not both")
	}
	if len(in.Models) > 500 {
		return errors.New("too many models")
	}
	models := make([]ProviderModel, 0, len(in.Models))
	seen := map[string]bool{}
	for _, m := range in.Models {
		m.ID = strings.TrimSpace(m.ID)
		m.Name = strings.TrimSpace(m.Name)
		if m.ID == "" {
			return errors.New("every model needs an id")
		}
		if len(m.ID) > 200 || len(m.Name) > 200 {
			return fmt.Errorf("model %q has a long id or name", m.ID)
		}
		if seen[m.ID] {
			return fmt.Errorf("duplicate model %q", m.ID)
		}
		seen[m.ID] = true
		if m.ContextWindow < 0 || m.MaxTokens < 0 {
			return fmt.Errorf("model %q has a negative token count", m.ID)
		}
		models = append(models, m)
	}
	dir, err := agentDir()
	if err != nil {
		return err
	}
	path := filepath.Join(dir, "models.json")
	return updateModels(path, func(root map[string]any) error {
		rawProviders, ok := root["providers"]
		if !ok {
			rawProviders = map[string]any{}
			root["providers"] = rawProviders
		}
		providers, ok := rawProviders.(map[string]any)
		if !ok {
			return errors.New("models.json has an unexpected providers shape; edit it by hand")
		}
		entry, _ := providers[in.ID].(map[string]any)
		if in.Create && entry != nil {
			return fmt.Errorf("provider %q already exists", in.ID)
		}
		existing := entry != nil
		if entry == nil {
			if in.BaseURL == "" || len(models) == 0 {
				return errors.New("a new provider needs a base URL and at least one model")
			}
			entry = map[string]any{}
		}
		// Keep stored text fields when the input field is empty.
		if in.Name != "" {
			entry["name"] = in.Name
		}
		if in.API != "" {
			entry["api"] = in.API
		}
		if in.BaseURL != "" {
			entry["baseUrl"] = in.BaseURL
		}
		if in.APIKey != "" {
			entry["apiKey"] = in.APIKey
		}
		if in.ClearKey {
			delete(entry, "apiKey")
		}
		// A nil Models list keeps the stored models; an empty non-nil list
		// removes them.
		if !existing && in.Models == nil && len(models) > 0 {
			in.Models = models
		}
		if in.Models != nil {
			if len(models) > 0 {
				old := map[string]map[string]any{}
				if raw, exists := entry["models"]; exists {
					list, ok := raw.([]any)
					if !ok {
						return errors.New("models.json has an unexpected models shape; edit it by hand")
					}
					for _, item := range list {
						m, ok := item.(map[string]any)
						if !ok {
							return errors.New("models.json has an unexpected model entry; edit it by hand")
						}
						id, ok := m["id"].(string)
						if !ok || id == "" {
							return errors.New("models.json has a model without a string id; edit it by hand")
						}
						old[id] = m
					}
				}
				next := make([]any, 0, len(models))
				for _, m := range models {
					model := old[m.ID]
					if model == nil {
						model = map[string]any{}
					}
					model["id"] = m.ID
					setOrDelete(model, "name", m.Name)
					if m.ContextWindow > 0 {
						model["contextWindow"] = m.ContextWindow
					} else {
						delete(model, "contextWindow")
					}
					if m.MaxTokens > 0 {
						model["maxTokens"] = m.MaxTokens
					} else {
						delete(model, "maxTokens")
					}
					if m.Reasoning {
						model["reasoning"] = true
					} else {
						delete(model, "reasoning")
					}
					next = append(next, model)
				}
				entry["models"] = next
			} else {
				delete(entry, "models")
			}
		} else if !existing {
			return errors.New("a new provider needs a base URL and at least one model")
		}
		providers[in.ID] = entry
		root["providers"] = providers
		return nil
	})
}

// RemoveProvider deletes a provider from models.json.
func (s *Service) RemoveProvider(id string) error {
	id = strings.TrimSpace(id)
	if !validProviderID(id) {
		return fmt.Errorf("invalid provider id %q", id)
	}
	dir, err := agentDir()
	if err != nil {
		return err
	}
	path := filepath.Join(dir, "models.json")
	return updateModels(path, func(root map[string]any) error {
		raw, ok := root["providers"]
		if !ok {
			return nil
		}
		providers, ok := raw.(map[string]any)
		if !ok {
			return errors.New("models.json has an unexpected providers shape; edit it by hand")
		}
		delete(providers, id)
		root["providers"] = providers
		return nil
	})
}

// AddPath adds a skill or extension path to user settings.
func (s *Service) AddPath(kind, path string) error {
	key, err := resourceKey(kind)
	if err != nil {
		return err
	}
	path = strings.TrimSpace(path)
	if path == "" || len(path) > 4096 || strings.ContainsAny(path, "\r\n") {
		return errors.New("invalid path")
	}
	return s.updateSettings(func(root map[string]any) error {
		list := resourcePaths(root, key)
		for _, item := range list {
			if item == path {
				return nil
			}
		}
		setResourcePaths(root, key, append(append([]string{}, list...), path))
		return nil
	})
}

// RemovePath removes a configured skill or extension path from user settings.
func (s *Service) RemovePath(kind, path string) error {
	key, err := resourceKey(kind)
	if err != nil {
		return err
	}
	path = strings.TrimSpace(path)
	if len(path) > 4096 {
		return errors.New("invalid path")
	}
	return s.updateSettings(func(root map[string]any) error {
		list := resourcePaths(root, key)
		next := make([]string, 0, len(list))
		for _, item := range list {
			if item != path {
				next = append(next, item)
			}
		}
		setResourcePaths(root, key, next)
		return nil
	})
}

// AddPackage adds a package source to user settings.
func (s *Service) AddPackage(source string) error {
	source = strings.TrimSpace(source)
	if source == "" || len(source) > 1024 || strings.ContainsAny(source, "\r\n") {
		return errors.New("invalid package source")
	}
	return s.updateSettings(func(root map[string]any) error {
		list := packageEntries(root["packages"])
		for _, item := range list {
			if packageSource(item) == source {
				return nil
			}
		}
		root["packages"] = append(list, source)
		return nil
	})
}

// RemovePackage removes a package source from user settings.
func (s *Service) RemovePackage(source string) error {
	source = strings.TrimSpace(source)
	return s.updateSettings(func(root map[string]any) error {
		list := packageEntries(root["packages"])
		next := make([]any, 0, len(list))
		for _, item := range list {
			if packageSource(item) != source {
				next = append(next, item)
			}
		}
		if len(next) == 0 {
			delete(root, "packages")
		} else {
			root["packages"] = next
		}
		return nil
	})
}

// SetResourceEnabled toggles one skill or extension in user or project settings.
// It returns the refreshed snapshot.
// Project changes require trust.
func (s *Service) SetResourceEnabled(workspace, kind, path string, project, enabled bool) (Snapshot, error) {
	agentDir, err := agentDir()
	if err != nil {
		return Snapshot{}, err
	}
	abs := ""
	trusted := false
	if ws := strings.TrimSpace(workspace); ws != "" {
		if normalized, err := filepath.Abs(ws); err == nil {
			if resolved, err := filepath.EvalSymlinks(normalized); err == nil {
				normalized = resolved
			}
			abs = normalized
			var decisions map[string]settings.TrustDecision
			var fingerprints map[string]string
			if s.store != nil {
				snap := s.store.Snapshot()
				decisions = snap.Trust
				fingerprints = snap.TrustResources
			}
			trusted = trust.Inspect(abs, agentDir, decisions, fingerprints).Effective
		}
	}
	if _, err := SetResourceEnabled(agentDir, abs, trusted, kind, path, project, enabled); err != nil {
		return Snapshot{}, err
	}
	return s.Inspect(workspace)
}

// DisablePackage marks one configured package inactive in pi settings.
// It writes autoload=false and removes the package resource lists.
// It uses the settings file lock and keeps unknown fields.
// Project settings change only for a trusted workspace, and installed package files remain on disk.
func DisablePackage(agentDir, workspace string, trusted bool, source string) (bool, error) {
	source = strings.TrimSpace(source)
	if source == "" || len(source) > 1024 || strings.ContainsAny(source, "\r\n") {
		return false, errors.New("invalid package source")
	}
	changedAny := false
	if workspace != "" && trusted {
		ws := canonicalWorkspace(workspace)
		if err := rejectProjectConfigSymlinks(ws); err != nil {
			return false, err
		}
		changed, err := disableInSettings(filepath.Join(ws, ".pi", "settings.json"), source, false)
		if err != nil {
			return false, err
		}
		changedAny = changed
	}
	changed, err := disableInSettings(filepath.Join(agentDir, "settings.json"), source, true)
	if err != nil {
		return false, err
	}
	if changed {
		changedAny = true
	}
	if !changedAny {
		return false, errors.New("package is not configured in pi settings")
	}
	return true, nil
}

// SetResourceEnabled adds or removes an exact exclusion for a discovered resource.
// A disabled path gets a -path entry.
// Enabling removes exclusions and adds +path unless the path is already listed.
// An untrusted project writes nothing.
func SetResourceEnabled(agentDir, workspace string, trusted bool, kind, path string, project, enabled bool) (bool, error) {
	switch kind {
	case "skills", "extensions", "prompts", "themes":
	default:
		return false, fmt.Errorf("unknown resource kind %q", kind)
	}
	path = strings.TrimSpace(path)
	if path == "" || len(path) > 1024 || strings.ContainsAny(path, "\r\n") {
		return false, errors.New("invalid resource path")
	}
	if !filepath.IsAbs(path) {
		abs, err := filepath.Abs(path)
		if err != nil {
			return false, err
		}
		path = abs
	}
	path = filepath.Clean(path)
	base := agentDir
	target := filepath.Join(agentDir, "settings.json")
	if project {
		if strings.TrimSpace(workspace) == "" || !trusted {
			return false, errors.New("trust the project before changing its resources")
		}
		workspace = canonicalWorkspace(workspace)
		if err := rejectProjectConfigSymlinks(workspace); err != nil {
			return false, err
		}
		base = filepath.Join(workspace, ".pi")
		target = filepath.Join(base, "settings.json")
	}
	changed := false
	err := jsonx.WithFileLock(target, func() error {
		root, exists, err := readObjectStrict(target)
		if err != nil {
			return err
		}
		if !exists {
			root = map[string]any{}
		}
		list := resourcePaths(root, kind)
		next := make([]string, 0, len(list)+2)
		hasPositive := false
		hasPlus := false
		excluded := false
		negative := "-" + path
		positive := "+" + path
		for _, entry := range list {
			raw := strings.TrimSpace(entry)
			sign := byte(0)
			rest := raw
			if len(raw) > 0 && (raw[0] == '!' || raw[0] == '+' || raw[0] == '-') {
				sign = raw[0]
				rest = strings.TrimSpace(raw[1:])
			}
			if sign == '!' {
				next = append(next, entry)
				continue
			}
			if rest == "" {
				next = append(next, entry)
				continue
			}
			candidate := resolvePath(base, rest)
			if candidate == "" || filepath.Clean(candidate) != path {
				next = append(next, entry)
				continue
			}
			switch sign {
			case '-':
				if enabled {
					changed = true
					continue
				}
				excluded = true
				next = append(next, entry)
			case '+':
				hasPositive = true
				hasPlus = true
				if !enabled {
					changed = true
					continue
				}
				next = append(next, entry)
			default:
				hasPositive = true
				if !enabled {
					changed = true
					continue
				}
				next = append(next, entry)
			}
		}
		if !enabled {
			if !excluded {
				next = append(next, negative)
				changed = true
			}
		} else if hasPlus {
			// An exact inclusion overrides every glob exclusion.
		} else if hasPositive {
			if resourceGlobExcluded(next, kind, path, base) {
				next = append(next, positive)
				changed = true
			}
		} else if autoResourcePath(agentDir, workspace, kind, path, project) {
			next = append(next, positive)
			changed = true
		} else {
			next = append(next, path)
			changed = true
			if resourceGlobExcluded(next, kind, path, base) {
				next = append(next, positive)
				changed = true
			}
		}
		if !changed {
			return nil
		}
		setResourcePaths(root, kind, next)
		if project {
			return writeObjectAt(target, root, false)
		}
		return writeObject(target, root)
	})
	return changed, err
}

func disableInSettings(path, source string, followSymlink bool) (bool, error) {
	changed := false
	err := jsonx.WithFileLock(path, func() error {
		root, exists, err := readObjectStrict(path)
		if err != nil {
			return err
		}
		if !exists {
			return nil
		}
		packages, ok := root["packages"].([]any)
		if !ok {
			return nil
		}
		next := append([]any(nil), packages...)
		for i, raw := range next {
			switch v := raw.(type) {
			case string:
				if strings.TrimSpace(v) == source {
					next[i] = map[string]any{"source": source, "autoload": false}
					changed = true
				}
			case map[string]any:
				entrySource, _ := v["source"].(string)
				if strings.TrimSpace(entrySource) != source {
					continue
				}
				v["autoload"] = false
				for _, key := range []string{"extensions", "skills", "prompts", "themes"} {
					delete(v, key)
				}
				next[i] = v
				changed = true
			}
		}
		if !changed {
			return nil
		}
		root["packages"] = next
		return writeObjectAt(path, root, followSymlink)
	})
	return changed, err
}

func (s *Service) updateSettings(fn func(map[string]any) error) error {
	dir, err := agentDir()
	if err != nil {
		return err
	}
	path := filepath.Join(dir, "settings.json")
	return jsonx.WithFileLock(path, func() error {
		root, _, err := readObjectStrict(path)
		if err != nil {
			return err
		}
		if err := fn(root); err != nil {
			return err
		}
		return writeObject(path, root)
	})
}

func resourcePaths(root map[string]any, key string) []string {
	switch value := root[key].(type) {
	case []any:
		return stringList(value)
	case map[string]any:
		if key == "skills" {
			return stringList(value["customDirectories"])
		}
	}
	return nil
}

func setResourcePaths(root map[string]any, key string, paths []string) {
	var list any
	if len(paths) > 0 {
		items := make([]any, 0, len(paths))
		for _, path := range paths {
			items = append(items, path)
		}
		list = items
	}
	if key == "skills" {
		if object, ok := root[key].(map[string]any); ok {
			if list == nil {
				delete(object, "customDirectories")
			} else {
				object["customDirectories"] = list
			}
			root[key] = object
			return
		}
	}
	if list == nil {
		delete(root, key)
	} else {
		root[key] = list
	}
}

func resourceKey(kind string) (string, error) {
	switch kind {
	case "skills":
		return "skills", nil
	case "extensions":
		return "extensions", nil
	}
	return "", fmt.Errorf("unknown resource kind %q", kind)
}

func resourceGlobExcluded(entries []string, kind, target, base string) bool {
	filePaths := []string{target}
	if kind == "skills" {
		filePaths = append(filePaths, filepath.Join(target, "SKILL.md"))
	}
	for _, raw := range entries {
		raw = strings.TrimSpace(raw)
		if !strings.HasPrefix(raw, "!") {
			continue
		}
		pattern := raw[1:]
		for _, filePath := range filePaths {
			if matchesResourceGlob(newMatchTarget(filePath, base), pattern) {
				return true
			}
		}
	}
	return false
}

func autoResourcePath(agentDir, workspace, kind, target string, project bool) bool {
	if project {
		if strings.TrimSpace(workspace) == "" {
			return false
		}
		base, err := filepath.Abs(workspace)
		if err != nil {
			return false
		}
		if kind != "skills" {
			return pathWithin(filepath.Join(base, ".pi", kind), target)
		}
		if pathWithin(filepath.Join(base, ".pi", "skills"), target) {
			return true
		}
		for current := base; ; current = filepath.Dir(current) {
			if pathWithin(filepath.Join(current, ".agents", "skills"), target) {
				return true
			}
			if _, err := os.Stat(filepath.Join(current, ".git")); err == nil {
				break
			}
			parent := filepath.Dir(current)
			if parent == current {
				break
			}
		}
		return false
	}
	if pathWithin(filepath.Join(agentDir, kind), target) {
		return true
	}
	if kind == "skills" {
		if home, err := os.UserHomeDir(); err == nil {
			return pathWithin(filepath.Join(home, ".agents", "skills"), target)
		}
	}
	return false
}

func pathWithin(root, target string) bool {
	root = filepath.Clean(root)
	target = filepath.Clean(target)
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	return rel == "." || rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func canonicalWorkspace(workspace string) string {
	abs, err := filepath.Abs(workspace)
	if err != nil {
		return filepath.Clean(workspace)
	}
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		return resolved
	}
	return abs
}

func rejectProjectConfigSymlinks(workspace string) error {
	dir := filepath.Join(workspace, ".pi")
	for _, path := range []string{dir, filepath.Join(dir, "settings.json")} {
		info, err := os.Lstat(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("%s must not be a symbolic link", filepath.Base(path))
		}
		if path == dir && !info.IsDir() {
			return fmt.Errorf("%s is not a directory", filepath.Base(path))
		}
		if path != dir && !info.Mode().IsRegular() {
			return fmt.Errorf("%s is not a regular file", filepath.Base(path))
		}
	}
	return nil
}
