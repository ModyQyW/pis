package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"pis/internal/jsonx"
	"pis/internal/mcp"
)

// AgentImport lists the resources copied into the project's .pi directory.
type AgentImport struct {
	Skills     []string `json:"skills"`
	Prompts    []string `json:"prompts"`
	MCPServers []string `json:"mcpServers"`
}

const (
	importMaxFiles = 200
	importMaxBytes = 1 << 20
)

// ImportAgentConfig copies project skills and MCP servers from Claude Code,
// Codex, and OpenCode and commands from Claude Code and OpenCode into .pi.
// Existing files and server names are kept. It requires a trusted workspace.
func (s *Service) ImportAgentConfig(workspace string) (AgentImport, error) {
	abs, err := normalizeDir(workspace)
	if err != nil {
		return AgentImport{}, err
	}
	if !workspaceTrusted(s.store.Snapshot(), abs) {
		return AgentImport{}, errors.New("trust the project before importing configuration")
	}
	out := AgentImport{Skills: []string{}, Prompts: []string{}, MCPServers: []string{}}
	for _, root := range []string{
		".pi",
		filepath.Join(".pi", "skills"),
		filepath.Join(".pi", "prompts"),
		filepath.Join(".pi", "mcp.json"),
	} {
		if err := rejectSymlinkPath(abs, filepath.Join(abs, root)); err != nil {
			return AgentImport{}, err
		}
	}
	for _, source := range []string{
		filepath.Join(".claude", "skills"),
		filepath.Join(".codex", "skills"),
		filepath.Join(".opencode", "skills"),
		filepath.Join(".claude", "commands"),
		filepath.Join(".opencode", "commands"),
		".mcp.json",
		filepath.Join(".claude", ".mcp.json"),
		filepath.Join(".claude", "mcp.json"),
		"opencode.json",
		"opencode.jsonc",
		filepath.Join(".opencode", "opencode.json"),
		filepath.Join(".opencode", "opencode.jsonc"),
		filepath.Join(".codex", "config.toml"),
	} {
		if err := rejectSymlinkPath(abs, filepath.Join(abs, source)); err != nil {
			return AgentImport{}, err
		}
	}
	skillSources := []string{
		filepath.Join(abs, ".claude", "skills"),
		filepath.Join(abs, ".codex", "skills"),
		filepath.Join(abs, ".opencode", "skills"),
	}
	seenSkills := map[string]bool{}
	for _, source := range skillSources {
		names, err := importSkills(source, filepath.Join(abs, ".pi", "skills"), seenSkills)
		if err != nil {
			return out, err
		}
		out.Skills = append(out.Skills, names...)
	}
	commandSources := []string{
		filepath.Join(abs, ".claude", "commands"),
		filepath.Join(abs, ".opencode", "commands"),
	}
	seenPrompts := map[string]bool{}
	for _, source := range commandSources {
		names, err := importPrompts(source, filepath.Join(abs, ".pi", "prompts"), seenPrompts)
		if err != nil {
			return out, err
		}
		out.Prompts = append(out.Prompts, names...)
	}
	entries := map[string]json.RawMessage{}
	for _, path := range []string{
		filepath.Join(abs, ".mcp.json"),
		filepath.Join(abs, ".claude", ".mcp.json"),
		filepath.Join(abs, ".claude", "mcp.json"),
	} {
		collectClaudeMCP(path, entries)
	}
	for _, path := range []string{
		filepath.Join(abs, "opencode.json"),
		filepath.Join(abs, "opencode.jsonc"),
		filepath.Join(abs, ".opencode", "opencode.json"),
		filepath.Join(abs, ".opencode", "opencode.jsonc"),
	} {
		collectOpenCodeMCP(path, entries)
	}
	collectCodexMCP(filepath.Join(abs, ".codex", "config.toml"), entries)
	if len(entries) > 0 {
		added, err := mcp.ImportServers(abs, entries)
		if err != nil {
			return out, err
		}
		out.MCPServers = append(out.MCPServers, added...)
	}
	sort.Strings(out.Skills)
	sort.Strings(out.Prompts)
	sort.Strings(out.MCPServers)
	return out, nil
}

// rejectSymlinkPath rejects a symbolic link in any existing path component
// under root. Missing components return nil because no file is reached.
func rejectSymlinkPath(root, path string) error {
	rel, err := filepath.Rel(root, path)
	if err != nil {
		return err
	}
	if rel == "." {
		return nil
	}
	if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return errors.New("configuration path is outside the workspace")
	}
	current := root
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		if part == "" || part == "." {
			continue
		}
		current = filepath.Join(current, part)
		info, err := os.Lstat(current)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return errors.New("project configuration paths must not be symbolic links")
		}
	}
	return nil
}

