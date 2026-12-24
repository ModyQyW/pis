package mcp

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestListMergesProjectOverride(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	workspace := t.TempDir()
	write(t, filepath.Join(agentDir, "mcp.json"), `{
  "mcpServers": {
    "docs": {"url": "https://example.com/mcp", "description": "Docs"},
    "local": {"command": "npx", "args": ["-y", "tool"]}
  }
}`)
	write(t, filepath.Join(workspace, ".pi", "mcp.json"), `{
  "mcpServers": {
    "docs": {"enabled": false},
    "project": {"command": "uvx", "args": ["project-tool"]}
  }
}`)

	servers, err := List(workspace)
	if err != nil {
		t.Fatal(err)
	}
	if len(servers) != 3 {
		t.Fatalf("servers = %#v", servers)
	}
	if servers[0].Name != "docs" || servers[0].Enabled || servers[0].URL != "https://example.com/mcp" {
		t.Fatalf("docs merge = %#v", servers[0])
	}
	if servers[1].Name != "local" || !servers[1].Enabled || servers[1].Kind != "stdio" {
		t.Fatalf("local = %#v", servers[1])
	}
	if servers[2].Name != "project" || servers[2].Source != "project" {
		t.Fatalf("project = %#v", servers[2])
	}
}

func TestAddSetEnabledRemove(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	workspace := t.TempDir()

	if err := Add(workspace, AddRequest{
		Name:    "docs",
		Command: "npx",
		Args:    []string{"-y", "server"},
	}); err != nil {
		t.Fatal(err)
	}
	servers, err := List(workspace)
	if err != nil {
		t.Fatal(err)
	}
	if len(servers) != 1 || servers[0].Name != "docs" || !servers[0].Enabled {
		t.Fatalf("after add = %#v", servers)
	}
	if err := SetEnabled(workspace, "docs", false, false); err != nil {
		t.Fatal(err)
	}
	servers, _ = List(workspace)
	if servers[0].Enabled {
		t.Fatalf("enabled did not persist: %#v", servers[0])
	}
	if err := Remove(workspace, "docs", false); err != nil {
		t.Fatal(err)
	}
	servers, _ = List(workspace)
	if len(servers) != 0 {
		t.Fatalf("after remove = %#v", servers)
	}
}

func TestLocalOverrideForUserServer(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	workspace := t.TempDir()
	write(t, filepath.Join(agentDir, "mcp.json"), `{"mcpServers":{"docs":{"url":"https://example.com"}}}`)

	if err := SetEnabled(workspace, "docs", false, true); err != nil {
		t.Fatal(err)
	}
	servers, err := List(workspace)
	if err != nil {
		t.Fatal(err)
	}
	if len(servers) != 1 || servers[0].Enabled || servers[0].URL != "https://example.com" {
		t.Fatalf("override = %#v", servers)
	}
}

func TestAddRejectsExistingServer(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	workspace := t.TempDir()
	write(t, filepath.Join(agentDir, "mcp.json"), `{"mcpServers":{"docs":{"url":"https://example.com","headers":{"Authorization":"secret"}}}}`)

	err := Add(workspace, AddRequest{Name: "docs", Command: "npx"})
	if err == nil {
		t.Fatal("adding an existing server must fail")
	}
	servers, err := List(workspace)
	if err != nil {
		t.Fatal(err)
	}
	if len(servers) != 1 || servers[0].URL != "https://example.com" {
		t.Fatalf("existing entry was replaced: %#v", servers)
	}
}

