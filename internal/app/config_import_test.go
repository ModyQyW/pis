package app

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"pis/internal/settings"
)

func TestImportAgentConfigRequiresTrustAndCopiesProjectResources(t *testing.T) {
	workspace := t.TempDir()
	mustWriteFile(t, filepath.Join(workspace, ".claude", "skills", "review", "SKILL.md"), "---\nname: review\n---\nReview.\n")
	mustWriteFile(t, filepath.Join(workspace, ".claude", "commands", "fix.md"), "Fix the issue.\n")
	mustWriteFile(t, filepath.Join(workspace, ".mcp.json"), `{"mcpServers":{"docs":{"command":"npx","args":["-y","docs"]}}}`)
	mustWriteFile(t, filepath.Join(workspace, ".codex", "config.toml"), "[mcp_servers.search]\ncommand = \"search-mcp\"\nargs = [\"--stdio\"]\n")

	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	result, err := svc.ImportAgentConfig(workspace)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Skills) != 1 || result.Skills[0] != "review" {
		t.Fatalf("skills = %#v", result.Skills)
	}
	if len(result.Prompts) != 1 || result.Prompts[0] != "fix.md" {
		t.Fatalf("prompts = %#v", result.Prompts)
	}
	if len(result.MCPServers) != 2 || result.MCPServers[0] != "docs" || result.MCPServers[1] != "search" {
		t.Fatalf("mcp = %#v", result.MCPServers)
	}
	data, err := os.ReadFile(filepath.Join(workspace, ".pi", "skills", "review", "SKILL.md"))
	if err != nil || string(data) == "" {
		t.Fatalf("skill copy: %v", err)
	}
	data, err = os.ReadFile(filepath.Join(workspace, ".pi", "mcp.json"))
	if err != nil || len(data) == 0 {
		t.Fatalf("mcp copy: %v", err)
	}
	if _, err := svc.SetTrust(workspace, "trusted"); err != nil {
		t.Fatal(err)
	}
	again, err := svc.ImportAgentConfig(workspace)
	if err != nil {
		t.Fatal(err)
	}
	if len(again.Skills)+len(again.Prompts)+len(again.MCPServers) != 0 {
		t.Fatalf("second import changed targets: %#v", again)
	}
}

func TestImportAgentConfigRejectsSymlinkSourcesAndTargets(t *testing.T) {
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)

	outside := t.TempDir()
	mustWriteFile(t, filepath.Join(outside, "skills", "evil", "SKILL.md"), "---\nname: evil\n---\n")
	sourceWorkspace := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(sourceWorkspace, ".claude")); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}
	if _, err := svc.SetTrust(sourceWorkspace, "trusted"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ImportAgentConfig(sourceWorkspace); err == nil {
		t.Fatal("symlinked source directory was imported")
	}
	if _, err := os.Stat(filepath.Join(sourceWorkspace, ".pi", "skills", "evil", "SKILL.md")); err == nil {
		t.Fatal("symlinked source wrote a skill")
	}

	workspace := t.TempDir()
	mustWriteFile(t, filepath.Join(workspace, ".mcp.json"), `{"mcpServers":{"docs":{"command":"docs-mcp"}}}`)
	if err := os.MkdirAll(filepath.Join(workspace, ".pi"), 0o755); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(t.TempDir(), "mcp.json")
	mustWriteFile(t, target, `{"mcpServers":{}}`)
	if err := os.Symlink(target, filepath.Join(workspace, ".pi", "mcp.json")); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}
	if _, err := svc.SetTrust(workspace, "trusted"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ImportAgentConfig(workspace); err == nil {
		t.Fatal("symlinked target file was written")
	}
	data, err := os.ReadFile(target)
	if err != nil || string(data) != `{"mcpServers":{}}` {
		t.Fatalf("target changed: %q %v", data, err)
	}
}

