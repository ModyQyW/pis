// Package piconf reads and edits pi's user configuration: settings.json
// (defaults and resources) and models.json (providers and models). It writes
// only on explicit user actions, keeps unknown fields, and never returns a
// stored API key.
package piconf

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"pis/internal/jsonx"
	"pis/internal/mcp"
	"pis/internal/piinfo"
	"pis/internal/sessions"
	"pis/internal/settings"
	"pis/internal/trust"
)

// Service is the bound pi configuration API.
type Service struct {
	store *settings.Store
}

// New creates a pi configuration service.
func New(store *settings.Store) *Service { return &Service{store: store} }

func agentDir() (string, error) {
	dir := sessions.AgentDir()
	if dir == "" {
		return "", errors.New("pi's agent directory is not known")
	}
	return dir, nil
}

// Defaults are pi's startup model choices.
type Defaults struct {
	Provider string `json:"provider,omitempty"`
	Model    string `json:"model,omitempty"`
	Thinking string `json:"thinking,omitempty"`
}

// Provider is one entry in models.json. APIKeySet reports a stored key; the
// key itself is never sent to the page.
type Provider struct {
	ID        string          `json:"id"`
	Name      string          `json:"name,omitempty"`
	API       string          `json:"api,omitempty"`
	BaseURL   string          `json:"baseUrl,omitempty"`
	APIKeySet bool            `json:"apiKeySet"`
	APIKeyEnv bool            `json:"apiKeyEnv,omitempty"`
	Models    []ProviderModel `json:"models"`
}

// ProviderModel is one model under a configured provider.
type ProviderModel struct {
	ID            string `json:"id"`
	Name          string `json:"name,omitempty"`
	ContextWindow int    `json:"contextWindow,omitempty"`
	MaxTokens     int    `json:"maxTokens,omitempty"`
	Reasoning     bool   `json:"reasoning"`
}

// ProviderInput is a create or edit request. Empty text fields keep the stored
// values; ClearKey removes the stored key. A nil Models list keeps the stored
// models, and an empty non-nil list removes them.
type ProviderInput struct {
	ID       string          `json:"id"`
	Create   bool            `json:"create"`
	Name     string          `json:"name"`
	API      string          `json:"api"`
	BaseURL  string          `json:"baseUrl"`
	APIKey   string          `json:"apiKey"`
	ClearKey bool            `json:"clearKey"`
	Models   []ProviderModel `json:"models"`
}

// Resource is a skill or extension pi can load.
type Resource struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Path        string `json:"path"`
	Source      string `json:"source"` // user | project | agents | configured
	Project     bool   `json:"project,omitempty"`
	Active      bool   `json:"active"`
	// Ref is the exact settings.json entry that created a configured resource.
	// Path may be resolved; removing must target Ref.
	Ref string `json:"ref,omitempty"`
}

// Package is one configured pi package source.
type Package struct {
	Source  string `json:"source"`
	Project bool   `json:"project"`
	Active  bool   `json:"active"`
}

// Snapshot is the configuration shown in the page.
type Snapshot struct {
	AgentDir   string       `json:"agentDir"`
	Defaults   Defaults     `json:"defaults"`
	Providers  []Provider   `json:"providers"`
	Skills     []Resource   `json:"skills"`
	Extensions []Resource   `json:"extensions"`
	Packages   []Package    `json:"packages"`
	MCP        []mcp.Server `json:"mcp"`
	Trusted    bool         `json:"trusted"`
	// ProjectDefaults is set when a trusted project overrides the startup
	// model. Defaults stay the user defaults that the dialog edits.
	ProjectDefaults *Defaults `json:"projectDefaults,omitempty"`
	Fingerprint     string    `json:"fingerprint"`
	Warnings        []string  `json:"warnings,omitempty"`
}

// AvailableModel is one row from `pi --list-models`.
type AvailableModel struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
	Context  string `json:"context,omitempty"`
}