func TestTrustedMCPCommandUsesTemporaryAgentDir(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell stub")
	}
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	workspace := t.TempDir()
	write(t, filepath.Join(agentDir, "mcp.json"), `{"mcpServers":{"user":{"url":"https://example.com/mcp"}}}`)
	write(t, filepath.Join(workspace, ".pi", "mcp.json"), `{"mcpServers":{"local":{"command":"tool"}}}`)
	out := filepath.Join(t.TempDir(), "out")
	t.Setenv("PIS_TEST_OUT", out)
	script := filepath.Join(t.TempDir(), "pi")
	body := `#!/bin/sh
printf '%s\n' "$PI_CODING_AGENT_DIR" > "$PIS_TEST_OUT"
cat "$PI_CODING_AGENT_DIR/trust.json" >> "$PIS_TEST_OUT" 2>/dev/null || true
printf '\n' >> "$PIS_TEST_OUT"
cat "$PI_CODING_AGENT_DIR/mcp.json" >> "$PIS_TEST_OUT" 2>/dev/null || true
printf '\n' >> "$PIS_TEST_OUT"
if [ "$2" = "login" ]; then
  printf '{"saved":true}\n' > "$PI_CODING_AGENT_DIR/mcp-auth.json"
fi
echo done
`
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	trusted := true
	svc := New(func() string { return script }, nil, func(path string) bool { return trusted && path == workspace })

	got, err := svc.Test(context.Background(), workspace)
	if err != nil || got != "done" {
		t.Fatalf("test output = %q, err = %v", got, err)
	}
	data, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSuffix(string(data), "\n"), "\n")
	if len(lines) < 3 {
		t.Fatalf("stub output = %q", data)
	}
	tempDir := lines[0]
	if tempDir == agentDir || !strings.Contains(filepath.Base(tempDir), "pis-mcp-agent-") {
		t.Fatalf("agent dir = %q, want temporary directory", tempDir)
	}
	if _, err := os.Stat(tempDir); !os.IsNotExist(err) {
		t.Fatalf("temporary agent dir still exists: %v", err)
	}
	var trust map[string]bool
	if err := json.Unmarshal([]byte(lines[1]), &trust); err != nil {
		t.Fatalf("trust.json = %q: %v", lines[1], err)
	}
	canonical := workspace
	if abs, err := filepath.Abs(workspace); err == nil {
		canonical = abs
		if resolved, err := filepath.EvalSymlinks(abs); err == nil {
			canonical = resolved
		}
	}
	if !trust[canonical] {
		t.Fatalf("trust.json = %#v, want trusted %q", trust, canonical)
	}
	if !strings.Contains(lines[2], `"user"`) {
		t.Fatalf("staged mcp.json = %q", lines[2])
	}

	if _, err := svc.Login(context.Background(), workspace, "local", true); err != nil {
		t.Fatal(err)
	}
	auth, err := os.ReadFile(filepath.Join(agentDir, "mcp-auth.json"))
	if err != nil || string(auth) != "{\"saved\":true}\n" {
		t.Fatalf("saved auth = %q, err = %v", auth, err)
	}
	if _, err := os.Stat(filepath.Join(agentDir, "trust.json")); !os.IsNotExist(err) {
		t.Fatalf("pi trust store was written: %v", err)
	}

	trusted = false
	if _, err := svc.Login(context.Background(), workspace, "local", true); err == nil {
		t.Fatal("local login must fail before project trust")
	}
	if _, err := svc.Test(context.Background(), workspace); err != nil {
		t.Fatal(err)
	}
	data, err = os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	lines = strings.Split(strings.TrimSuffix(string(data), "\n"), "\n")
	if len(lines) < 3 || lines[0] != agentDir || lines[1] != "" {
		t.Fatalf("untrusted command env = %q, agent = %q", lines, agentDir)
	}
}