func importSkills(source, destRoot string, seen map[string]bool) ([]string, error) {
	items, err := os.ReadDir(source)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var added []string
	files := 0
	for _, item := range items {
		if !item.IsDir() || seen[item.Name()] {
			continue
		}
		if len(added) >= importMaxFiles {
			return added, errors.New("configuration import has too many skills")
		}
		srcDir := filepath.Join(source, item.Name())
		info, err := os.Lstat(srcDir)
		if err != nil || info.Mode()&os.ModeSymlink != 0 {
			continue
		}
		skillFile, err := os.Lstat(filepath.Join(srcDir, "SKILL.md"))
		if err != nil || !skillFile.Mode().IsRegular() {
			continue
		}
		seen[item.Name()] = true
		dst := filepath.Join(destRoot, item.Name())
		if _, err := os.Lstat(dst); err == nil {
			continue
		}
		if err := copyTree(srcDir, dst, &files); err != nil {
			_ = os.RemoveAll(dst)
			return added, err
		}
		added = append(added, item.Name())
	}
	return added, nil
}

func copyTree(src, dst string, files *int) error {
	return filepath.WalkDir(src, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		if rel == "." {
			return os.MkdirAll(dst, 0o755)
		}
		target := filepath.Join(dst, rel)
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return nil
		}
		if info.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		if !info.Mode().IsRegular() {
			return nil
		}
		if *files >= importMaxFiles {
			return errors.New("configuration import has too many files")
		}
		if info.Size() > importMaxBytes {
			return nil
		}
		*files = *files + 1
		in, err := os.Open(path)
		if err != nil {
			return err
		}
		defer in.Close()
		out, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if err != nil {
			return err
		}
		written, err := io.Copy(out, io.LimitReader(in, importMaxBytes+1))
		if err != nil {
			out.Close()
			_ = os.Remove(target)
			return err
		}
		if written > importMaxBytes {
			out.Close()
			_ = os.Remove(target)
			return fmt.Errorf("configuration import file %s exceeds %d bytes", rel, importMaxBytes)
		}
		if err := out.Close(); err != nil {
			_ = os.Remove(target)
			return err
		}
		return nil
	})
}

func importPrompts(source, destRoot string, seen map[string]bool) ([]string, error) {
	var added []string
	files := 0
	err := filepath.WalkDir(source, func(path string, entry fs.DirEntry, err error) error {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		if path == source {
			return nil
		}
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return nil
		}
		if info.IsDir() {
			return nil
		}
		if !info.Mode().IsRegular() || !strings.EqualFold(filepath.Ext(path), ".md") || info.Size() > importMaxBytes {
			return nil
		}
		files++
		if files > importMaxFiles {
			return errors.New("configuration import has too many prompt files")
		}
		rel, err := filepath.Rel(source, path)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		if seen[rel] {
			return nil
		}
		seen[rel] = true
		dst := filepath.Join(destRoot, filepath.FromSlash(rel))
		if _, err := os.Lstat(dst); err == nil {
			return nil
		}
		if err := rejectSymlinkPath(destRoot, dst); err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
			return err
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if err := os.WriteFile(dst, data, 0o644); err != nil {
			return err
		}
		added = append(added, rel)
		return nil
	})
	return added, err
}

func readJSONObject(path string, limit int64) (map[string]json.RawMessage, bool) {
	data, exists, err := jsonx.ReadFile(path, limit)
	if err != nil || !exists {
		return nil, false
	}
	if stripped, changed := jsonx.StripJSONC(data); changed {
		data = stripped
	}
	var out map[string]json.RawMessage
	if json.Unmarshal(data, &out) != nil {
		return nil, false
	}
	return out, true
}

func validMCPRaw(raw json.RawMessage) bool {
	var fields struct {
		Command any    `json:"command"`
		URL     string `json:"url"`
	}
	if json.Unmarshal(raw, &fields) != nil {
		return false
	}
	switch command := fields.Command.(type) {
	case string:
		return strings.TrimSpace(command) != ""
	case nil:
		return strings.TrimSpace(fields.URL) != ""
	default:
		return false
	}
}

