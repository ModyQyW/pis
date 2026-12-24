// Package mcp reads and edits pi's mcp.json files. It never connects to a
// server; pi owns connections and OAuth. The app only manages configuration.
package mcp

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"pis/internal/capbuf"
	"pis/internal/jsonx"
	"pis/internal/sessions"
)

// Service is the bound MCP configuration API.
type Service struct {
	executablePath func() string
	reload         func(context.Context, string) error
	trusted        func(string) bool
}

// New creates an MCP configuration service. executablePath returns the pi
// executable for login and test commands. reload sends /reload to one live
// session. trusted reports whether commands can use project resources.
func New(executablePath func() string, reload func(context.Context, string) error, trusted func(string) bool) *Service {
	return &Service{executablePath: executablePath, reload: reload, trusted: trusted}
}

func (s *Service) executable() (string, error) {
	if s.executablePath == nil {
		return "", errors.New("pi is not available")
	}
	exe := s.executablePath()
	if exe == "" {
		return "", errors.New("pi was not found")
	}
	return exe, nil
}

func (s *Service) runMCPShell(ctx context.Context, workspace string, timeout time.Duration, args ...string) (string, error) {
	exe, err := s.executable()
	if err != nil {
		return "", err
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	workspace = strings.TrimSpace(workspace)
	action := ""
	if len(args) > 1 {
		action = args[1]
	}
	trusted := workspace != "" && s.trusted != nil && s.trusted(workspace)
	if !trusted && len(args) > 0 {
		args = append([]string{"--no-approve"}, args...)
	}
	cmd := exec.CommandContext(cctx, exe, args...)
	if workspace != "" {
		cmd.Dir = workspace
	} else {
		neutral, err := os.MkdirTemp("", "pis-mcp-cwd-")
		if err != nil {
			return "", err
		}
		defer os.RemoveAll(neutral)
		cmd.Dir = neutral
	}
	env := append([]string(nil), os.Environ()...)
	env = append(env, "PIS=1")
	agentDir := sessions.AgentDir()
	tempDir := ""
	var initialAuth []byte
	hadAuth := false
	if trusted {
		if agentDir == "" {
			return "", errors.New("pi agent directory is unavailable")
		}
		authPath := filepath.Join(agentDir, "mcp-auth.json")
		data, readErr := os.ReadFile(authPath)
		if readErr != nil && !errors.Is(readErr, os.ErrNotExist) {
			return "", fmt.Errorf("read MCP credentials: %w", readErr)
		}
		if readErr == nil {
			initialAuth = data
			hadAuth = true
		}
		var err error
		tempDir, err = prepareTrustedAgentDir(agentDir, workspace)
		if err != nil {
			return "", fmt.Errorf("prepare trusted MCP context: %w", err)
		}
		defer os.RemoveAll(tempDir)
		env = replaceEnv(env, "PI_CODING_AGENT_DIR", tempDir)
	}
	cmd.Env = env
	stdout := &capbuf.Buffer{Limit: 64 << 10}
	stderr := &capbuf.Buffer{Limit: 8 << 10}
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	runErr := cmd.Run()
	var syncErr error
	if tempDir != "" {
		syncErr = syncMCPAuth(tempDir, agentDir, initialAuth, hadAuth, runErr == nil)
	}
	out := strings.TrimSpace(stdout.WithMarker())
	if runErr != nil {
		detail := strings.TrimSpace(stderr.WithMarker())
		if detail == "" {
			detail = out
		}
		if detail == "" {
			detail = runErr.Error()
		}
		if len(detail) > 4000 {
			detail = detail[:4000]
		}
		return "", fmt.Errorf("pi mcp %s: %s", action, detail)
	}
	if syncErr != nil {
		return "", fmt.Errorf("save MCP credentials: %w", syncErr)
	}
	return out, nil
}

func replaceEnv(env []string, key, value string) []string {
	prefix := key + "="
	out := make([]string, 0, len(env)+1)
	for _, item := range env {
		if !strings.HasPrefix(item, prefix) {
			out = append(out, item)
		}
	}
	return append(out, prefix+value)
}

func prepareTrustedAgentDir(agentDir, workspace string) (string, error) {
	tempDir, err := os.MkdirTemp("", "pis-mcp-agent-")
	if err != nil {
		return "", err
	}
	fail := func(err error) (string, error) {
		_ = os.RemoveAll(tempDir)
		return "", err
	}
	abs, err := filepath.Abs(workspace)
	if err != nil {
		return fail(err)
	}
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		abs = resolved
	}
	trust, err := json.Marshal(map[string]bool{abs: true})
	if err != nil {
		return fail(err)
	}
	if err := os.WriteFile(filepath.Join(tempDir, "trust.json"), trust, 0o600); err != nil {
		return fail(err)
	}
	for _, name := range []string{"mcp.json", "models.json", "settings.json", "auth.json", "mcp-auth.json", "mcp.log"} {
		src := filepath.Join(agentDir, name)
		info, err := os.Stat(src)
		if err != nil || info.IsDir() {
			continue
		}
		dst := filepath.Join(tempDir, name)
		// Copy credential files instead of hardlinking so temp mutations or
		// logout deletions stay isolated until synced explicitly.
		if name != "mcp-auth.json" && name != "auth.json" {
			if err := os.Link(src, dst); err == nil {
				continue
			}
			if err := os.Symlink(src, dst); err == nil {
				continue
			}
		}
		data, err := os.ReadFile(src)
		if err != nil {
			return fail(fmt.Errorf("copy %s: %w", name, err))
		}
		if err := os.WriteFile(dst, data, 0o600); err != nil {
			return fail(fmt.Errorf("copy %s: %w", name, err))
		}
	}
	return tempDir, nil
}