func TestSyncMCPAuthMergesConcurrentChanges(t *testing.T) {
	agentDir := t.TempDir()
	initial := []byte(`{"docs":{"token":"old"},"keep":{"token":"same"},"removed":{"token":"x"}}`)
	if err := os.WriteFile(filepath.Join(agentDir, "mcp-auth.json"), initial, 0o600); err != nil {
		t.Fatal(err)
	}
	tempDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(tempDir, "mcp-auth.json"), []byte(`{"docs":{"token":"new"},"keep":{"token":"same"},"added":{"token":"y"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	// Another process updates an unchanged key and adds a key while pi runs.
	concurrent := []byte(`{"docs":{"token":"old"},"keep":{"token":"external"},"removed":{"token":"x"},"extra":{"token":"z"}}`)
	if err := os.WriteFile(filepath.Join(agentDir, "mcp-auth.json"), concurrent, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := syncMCPAuth(tempDir, agentDir, initial, true, true); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(agentDir, "mcp-auth.json"))
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]map[string]string
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatal(err)
	}
	if got["docs"]["token"] != "new" {
		t.Fatalf("docs = %#v, want new token", got["docs"])
	}
	if got["keep"]["token"] != "external" {
		t.Fatalf("unchanged key lost concurrent update: %#v", got["keep"])
	}
	if got["extra"]["token"] != "z" {
		t.Fatalf("concurrent key was dropped: %#v", got["extra"])
	}
	if _, ok := got["removed"]; ok {
		t.Fatalf("removed key survived successful command: %#v", got)
	}
	if got["added"]["token"] != "y" {
		t.Fatalf("added key missing: %#v", got)
	}
	// A failed command removes nothing.
	if err := os.WriteFile(filepath.Join(agentDir, "mcp-auth.json"), initial, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := syncMCPAuth(tempDir, agentDir, initial, true, false); err != nil {
		t.Fatal(err)
	}
	data, err = os.ReadFile(filepath.Join(agentDir, "mcp-auth.json"))
	if err != nil {
		t.Fatal(err)
	}
	got = nil
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatal(err)
	}
	if _, ok := got["removed"]; !ok {
		t.Fatalf("failed command deleted a key: %#v", got)
	}
	if got["added"]["token"] != "y" {
		t.Fatalf("failed command lost added key: %#v", got)
	}
}

func TestWritePreservesUnknownTopLevelKeys(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	workspace := t.TempDir()
	path := filepath.Join(agentDir, "mcp.json")
	write(t, path, `{"mcpServers":{"docs":{"url":"https://example.com"}},"custom":{"keep":true}}`)

	if err := SetEnabled(workspace, "docs", false, false); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatal(err)
	}
	if _, ok := doc["custom"]; !ok {
		t.Fatalf("unknown top-level key was dropped: %s", data)
	}
	var servers map[string]struct {
		Enabled *bool `json:"enabled"`
	}
	if err := json.Unmarshal(doc["mcpServers"], &servers); err != nil {
		t.Fatal(err)
	}
	if servers["docs"].Enabled == nil || *servers["docs"].Enabled {
		t.Fatalf("enabled did not persist: %s", data)
	}
}

func write(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestListWithoutWorkspaceReturnsUserServers(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	write(t, filepath.Join(agentDir, "mcp.json"), `{"mcpServers":{"docs":{"url":"https://example.com/mcp"}}}`)
	servers, err := List("")
	if err != nil {
		t.Fatal(err)
	}
	if len(servers) != 1 || servers[0].Name != "docs" || servers[0].Source != "user" {
		t.Fatalf("servers = %#v", servers)
	}
}

func TestListWithoutWorkspaceIgnoresLaunchProject(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	write(t, filepath.Join(agentDir, "mcp.json"), `{"mcpServers":{"docs":{"url":"https://example.com/mcp"}}}`)
	cwd := t.TempDir()
	write(t, filepath.Join(cwd, ".pi", "mcp.json"), `{"mcpServers":{"project":{"command":"tool"}}}`)
	t.Chdir(cwd)
	servers, err := List("")
	if err != nil {
		t.Fatal(err)
	}
	if len(servers) != 1 || servers[0].Name != "docs" || servers[0].Source != "user" {
		t.Fatalf("servers = %#v", servers)
	}
}

func TestProjectSymlinksAreRejected(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)

	t.Run("pi directory", func(t *testing.T) {
		workspace := t.TempDir()
		outside := t.TempDir()
		if err := os.Symlink(outside, filepath.Join(workspace, ".pi")); err != nil {
			t.Skipf("symlink not available: %v", err)
		}
		if err := Add(workspace, AddRequest{Name: "docs", Command: "tool", Local: true}); err == nil {
			t.Fatal("write through a symlinked .pi directory succeeded")
		}
		if _, err := os.Stat(filepath.Join(outside, "mcp.json")); !os.IsNotExist(err) {
			t.Fatalf("outside mcp.json was touched: %v", err)
		}
	})
	t.Run("mcp file", func(t *testing.T) {
		workspace := t.TempDir()
		if err := os.MkdirAll(filepath.Join(workspace, ".pi"), 0o755); err != nil {
			t.Fatal(err)
		}
		target := filepath.Join(t.TempDir(), "mcp.json")
		if err := os.Symlink(target, filepath.Join(workspace, ".pi", "mcp.json")); err != nil {
			t.Skipf("symlink not available: %v", err)
		}
		if err := Add(workspace, AddRequest{Name: "docs", Command: "tool", Local: true}); err == nil {
			t.Fatal("write through a symlinked mcp.json succeeded")
		}
		if _, err := os.Stat(target); !os.IsNotExist(err) {
			t.Fatalf("outside target was touched: %v", err)
		}
		if _, err := List(workspace); err == nil {
			t.Fatal("read through a symlinked mcp.json succeeded")
		}
	})
}

func TestWriteKeepsDanglingSymlink(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	target := filepath.Join(t.TempDir(), "mcp.json")
	link := filepath.Join(agentDir, "mcp.json")
	if err := os.Symlink(target, link); err != nil {
		t.Skipf("symlink not available: %v", err)
	}
	if err := Add("", AddRequest{Name: "docs", Command: "tool"}); err != nil {
		t.Fatal(err)
	}
	info, err := os.Lstat(link)
	if err != nil || info.Mode()&os.ModeSymlink == 0 {
		t.Fatalf("the link must stay a symlink: %v %v", info, err)
	}
	if _, err := os.Stat(target); err != nil {
		t.Fatalf("the target must be created: %v", err)
	}
}