// Inspect reads pi's user configuration and the workspace's project
// configuration. Before project trust, project-configured paths are listed
// without reading them; Active reports whether pi would load a resource.
func (s *Service) Inspect(workspace string) (Snapshot, error) {
	agentDir, err := agentDir()
	if err != nil {
		return Snapshot{}, err
	}
	snap := Snapshot{AgentDir: agentDir}
	user, warn := readObject(filepath.Join(agentDir, "settings.json"))
	if warn != nil {
		snap.Warnings = append(snap.Warnings, fmt.Sprintf("settings.json: %v", warn))
	}
	snap.Defaults = defaultsFrom(user)
	snap.Providers, snap.Warnings = providersFrom(filepath.Join(agentDir, "models.json"), snap.Warnings)

	ws := strings.TrimSpace(workspace)
	var project map[string]any
	trusted := false
	if ws != "" {
		if abs, err := filepath.Abs(ws); err == nil {
			ws = abs
			if resolved, err := filepath.EvalSymlinks(ws); err == nil {
				ws = resolved
			}
			var decisions map[string]settings.TrustDecision
			var fingerprints map[string]string
			if s.store != nil {
				snap := s.store.Snapshot()
				decisions = snap.Trust
				fingerprints = snap.TrustResources
			}
			trusted = trust.Inspect(ws, agentDir, decisions, fingerprints).Effective
			p, err := readObject(filepath.Join(ws, ".pi", "settings.json"))
			if err != nil {
				snap.Warnings = append(snap.Warnings, fmt.Sprintf(".pi/settings.json: %v", err))
			}
			project = p
		}
	}

	snap.Skills = discoverSkills(user, project, agentDir, ws, trusted)
	snap.Extensions = discoverExtensions(user, project, agentDir, ws, trusted)
	snap.Packages = packagesFrom(user, project, trusted)
	snap.Trusted = trusted
	if trusted && len(project) > 0 {
		overrides := defaultsFrom(project)
		if overrides.Provider != "" || overrides.Model != "" || overrides.Thinking != "" {
			snap.ProjectDefaults = &overrides
		}
	}
	mcpWorkspace := ""
	if trusted {
		mcpWorkspace = ws
	}
	if servers, err := mcp.List(mcpWorkspace); err != nil {
		snap.Warnings = append(snap.Warnings, fmt.Sprintf("mcp.json: %v", err))
	} else {
		snap.MCP = servers
	}
	snap.Fingerprint = fingerprint(snap)
	return snap, nil
}

// SetResourceEnabled toggles one skill or extension for the user or project
// settings file and returns the refreshed snapshot. Project changes require
// trust.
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

// Models lists the models pi can use. It runs the same pi that discovery
// selects, so the list includes built-in, configured, and signed-in providers.
func (s *Service) Models() ([]AvailableModel, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cfg := settings.Settings{}
	if s.store != nil {
		cfg = s.store.Snapshot()
	}
	st := piinfo.Discover(ctx, cfg.PiPath, cfg.PiBundled)
	if !st.Found {
		if st.Error != "" {
			return nil, errors.New(st.Error)
		}
		return nil, errors.New("pi was not found")
	}
	dir, err := os.MkdirTemp("", "pis-models-")
	if err != nil {
		return nil, fmt.Errorf("create models temp directory: %w", err)
	}
	defer os.RemoveAll(dir)
	cmd := exec.CommandContext(ctx, st.Path, "--list-models")
	// List user-level models; a project .pi in the launch directory must not
	// change the list or load project extensions.
	cmd.Dir = dir
	stdout := &limitedBuffer{max: 4 << 20}
	stderr := &limitedBuffer{max: 64 << 10}
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	if err := cmd.Run(); err != nil {
		if msg := strings.TrimSpace(stderr.String()); msg != "" {
			return nil, fmt.Errorf("pi --list-models: %s", msg)
		}
		return nil, fmt.Errorf("pi --list-models: %w", err)
	}
	return parseModels(stdout.String()), nil
}

type limitedBuffer struct {
	max int
	buf []byte
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if remain := b.max - len(b.buf); remain > 0 {
		if len(p) > remain {
			b.buf = append(b.buf, p[:remain]...)
		} else {
			b.buf = append(b.buf, p...)
		}
	}
	return len(p), nil
}

func (b *limitedBuffer) String() string { return string(b.buf) }

// SetDefaults writes pi's startup model choices. Empty values remove the key
// so pi falls back to its automatic choice.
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
		// For an existing provider, empty text fields keep the stored value.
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

// AddPath adds a skill or extension path to pi's user settings.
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

// AddPackage adds a package source to pi's user settings.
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

// RemovePackage removes a package source from pi's user settings.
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