// syncMCPAuth merges MCP credential changes from the temporary agent
// directory into the real one. The merge keeps concurrent edits to unchanged
// entries and deletes entries only after a successful command.
func syncMCPAuth(tempDir, agentDir string, initial []byte, hadAuth, propagateDelete bool) error {
	dst := filepath.Join(agentDir, "mcp-auth.json")
	tempPath := filepath.Join(tempDir, "mcp-auth.json")
	tempData, err := os.ReadFile(tempPath)
	tempExists := err == nil
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return jsonx.WithFileLock(dst, func() error {
		currentData, err := os.ReadFile(dst)
		currentExists := err == nil
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		if !hadAuth && !currentExists {
			if !tempExists {
				return nil
			}
			return writeMCPAuth(dst, tempData)
		}
		initialEntries, err := parseMCPAuth(initial)
		if err != nil {
			return err
		}
		tempEntries, err := parseMCPAuth(tempData)
		if err != nil {
			return err
		}
		currentEntries, err := parseMCPAuth(currentData)
		if err != nil {
			return err
		}
		changed := false
		for name, value := range tempEntries {
			if old, ok := initialEntries[name]; ok && sameMCPAuthValue(old, value) {
				continue
			}
			currentEntries[name] = value
			changed = true
		}
		if propagateDelete && hadAuth {
			for name := range initialEntries {
				if _, ok := tempEntries[name]; ok {
					continue
				}
				if _, ok := currentEntries[name]; ok {
					delete(currentEntries, name)
					changed = true
				}
			}
		}
		if !changed {
			return nil
		}
		if len(currentEntries) == 0 && tempExists == false {
			if err := os.Remove(dst); err != nil && !errors.Is(err, os.ErrNotExist) {
				return err
			}
			return nil
		}
		data, err := json.Marshal(currentEntries)
		if err != nil {
			return err
		}
		return writeMCPAuth(dst, data)
	})
}

func sameMCPAuthValue(a, b []byte) bool {
	var ca, cb bytes.Buffer
	if json.Compact(&ca, a) != nil || json.Compact(&cb, b) != nil {
		return bytes.Equal(a, b)
	}
	return bytes.Equal(ca.Bytes(), cb.Bytes())
}

func parseMCPAuth(data []byte) (map[string]json.RawMessage, error) {
	if len(bytes.TrimSpace(data)) == 0 {
		return map[string]json.RawMessage{}, nil
	}
	var entries map[string]json.RawMessage
	if err := json.Unmarshal(data, &entries); err != nil {
		return nil, fmt.Errorf("invalid mcp-auth.json: %w", err)
	}
	if entries == nil {
		entries = map[string]json.RawMessage{}
	}
	return entries, nil
}

func writeMCPAuth(dst string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(dst), ".mcp-auth-*.tmp")
	if err != nil {
		return err
	}
	tmp := file.Name()
	defer os.Remove(tmp)
	if err := file.Chmod(0o600); err != nil {
		file.Close()
		return err
	}
	if _, err := file.Write(data); err != nil {
		file.Close()
		return err
	}
	if err := file.Sync(); err != nil {
		file.Close()
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, dst)
}