func TestImportAgentConfigMapsCodexMCPServerFields(t *testing.T) {
	workspace := t.TempDir()
	mustWriteFile(t, filepath.Join(workspace, ".codex", "config.toml"), `[mcp_servers.search]
command = "search-mcp"
args = ["--stdio", "a,b"]
cwd = "tools"
env = { API_KEY = "plain", LITERAL = "!echo $HOME" }
env_vars = ["LOCAL_TOKEN", { name = "REMOTE_TOKEN", source = "remote" }, { name = "LOCAL_KEY", source = "local" }]

[mcp_servers.search.env]
EXTRA = "value # not comment" # trailing comment

[mcp_servers.docs]
url = "https://example.com/mcp"
bearer_token_env_var = "DOCS_TOKEN"
http_headers = { "X-Client" = "cli", "X-Command" = "!touch /tmp/x" }
env_http_headers = { "X-Org" = "ORG_ID" }

 [mcp_servers.disabled]
 command = "off"
 enabled = false

 [mcp_servers.multi]
 command = "multi-mcp"

 [mcp_servers.multi.env]
 TEXT = """
 # not a comment
 two"""
`)
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	if _, err := svc.SetTrust(workspace, "trusted"); err != nil {
		t.Fatal(err)
	}
	result, err := svc.ImportAgentConfig(workspace)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.MCPServers) != 3 || result.MCPServers[0] != "docs" || result.MCPServers[1] != "multi" || result.MCPServers[2] != "search" {
		t.Fatalf("mcp = %#v", result.MCPServers)
	}
	data, err := os.ReadFile(filepath.Join(workspace, ".pi", "mcp.json"))
	if err != nil {
		t.Fatal(err)
	}
	var root struct {
		MCPServers map[string]map[string]any `json:"mcpServers"`
	}
	if err := json.Unmarshal(data, &root); err != nil {
		t.Fatal(err)
	}
	if _, exists := root.MCPServers["disabled"]; exists {
		t.Fatal("disabled Codex server was imported")
	}
	search := root.MCPServers["search"]
	if search["command"] != "search-mcp" || search["cwd"] != "tools" {
		t.Fatalf("search transport = %#v", search)
	}
	args, _ := search["args"].([]any)
	if len(args) != 2 || args[0] != "--stdio" || args[1] != "a,b" {
		t.Fatalf("search args = %#v", search["args"])
	}
	env, _ := search["env"].(map[string]any)
	wantEnv := map[string]string{
		"API_KEY":     "plain",
		"LITERAL":     "$!echo $$HOME",
		"EXTRA":       "value # not comment",
		"LOCAL_TOKEN": "${LOCAL_TOKEN}",
		"LOCAL_KEY":   "${LOCAL_KEY}",
	}
	if len(env) != len(wantEnv) {
		t.Fatalf("search env = %#v", env)
	}
	for key, want := range wantEnv {
		if env[key] != want {
			t.Fatalf("search env[%q] = %#v, want %q", key, env[key], want)
		}
	}
	multiEnv, _ := root.MCPServers["multi"]["env"].(map[string]any)
	if multiEnv["TEXT"] != "# not a comment\ntwo" {
		t.Fatalf("multi env = %#v", multiEnv)
	}
	docs := root.MCPServers["docs"]
	if docs["url"] != "https://example.com/mcp" {
		t.Fatalf("docs transport = %#v", docs)
	}
	headers, _ := docs["headers"].(map[string]any)
	wantHeaders := map[string]string{
		"Authorization": "Bearer ${DOCS_TOKEN}",
		"X-Client":      "cli",
		"X-Command":     "$!touch /tmp/x",
		"X-Org":         "${ORG_ID}",
	}
	if len(headers) != len(wantHeaders) {
		t.Fatalf("docs headers = %#v", headers)
	}
	for key, want := range wantHeaders {
		if headers[key] != want {
			t.Fatalf("docs headers[%q] = %#v, want %q", key, headers[key], want)
		}
	}
}

func TestImportAgentConfigEscapesClaudeAndOpenCodeMCPLiterals(t *testing.T) {
	workspace := t.TempDir()
	mustWriteFile(t, filepath.Join(workspace, ".mcp.json"), `{"mcpServers":{"claude":{"command":"tool","env":{"E":"!touch /tmp/x","D":"$HOME"},"headers":{"X":"!cmd","Y":"$HOME"}}}}`)
	mustWriteFile(t, filepath.Join(workspace, "opencode.json"), `{"mcp":{"remote":{"type":"remote","url":"https://example.com/mcp","headers":{"Authorization":"Bearer $TOKEN","X":"!cmd"}},"local":{"type":"local","command":["tool"],"environment":{"E":"!sh","F":"$HOME"}}}}`)
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	if _, err := svc.SetTrust(workspace, "trusted"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ImportAgentConfig(workspace); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(workspace, ".pi", "mcp.json"))
	if err != nil {
		t.Fatal(err)
	}
	var root struct {
		MCPServers map[string]map[string]any `json:"mcpServers"`
	}
	if err := json.Unmarshal(data, &root); err != nil {
		t.Fatal(err)
	}
	checkMap := func(server, field string, want map[string]string) {
		t.Helper()
		got, _ := root.MCPServers[server][field].(map[string]any)
		if len(got) != len(want) {
			t.Fatalf("%s.%s = %#v, want %#v", server, field, got, want)
		}
		for key, value := range want {
			if got[key] != value {
				t.Fatalf("%s.%s[%q] = %#v, want %q", server, field, key, got[key], value)
			}
		}
	}
	checkMap("claude", "env", map[string]string{"E": "$!touch /tmp/x", "D": "$$HOME"})
	checkMap("claude", "headers", map[string]string{"X": "$!cmd", "Y": "$$HOME"})
	checkMap("remote", "headers", map[string]string{"Authorization": "Bearer $$TOKEN", "X": "$!cmd"})
	checkMap("local", "env", map[string]string{"E": "$!sh", "F": "$$HOME"})
}

func TestPiConfigLiteral(t *testing.T) {
	cases := map[string]string{
		"plain":  "plain",
		"$HOME":  "$$HOME",
		"!cmd":   "$!cmd",
		"!$HOME": "$!$$HOME",
		"$!":     "$$!",
	}
	for input, want := range cases {
		if got := piConfigLiteral(input); got != want {
			t.Fatalf("piConfigLiteral(%q) = %q, want %q", input, got, want)
		}
	}
}

func mustWriteFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}