// DisablePackage marks one configured package inactive in pi settings by
// writing autoload=false and removing its resource lists. It uses pi's
// settings lock and keeps unknown fields. Project settings change only for a
// trusted workspace. The package files stay installed.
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

// SetResourceEnabled adds or removes an exact exclusion for a discovered
// skill or extension. A disabled path gets a -path entry. Enabling removes
// exclusions and adds +path unless the path is already listed. An untrusted
// project writes nothing.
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
	err := withFileLock(target, func() error {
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

func disableInSettings(path, source string, followSymlink bool) (bool, error) {
	changed := false
	err := withFileLock(path, func() error {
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
	return withFileLock(path, func() error {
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

// shortcut: 500 entries bounds project-controlled lists; raise it if a real
// configuration grows beyond that.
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

// configuredEntries lists project paths without resolving, stat, or walking
// them before the project is trusted. Removing is disabled because the entry
// belongs to the project, not the user's settings.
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

// shortcut: skill walks cap depth, visited roots, and rows; raise them if a
// real configuration exceeds these bounds.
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

// enabledByOverrides mirrors pi's resource pattern order: glob exclusions
// first, exact inclusions second, and exact exclusions last.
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

func parseModels(output string) []AvailableModel {
	var out []AvailableModel
	header := false
	for _, line := range strings.Split(output, "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 2 && fields[0] == "provider" && fields[1] == "model" {
			header = true
			continue
		}
		if !header || len(fields) < 2 {
			continue
		}
		m := AvailableModel{Provider: fields[0], ID: fields[1]}
		if len(fields) > 2 {
			m.Context = fields[2]
		}
		out = append(out, m)
	}
	return out
}

func fingerprint(snap Snapshot) string {
	var b strings.Builder
	fmt.Fprintf(&b, "defaults|%s|%s|%s\n", snap.Defaults.Provider, snap.Defaults.Model, snap.Defaults.Thinking)
	for _, provider := range snap.Providers {
		fmt.Fprintf(&b, "provider|%s|%s|%s|%t", provider.ID, provider.API, provider.BaseURL, provider.APIKeySet)
		for _, model := range provider.Models {
			fmt.Fprintf(&b, "|%s", model.ID)
		}
		b.WriteByte('\n')
	}
	for _, list := range [][]Resource{snap.Skills, snap.Extensions} {
		for _, resource := range list {
			if resource.Project {
				continue
			}
			fmt.Fprintf(&b, "resource|%s|%t\n", resource.Path, resource.Active)
		}
	}
	for _, pkg := range snap.Packages {
		if !pkg.Project {
			fmt.Fprintf(&b, "package|%s|%t\n", pkg.Source, pkg.Active)
		}
	}
	for _, server := range snap.MCP {
		if server.Source == "user" {
			fmt.Fprintf(&b, "mcp|%s|%t|%s|%s|%s|%s|%s|%s|%s\n",
				server.Name, server.Enabled, server.Kind, server.URL, server.Command,
				strings.Join(server.Args, "\x00"), server.Description, server.Exposure, server.Fingerprint)
		}
	}
	sum := sha256.Sum256([]byte(b.String()))
	return hex.EncodeToString(sum[:])
}

func validThinking(level string) bool {
	switch level {
	case "", "off", "minimal", "low", "medium", "high", "xhigh", "max":
		return true
	}
	return false
}

func validProviderID(id string) bool {
	if id == "" || len(id) > 80 {
		return false
	}
	for _, r := range id {
		if r <= ' ' || r == 0x7f {
			return false
		}
	}
	return true
}

func setOrDelete(root map[string]any, key, value string) {
	if value == "" {
		delete(root, key)
		return
	}
	root[key] = value
}

func stringValue(value any) string {
	text, _ := value.(string)
	return text
}

func intValue(value any) int {
	switch n := value.(type) {
	case float64:
		return int(n)
	case int:
		return n
	}
	return 0
}

func stringList(value any) []string {
	list, ok := value.([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(list))
	for _, item := range list {
		if text, ok := item.(string); ok {
			out = append(out, text)
		}
	}
	return out
}

// readModels accepts the comments and trailing commas that pi's model loader
// accepts. Saving rewrites plain JSON, so the caller warns when the input used
// them.
func readModels(path string) (map[string]any, bool, error) {
	data, exists, err := jsonx.ReadFile(path, 4<<20)
	if err != nil {
		return map[string]any{}, false, fmt.Errorf("read %s: %w", filepath.Base(path), err)
	}
	if !exists {
		return map[string]any{}, false, nil
	}
	clean, changed := jsonx.StripJSONC(data)
	var root map[string]any
	if err := json.Unmarshal(clean, &root); err != nil {
		return map[string]any{}, changed, fmt.Errorf("parse %s: %w", filepath.Base(path), err)
	}
	if root == nil {
		root = map[string]any{}
	}
	return root, changed, nil
}

// updateModels serializes one models.json edit with pi's own write, the way a
// settings.json edit is serialized. The file is read inside the lock, so an
// edit never starts from content another writer already replaced.
func updateModels(path string, fn func(map[string]any) error) error {
	return withFileLock(path, func() error {
		root, _, err := readModels(path)
		if err != nil {
			return err
		}
		if err := fn(root); err != nil {
			return err
		}
		return writeObject(path, root)
	})
}

// withFileLock takes pi's settings lock: a "<path>.lock" directory. pi uses
// the same protocol, so a concurrent pi write waits for PiS instead of losing
// a change. A lock older than 30 seconds is stale after a crash.
func withFileLock(path string, fn func() error) error {
	lock := jsonx.ResolvePath(path) + ".lock"
	if err := os.MkdirAll(filepath.Dir(lock), 0o700); err != nil {
		return fmt.Errorf("create config directory: %w", err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		err := os.Mkdir(lock, 0o700)
		if err == nil {
			break
		}
		if !errors.Is(err, fs.ErrExist) {
			return fmt.Errorf("lock %s: %w", filepath.Base(path), err)
		}
		if info, statErr := os.Stat(lock); statErr == nil && time.Since(info.ModTime()) > 30*time.Second {
			_ = os.RemoveAll(lock)
			continue
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("%s is locked by pi; try again", filepath.Base(path))
		}
		time.Sleep(20 * time.Millisecond)
	}
	defer os.Remove(lock)
	return fn()
}

// readObject reads a JSON object. A missing file is an empty object.
func readObject(path string) (map[string]any, error) {
	root, _, err := readObjectStrict(path)
	return root, err
}

// readObjectStrict also reports whether the file existed. Parse errors must
// stop writes: replacing a file PiS cannot understand would lose settings.
func readObjectStrict(path string) (map[string]any, bool, error) {
	data, exists, err := jsonx.ReadFile(path, 4<<20)
	if err != nil {
		return map[string]any{}, exists, fmt.Errorf("read %s: %w", filepath.Base(path), err)
	}
	if !exists {
		return map[string]any{}, false, nil
	}
	var root map[string]any
	if err := json.Unmarshal(data, &root); err != nil {
		return map[string]any{}, true, fmt.Errorf("parse %s: %w", filepath.Base(path), err)
	}
	if root == nil {
		root = map[string]any{}
	}
	return root, true, nil
}

func writeObject(path string, root map[string]any) error {
	return writeObjectAt(path, root, true)
}

func writeObjectAt(path string, root map[string]any, followSymlink bool) error {
	if followSymlink {
		// Dotfile setups often symlink the config into a repository. Replace the
		// target, not the link, so the link keeps working even when it dangles.
		path = jsonx.ResolvePath(path)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fmt.Errorf("create config directory: %w", err)
	}
	data, err := json.MarshalIndent(root, "", "  ")
	if err != nil {
		return fmt.Errorf("encode %s: %w", filepath.Base(path), err)
	}
	data = append(data, '\n')
	mode := os.FileMode(0o600)
	if filepath.Base(path) == "settings.json" {
		mode = 0o644
		if info, err := os.Stat(path); err == nil {
			mode = info.Mode().Perm()
		}
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".*")
	if err != nil {
		return fmt.Errorf("create temp file: %w", err)
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("write %s: %w", filepath.Base(path), err)
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return fmt.Errorf("sync %s: %w", filepath.Base(path), err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close %s: %w", filepath.Base(path), err)
	}
	if err := os.Chmod(name, mode); err != nil {
		return fmt.Errorf("chmod %s: %w", filepath.Base(path), err)
	}
	if err := os.Rename(name, path); err != nil {
		return fmt.Errorf("replace %s: %w", filepath.Base(path), err)
	}
	return nil
}