// Login signs in to an OAuth MCP server with `pi mcp login`. The browser
// opens from pi. The output is returned for the dialog.
func (s *Service) Login(ctx context.Context, workspace, name string, local bool) (string, error) {
	if local && strings.TrimSpace(workspace) != "" && s.trusted != nil && !s.trusted(workspace) {
		return "", errors.New("trust the project before signing in to a local MCP server")
	}
	name = strings.TrimSpace(name)
	if !validName(name) {
		return "", errors.New("server name may contain letters, digits, _ and - only")
	}
	args := []string{"mcp", "login", name}
	if local {
		args = append(args, "-l")
	}
	return s.runMCPShell(ctx, workspace, 5*time.Minute, args...)
}

// Test connects to every enabled server and returns pi's status output.
func (s *Service) Test(ctx context.Context, workspace string) (string, error) {
	return s.runMCPShell(ctx, workspace, 90*time.Second, "mcp", "list")
}

// Reload asks a live pi session to run /reload.
func (s *Service) Reload(ctx context.Context, sessionID string) error {
	id := strings.TrimSpace(sessionID)
	if id == "" {
		return errors.New("open a chat before reloading MCP servers")
	}
	if s.reload == nil {
		return errors.New("pi is not available")
	}
	return s.reload(ctx, id)
}

func (s *Service) List(workspace string) ([]Server, error) { return List(workspace) }
func (s *Service) SetEnabled(workspace, name string, enabled, local bool) error {
	return SetEnabled(workspace, name, enabled, local)
}
func (s *Service) Remove(workspace, name string, local bool) error {
	return Remove(workspace, name, local)
}
func (s *Service) Add(workspace string, req AddRequest) error { return Add(workspace, req) }

// Server is one merged MCP entry as the settings UI needs it.
type Server struct {
	Name        string   `json:"name"`
	Source      string   `json:"source"`
	Kind        string   `json:"kind"` // stdio or http
	Command     string   `json:"command,omitempty"`
	Args        []string `json:"args,omitempty"`
	URL         string   `json:"url,omitempty"`
	Description string   `json:"description,omitempty"`
	Exposure    string   `json:"exposure,omitempty"`
	Enabled     bool     `json:"enabled"`
	// Fingerprint hashes the raw entry, including env and headers that are
	// not shown in this view. It is never sent to the UI.
	Fingerprint string `json:"-"`
}

// AddRequest creates a simple server entry. Environment, headers, OAuth, and
// per-tool exposure remain editable in mcp.json when a server needs them.
type AddRequest struct {
	Name        string   `json:"name"`
	Command     string   `json:"command,omitempty"`
	Args        []string `json:"args,omitempty"`
	URL         string   `json:"url,omitempty"`
	Description string   `json:"description,omitempty"`
	Local       bool     `json:"local"`
}

// configFile keeps the whole document so a write preserves top-level keys
// this app does not know about.
type configFile struct {
	doc     map[string]json.RawMessage
	Servers map[string]json.RawMessage
}

type entry struct {
	Type        string          `json:"type"`
	Command     string          `json:"command"`
	Args        []string        `json:"args"`
	URL         string          `json:"url"`
	Description string          `json:"description"`
	Exposure    string          `json:"exposure"`
	Enabled     *bool           `json:"enabled"`
	Raw         json.RawMessage `json:"-"`
}

// Paths returns the user and project mcp.json paths for a workspace.
func Paths(workspace string) (user, project string, err error) {
	agentDir := sessions.AgentDir()
	if agentDir == "" {
		return "", "", errors.New("pi agent directory is unavailable")
	}
	if strings.TrimSpace(workspace) == "" {
		return filepath.Join(agentDir, "mcp.json"), "", nil
	}
	abs, err := filepath.Abs(workspace)
	if err != nil {
		return "", "", err
	}
	return filepath.Join(agentDir, "mcp.json"), filepath.Join(abs, ".pi", "mcp.json"), nil
}