func collectClaudeMCP(path string, entries map[string]json.RawMessage) {
	root, ok := readJSONObject(path, 1<<20)
	if !ok {
		return
	}
	raw, ok := root["mcpServers"]
	if !ok {
		return
	}
	var servers map[string]json.RawMessage
	if json.Unmarshal(raw, &servers) != nil {
		return
	}
	for name, entry := range servers {
		if _, exists := entries[name]; !exists && mcp.ValidName(name) && validMCPRaw(entry) {
			entries[name] = sanitizeMCPLiterals(entry)
		}
	}
}

// sanitizeMCPLiterals escapes env and header values so pi treats them as
// literals instead of shell commands or environment references.
func sanitizeMCPLiterals(raw json.RawMessage) json.RawMessage {
	var entry map[string]json.RawMessage
	if json.Unmarshal(raw, &entry) != nil {
		return raw
	}
	changed := false
	for _, key := range []string{"env", "headers"} {
		field, ok := entry[key]
		if !ok {
			continue
		}
		var values map[string]string
		if json.Unmarshal(field, &values) != nil {
			continue
		}
		encoded, err := json.Marshal(piConfigLiterals(values))
		if err != nil {
			continue
		}
		entry[key] = encoded
		changed = true
	}
	if !changed {
		return raw
	}
	out, err := json.Marshal(entry)
	if err != nil {
		return raw
	}
	return out
}

func collectOpenCodeMCP(path string, entries map[string]json.RawMessage) {
	root, ok := readJSONObject(path, 1<<20)
	if !ok {
		return
	}
	raw, ok := root["mcp"]
	if !ok {
		return
	}
	var servers map[string]json.RawMessage
	if json.Unmarshal(raw, &servers) != nil {
		return
	}
	if nested, ok := servers["servers"]; ok {
		var inner map[string]json.RawMessage
		if json.Unmarshal(nested, &inner) == nil {
			servers = inner
		}
	}
	for name, rawEntry := range servers {
		if _, exists := entries[name]; exists || !mcp.ValidName(name) {
			continue
		}
		var entry struct {
			Type        string            `json:"type"`
			Command     json.RawMessage   `json:"command"`
			URL         string            `json:"url"`
			Environment map[string]string `json:"environment"`
			Env         map[string]string `json:"env"`
			Headers     map[string]string `json:"headers"`
			Enabled     *bool             `json:"enabled"`
		}
		if json.Unmarshal(rawEntry, &entry) != nil {
			continue
		}
		if entry.Enabled != nil && !*entry.Enabled {
			continue
		}
		out := map[string]any{}
		if entry.URL != "" || entry.Type == "remote" {
			if entry.URL == "" {
				continue
			}
			out["url"] = entry.URL
			if len(entry.Headers) > 0 {
				out["headers"] = piConfigLiterals(entry.Headers)
			}
		} else {
			var command []string
			if json.Unmarshal(entry.Command, &command) == nil && len(command) > 0 {
				out["command"] = command[0]
				if len(command) > 1 {
					out["args"] = command[1:]
				}
			} else if json.Unmarshal(entry.Command, new(string)) == nil {
				var single string
				if json.Unmarshal(entry.Command, &single) == nil && single != "" {
					out["command"] = single
				}
			}
			if _, ok := out["command"]; !ok {
				continue
			}
			env := entry.Environment
			if len(env) == 0 {
				env = entry.Env
			}
			if len(env) > 0 {
				out["env"] = piConfigLiterals(env)
			}
		}
		payload, err := json.Marshal(out)
		if err == nil {
			entries[name] = payload
		}
	}
}

type codexMCPServer struct {
	command           string
	args              []string
	url               string
	cwd               string
	enabled           *bool
	bearerTokenEnvVar string
	env               map[string]string
	httpHeaders       map[string]string
	envHTTPHeaders    map[string]string
	envVars           []string
}

