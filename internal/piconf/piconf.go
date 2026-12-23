// Package piconf reads and edits pi configuration files.
// It manages settings.json for defaults and resources, and models.json for providers and models.
// It writes only on explicit user actions, keeps unknown fields, and never returns a stored API key.
package piconf

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"pis/internal/mcp"
	"pis/internal/piinfo"
	"pis/internal/sessions"
	"pis/internal/settings"
	"pis/internal/trust"
)

// Service provides the pi configuration API.
type Service struct {
	store *settings.Store
}

// New creates a pi configuration service.
func New(store *settings.Store) *Service { return &Service{store: store} }

func piStatusError(st piinfo.Status) error {
	if st.Usable() {
		return nil
	}
	if st.Error != "" {
		return errors.New(st.Error)
	}
	if st.Found && !st.Compatible {
		return fmt.Errorf("pi %s is not supported", st.Version)
	}
	return errors.New("pi was not found")
}

func agentDir() (string, error) {
	dir := sessions.AgentDir()
	if dir == "" {
		return "", errors.New("pi's agent directory is not known")
	}
	return dir, nil
}

// Defaults stores the startup model choices for pi.
type Defaults struct {
	Provider string `json:"provider,omitempty"`
	Model    string `json:"model,omitempty"`
	Thinking string `json:"thinking,omitempty"`
}

// Provider represents one entry in models.json.
// APIKeySet reports whether a key is stored.
// The API key itself is never returned.
type Provider struct {
	ID        string          `json:"id"`
	Name      string          `json:"name,omitempty"`
	API       string          `json:"api,omitempty"`
	BaseURL   string          `json:"baseUrl,omitempty"`
	APIKeySet bool            `json:"apiKeySet"`
	APIKeyEnv bool            `json:"apiKeyEnv,omitempty"`
	Models    []ProviderModel `json:"models"`
}

// ProviderModel represents one model under a configured provider.
type ProviderModel struct {
	ID            string `json:"id"`
	Name          string `json:"name,omitempty"`
	ContextWindow int    `json:"contextWindow,omitempty"`
	MaxTokens     int    `json:"maxTokens,omitempty"`
	Reasoning     bool   `json:"reasoning"`
}

// ProviderInput holds a provider create or edit request.
// Empty text fields keep the stored values.
// ClearKey removes the stored key.
// A nil Models list keeps the stored models, and an empty non-nil list removes them.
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

// Resource represents a skill or extension that pi can load.
type Resource struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Path        string `json:"path"`
	Source      string `json:"source"` // user | project | agents | configured
	Project     bool   `json:"project,omitempty"`
	Active      bool   `json:"active"`
	// Ref is the exact settings.json entry that created a configured resource.
	// Path may be resolved; remove operations target Ref.
	Ref string `json:"ref,omitempty"`
}

// Package represents one configured pi package source.
type Package struct {
	Source  string `json:"source"`
	Project bool   `json:"project"`
	Active  bool   `json:"active"`
}

// Snapshot holds the configuration shown in the UI.
type Snapshot struct {
	AgentDir   string       `json:"agentDir"`
	Defaults   Defaults     `json:"defaults"`
	Providers  []Provider   `json:"providers"`
	Skills     []Resource   `json:"skills"`
	Extensions []Resource   `json:"extensions"`
	Packages   []Package    `json:"packages"`
	MCP        []mcp.Server `json:"mcp"`
	Trusted    bool         `json:"trusted"`
	// ProjectDefaults holds startup model overrides from a trusted project.
	// Defaults keeps the user defaults that the dialog edits.
	ProjectDefaults *Defaults `json:"projectDefaults,omitempty"`
	Fingerprint     string    `json:"fingerprint"`
	Warnings        []string  `json:"warnings,omitempty"`
}

// AvailableModel represents one row from `pi --list-models`.
type AvailableModel struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
	Context  string `json:"context,omitempty"`
}

// Inspect reads user configuration and workspace project configuration.
// Before project trust, Inspect lists project-configured paths without reading them.
// Active reports whether pi loads a resource.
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
			if err := rejectProjectConfigSymlinks(ws); err != nil {
				snap.Warnings = append(snap.Warnings, fmt.Sprintf(".pi/settings.json: %v", err))
			} else {
				p, err := readObject(filepath.Join(ws, ".pi", "settings.json"))
				if err != nil {
					snap.Warnings = append(snap.Warnings, fmt.Sprintf(".pi/settings.json: %v", err))
				}
				project = p
			}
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

// Models lists the models that pi can use.
// It runs the discovered pi binary so the list includes built-in, configured, and signed-in providers.
func (s *Service) Models() ([]AvailableModel, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cfg := settings.Settings{}
	if s.store != nil {
		cfg = s.store.Snapshot()
	}
	st := piinfo.Discover(ctx, cfg.PiPath, cfg.PiBundled)
	if err := piStatusError(st); err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp("", "pis-models-")
	if err != nil {
		return nil, fmt.Errorf("create models temp directory: %w", err)
	}
	defer os.RemoveAll(dir)
	cmd := exec.CommandContext(ctx, st.Path, "--list-models")
	// List user-level models so a project .pi in the launch directory does not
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