// List merges user and project entries. A project entry replaces a user entry
// with the same name, except that an override without command/url/type keeps
// the user entry's transport fields. An empty workspace lists user entries
// only.
func List(workspace string) ([]Server, error) {
	userPath, projectPath, err := Paths(workspace)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(workspace) == "" {
		projectPath = ""
	}
	user, err := readConfig(userPath)
	if err != nil {
		return nil, err
	}
	project := configFile{doc: map[string]json.RawMessage{}, Servers: map[string]json.RawMessage{}}
	if projectPath != "" {
		if err := validateProjectPath(projectPath); err != nil {
			return nil, err
		}
		project, err = readConfig(projectPath)
		if err != nil {
			return nil, err
		}
	}
	merged := map[string]Server{}
	for name, raw := range user.Servers {
		merged[name] = serverFrom(name, "user", raw, nil)
	}
	for name, raw := range project.Servers {
		base, ok := merged[name]
		if !ok {
			merged[name] = serverFrom(name, "project", raw, nil)
			continue
		}
		merged[name] = serverFrom(name, "project", raw, &base)
	}
	out := make([]Server, 0, len(merged))
	for _, server := range merged {
		out = append(out, server)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

// updateConfig reads, changes, and writes one MCP file under pi's lock.
func updateConfig(path string, fn func(*configFile) (bool, error)) error {
	return jsonx.WithFileLock(path, func() error {
		cfg, err := readConfig(path)
		if err != nil {
			return err
		}
		write, err := fn(&cfg)
		if err != nil || !write {
			return err
		}
		return writeConfig(path, cfg)
	})
}

// SetEnabled updates only the enabled field of an entry. A local override may
// be created when the server itself is defined at user level.
func SetEnabled(workspace, name string, enabled, local bool) error {
	path, err := targetPath(workspace, local)
	if err != nil {
		return err
	}
	return updateConfig(path, func(cfg *configFile) (bool, error) {
		raw, ok := cfg.Servers[name]
		if !ok && !local {
			return false, fmt.Errorf("MCP server %q not found", name)
		}
		var fields map[string]json.RawMessage
		if ok {
			if err := json.Unmarshal(raw, &fields); err != nil {
				return false, fmt.Errorf("MCP server %q: %w", name, err)
			}
		}
		if fields == nil {
			fields = map[string]json.RawMessage{}
		}
		value, _ := json.Marshal(enabled)
		fields["enabled"] = value
		updated, err := json.Marshal(fields)
		if err != nil {
			return false, err
		}
		cfg.Servers[name] = updated
		return true, nil
	})
}

// Remove deletes a server from the selected file.
func Remove(workspace, name string, local bool) error {
	path, err := targetPath(workspace, local)
	if err != nil {
		return err
	}
	return updateConfig(path, func(cfg *configFile) (bool, error) {
		if _, ok := cfg.Servers[name]; !ok {
			return false, fmt.Errorf("MCP server %q not found", name)
		}
		delete(cfg.Servers, name)
		return true, nil
	})
}

// ImportServers adds server entries into the project .pi/mcp.json. Existing
// names stay unchanged. It returns the names that were added.
func ImportServers(workspace string, entries map[string]json.RawMessage) ([]string, error) {
	if strings.TrimSpace(workspace) == "" {
		return nil, errors.New("workspace is required")
	}
	path, err := targetPath(workspace, true)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(entries))
	for name := range entries {
		names = append(names, name)
	}
	sort.Strings(names)
	added := []string{}
	err = updateConfig(path, func(cfg *configFile) (bool, error) {
		for _, name := range names {
			raw := entries[name]
			if !validName(name) {
				continue
			}
			if _, exists := cfg.Servers[name]; exists {
				continue
			}
			var fields struct {
				Command string `json:"command"`
				URL     string `json:"url"`
			}
			if err := json.Unmarshal(raw, &fields); err != nil {
				continue
			}
			if strings.TrimSpace(fields.Command) == "" && strings.TrimSpace(fields.URL) == "" {
				continue
			}
			cfg.Servers[name] = raw
			added = append(added, name)
		}
		return len(added) > 0, nil
	})
	if err != nil {
		return nil, err
	}
	return added, nil
}

// Add creates a stdio or HTTP server entry in the selected file.
func Add(workspace string, req AddRequest) error {
	name := strings.TrimSpace(req.Name)
	if !validName(name) {
		return errors.New("server name may contain letters, digits, _ and - only")
	}
	path, err := targetPath(workspace, req.Local)
	if err != nil {
		return err
	}
	fields := map[string]any{}
	if strings.TrimSpace(req.URL) != "" {
		fields["url"] = strings.TrimSpace(req.URL)
	} else {
		command := strings.TrimSpace(req.Command)
		if command == "" {
			return errors.New("a command or URL is required")
		}
		fields["command"] = command
		if len(req.Args) > 0 {
			fields["args"] = req.Args
		}
	}
	if desc := strings.TrimSpace(req.Description); desc != "" {
		fields["description"] = desc
	}
	raw, err := json.Marshal(fields)
	if err != nil {
		return err
	}
	return updateConfig(path, func(cfg *configFile) (bool, error) {
		if _, exists := cfg.Servers[name]; exists {
			return false, fmt.Errorf("MCP server %q already exists", name)
		}
		cfg.Servers[name] = raw
		return true, nil
	})
}

func targetPath(workspace string, local bool) (string, error) {
	user, project, err := Paths(workspace)
	if err != nil {
		return "", err
	}
	if local {
		if project == "" {
			return "", errors.New("workspace is required for project MCP settings")
		}
		if err := validateProjectPath(project); err != nil {
			return "", err
		}
		return project, nil
	}
	return user, nil
}

// validateProjectPath rejects symlinks at the project .pi directory and its
// mcp.json file so a project write cannot escape the workspace.
func validateProjectPath(path string) error {
	for _, current := range []string{filepath.Dir(path), path} {
		info, err := os.Lstat(current)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return errors.New("project MCP configuration paths must not be symbolic links")
		}
	}
	return nil
}