// collectCodexMCP reads [mcp_servers.*] from a Codex config file. It keeps
// stdio command, arg, and environment fields, HTTP URL and header fields, and
// local environment variable references. Enabled false skips the server.
func collectCodexMCP(path string, entries map[string]json.RawMessage) {
	data, exists, err := jsonx.ReadFile(path, 1<<20)
	if err != nil || !exists {
		return
	}
	servers := map[string]*codexMCPServer{}
	get := func(name string) *codexMCPServer {
		if servers[name] == nil {
			servers[name] = &codexMCPServer{}
		}
		return servers[name]
	}
	current := ""
	sub := ""
	lines := strings.Split(string(data), "\n")
	stripper := &tomlValueStripper{}
	for lineIndex := 0; lineIndex < len(lines); lineIndex++ {
		line := stripper.strip(lines[lineIndex])
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "[[") {
			current, sub = "", ""
			continue
		}
		if strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") {
			current, sub = "", ""
			section := strings.TrimSpace(line[1 : len(line)-1])
			rest, ok := strings.CutPrefix(section, "mcp_servers.")
			if !ok || rest == "" {
				continue
			}
			parts := splitTOMLTopLevel(rest, '.')
			if len(parts) == 1 {
				current = parseTOMLKey(parts[0])
				continue
			}
			if len(parts) == 2 {
				name := parseTOMLKey(parts[0])
				field := parseTOMLKey(parts[1])
				if name != "" && (field == "env" || field == "http_headers" || field == "env_http_headers") {
					current, sub = name, field
				}
			}
			continue
		}
		if current == "" {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		key = parseTOMLKey(key)
		value = strings.TrimSpace(value)
		if key == "" || value == "" {
			continue
		}
		for !tomlValueComplete(value) && lineIndex+1 < len(lines) {
			lineIndex++
			value += "\n" + stripper.strip(lines[lineIndex])
		}
		value = strings.TrimSpace(value)
		server := get(current)
		if sub != "" {
			text, ok := parseTOMLString(value)
			if !ok {
				continue
			}
			switch sub {
			case "env":
				if server.env == nil {
					server.env = map[string]string{}
				}
				server.env[key] = text
			case "http_headers":
				if server.httpHeaders == nil {
					server.httpHeaders = map[string]string{}
				}
				server.httpHeaders[key] = text
			case "env_http_headers":
				if server.envHTTPHeaders == nil {
					server.envHTTPHeaders = map[string]string{}
				}
				server.envHTTPHeaders[key] = text
			}
			continue
		}
		switch key {
		case "command":
			if text, ok := parseTOMLString(value); ok {
				server.command = text
			}
		case "url":
			if text, ok := parseTOMLString(value); ok {
				server.url = text
			}
		case "cwd":
			if text, ok := parseTOMLString(value); ok {
				server.cwd = text
			}
		case "bearer_token_env_var":
			if text, ok := parseTOMLString(value); ok {
				server.bearerTokenEnvVar = text
			}
		case "args":
			if args, ok := parseTOMLStringArray(value); ok {
				server.args = args
			}
		case "enabled":
			switch value {
			case "true":
				enabled := true
				server.enabled = &enabled
			case "false":
				enabled := false
				server.enabled = &enabled
			}
		case "env":
			if values, ok := parseTOMLStringMap(value); ok {
				server.env = values
			}
		case "http_headers":
			if values, ok := parseTOMLStringMap(value); ok {
				server.httpHeaders = values
			}
		case "env_http_headers":
			if values, ok := parseTOMLStringMap(value); ok {
				server.envHTTPHeaders = values
			}
		case "env_vars":
			if names, ok := parseTOMLEnvVars(value); ok {
				server.envVars = names
			}
		}
	}
	names := make([]string, 0, len(servers))
	for name := range servers {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		if _, exists := entries[name]; exists || !mcp.ValidName(name) {
			continue
		}
		server := servers[name]
		if server.enabled != nil && !*server.enabled {
			continue
		}
		if (server.command == "") == (server.url == "") {
			continue
		}
		out := map[string]any{}
		if server.command != "" {
			out["command"] = server.command
			if len(server.args) > 0 {
				out["args"] = server.args
			}
			if server.cwd != "" {
				out["cwd"] = server.cwd
			}
			env := map[string]string{}
			for k, v := range server.env {
				env[k] = piConfigLiteral(v)
			}
			for _, name := range server.envVars {
				if validEnvName(name) {
					env[name] = "${" + name + "}"
				}
			}
			if len(env) > 0 {
				out["env"] = env
			}
		} else {
			out["url"] = server.url
			headers := map[string]string{}
			for k, v := range server.httpHeaders {
				headers[k] = piConfigLiteral(v)
			}
			for k, name := range server.envHTTPHeaders {
				if validEnvName(name) {
					headers[k] = "${" + name + "}"
				}
			}
			if validEnvName(server.bearerTokenEnvVar) {
				headers["Authorization"] = "Bearer ${" + server.bearerTokenEnvVar + "}"
			}
			if len(headers) > 0 {
				out["headers"] = headers
			}
		}
		payload, err := json.Marshal(out)
		if err == nil {
			entries[name] = payload
		}
	}
}