func readConfig(path string) (configFile, error) {
	cfg := configFile{doc: map[string]json.RawMessage{}, Servers: map[string]json.RawMessage{}}
	data, exists, err := jsonx.ReadFile(path, 4<<20)
	if err != nil {
		return cfg, err
	}
	if !exists {
		return cfg, nil
	}
	if err := json.Unmarshal(data, &cfg.doc); err != nil {
		return cfg, fmt.Errorf("%s: %w", path, err)
	}
	if cfg.doc == nil {
		cfg.doc = map[string]json.RawMessage{}
	}
	if raw, ok := cfg.doc["mcpServers"]; ok {
		if err := json.Unmarshal(raw, &cfg.Servers); err != nil {
			return cfg, fmt.Errorf("%s: %w", path, err)
		}
	}
	if cfg.Servers == nil {
		cfg.Servers = map[string]json.RawMessage{}
	}
	return cfg, nil
}

func writeConfig(path string, cfg configFile) error {
	path = jsonx.ResolvePath(path)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	servers, err := json.Marshal(cfg.Servers)
	if err != nil {
		return err
	}
	if cfg.doc == nil {
		cfg.doc = map[string]json.RawMessage{}
	}
	cfg.doc["mcpServers"] = servers
	data, err := json.MarshalIndent(cfg.doc, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	tmp, err := os.CreateTemp(filepath.Dir(path), ".mcp-*.json")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmpName, path)
}

func serverFrom(name, source string, raw json.RawMessage, base *Server) Server {
	out := Server{Name: name, Source: source, Enabled: true}
	baseFingerprint := ""
	if base != nil {
		out = *base
		out.Source = source
		baseFingerprint = base.Fingerprint
	}
	digest := sha256.New()
	if baseFingerprint != "" {
		digest.Write([]byte(baseFingerprint))
		digest.Write([]byte{0})
	}
	digest.Write(raw)
	out.Fingerprint = hex.EncodeToString(digest.Sum(nil))
	var e entry
	if err := json.Unmarshal(raw, &e); err != nil {
		out.Description = "invalid entry"
		return out
	}
	if e.Command != "" {
		out.Kind = "stdio"
		out.Command = e.Command
		out.Args = e.Args
		out.URL = ""
	} else if e.URL != "" {
		out.Kind = "http"
		out.URL = e.URL
		out.Command = ""
		out.Args = nil
	} else if e.Type != "" {
		out.Kind = e.Type
	}
	if e.Description != "" {
		out.Description = e.Description
	}
	if e.Exposure != "" {
		out.Exposure = e.Exposure
	}
	if e.Enabled != nil {
		out.Enabled = *e.Enabled
	}
	return out
}

// ValidName reports whether an MCP server name is safe to store and address.
func ValidName(name string) bool { return validName(name) }

func validName(name string) bool {
	if name == "" {
		return false
	}
	for _, r := range name {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-' {
			continue
		}
		return false
	}
	return true
}
