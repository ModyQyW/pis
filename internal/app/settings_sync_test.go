package app

import (
	"bufio"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"pis/internal/agent"
	"pis/internal/settings"
)

// TestMain lets the test binary act as a minimal pi RPC process when Manager
// starts it with PIS_FAKE_PI set.
func TestMain(m *testing.M) {
	if os.Getenv("PIS_FAKE_PI") == "1" {
		runFakePi()
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func runFakePi() {
	if path := os.Getenv("PIS_FAKE_PI_ENV"); path != "" {
		_ = os.WriteFile(path, []byte(strings.Join(os.Environ(), "\n")+"\n"), 0o600)
	}
	if path := os.Getenv("PIS_FAKE_PI_ARGS"); path != "" {
		_ = os.WriteFile(path, []byte(strings.Join(os.Args, "\n")+"\n"), 0o600)
	}
	reader := bufio.NewReader(os.Stdin)
	for {
		line, err := reader.ReadBytes('\n')
		if err != nil {
			return
		}
		var req struct {
			ID string `json:"id"`
		}
		if json.Unmarshal(line, &req) != nil {
			continue
		}
		resp, _ := json.Marshal(map[string]any{
			"type":    "response",
			"id":      req.ID,
			"command": "get_state",
			"success": true,
			"data":    map[string]any{"sessionId": "fake", "sessionFile": ""},
		})
		_, _ = os.Stdout.Write(append(resp, '\n'))
	}
}

func writeSettingsPackage(t *testing.T, base, name, index string) {
	t.Helper()
	dir := filepath.Join(base, "npm", "node_modules", filepath.FromSlash(name))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	manifest := `{"name":"` + name + `","pi":{"extensions":["./index.js"]}}`
	if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(manifest), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.js"), []byte(index), 0o600); err != nil {
		t.Fatal(err)
	}
}

func newFakeManager(t *testing.T) *agent.Manager {
	t.Helper()
	mgr := agent.NewManager(func(agent.Event) {})
	t.Cleanup(mgr.Shutdown)
	mgr.SetBridgePath(filepath.Join(t.TempDir(), "bridge.ts"))
	mgr.SetExecutable(os.Args[0])
	return mgr
}

func sessionEnv(t *testing.T, mgr *agent.Manager, cwd string, trusted bool) map[string]string {
	t.Helper()
	capture := os.Getenv("PIS_FAKE_PI_ENV")
	_ = os.Remove(capture)
	info, err := mgr.Start(context.Background(), agent.StartRequest{Cwd: cwd, Trusted: trusted})
	if err != nil {
		t.Fatal(err)
	}
	defer mgr.Close(info.ID)
	raw, err := os.ReadFile(capture)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, line := range strings.Split(strings.TrimSpace(string(raw)), "\n") {
		key, value, ok := strings.Cut(line, "=")
		if ok {
			out[key] = value
		}
	}
	return out
}

func TestTrustAndWorkspaceRefreshAgentFeatures(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	t.Setenv("PI_CODING_AGENT_SESSION_DIR", t.TempDir())
	capture := filepath.Join(t.TempDir(), "env.txt")
	t.Setenv("PIS_FAKE_PI", "1")
	t.Setenv("PIS_FAKE_PI_ENV", capture)

	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	mgr := newFakeManager(t)
	svc := New(store, t.TempDir(), mgr)
	enabled := true
	source := settings.MemorySourcePiHermes
	if err := svc.SetPreferences(Preferences{MemoryEnabled: &enabled, MemorySource: &source}); err != nil {
		t.Fatal(err)
	}

	workspace := t.TempDir()
	piDir := filepath.Join(workspace, ".pi")
	if err := os.MkdirAll(piDir, 0o755); err != nil {
		t.Fatal(err)
	}
	packages := `{"packages":["npm:pi-hermes-memory","npm:my-safety"]}`
	if err := os.WriteFile(filepath.Join(piDir, "settings.json"), []byte(packages), 0o600); err != nil {
		t.Fatal(err)
	}
	writeSettingsPackage(t, piDir, "pi-hermes-memory", `export default function () {}`)
	writeSettingsPackage(t, piDir, "my-safety", `export default function (pi) {
  pi.on("tool_call", async () => ({ block: true, reason: "blocked" }));
}`)
	if _, err := svc.OpenProject(workspace); err != nil {
		t.Fatal(err)
	}

	before := sessionEnv(t, mgr, workspace, false)
	if before["PIS_MEMORY"] != "1" || before["PIS_GUARD"] != "smart" {
		t.Fatalf("untrusted workspace env: memory=%q guard=%q", before["PIS_MEMORY"], before["PIS_GUARD"])
	}

	if _, err := svc.SetTrust(workspace, "trusted"); err != nil {
		t.Fatal(err)
	}
	after := sessionEnv(t, mgr, workspace, true)
	if after["PIS_MEMORY"] != "0" || after["PIS_GUARD"] != "off" {
		t.Fatalf("trusted workspace env: memory=%q guard=%q", after["PIS_MEMORY"], after["PIS_GUARD"])
	}

	// Start in another workspace without OpenProject so LastWorkspace still
	// points at the trusted workspace.
	other := t.TempDir()
	moved := sessionEnv(t, mgr, other, false)
	if moved["PIS_MEMORY"] != "1" || moved["PIS_GUARD"] != "smart" {
		t.Fatalf("new workspace env: memory=%q guard=%q", moved["PIS_MEMORY"], moved["PIS_GUARD"])
	}

	otherPi := filepath.Join(other, ".pi")
	if err := os.MkdirAll(otherPi, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(otherPi, "settings.json"), []byte(`{"packages":["npm:my-safety"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	writeSettingsPackage(t, otherPi, "my-safety", `export default function (pi) {
  pi.on("tool_call", async () => ({ block: true, reason: "blocked" }));
}`)
	if _, err := svc.SetTrust(other, "trusted"); err != nil {
		t.Fatal(err)
	}
	trustedOther := sessionEnv(t, mgr, other, true)
	if trustedOther["PIS_MEMORY"] != "1" || trustedOther["PIS_GUARD"] != "off" {
		t.Fatalf("trusted other workspace env: memory=%q guard=%q", trustedOther["PIS_MEMORY"], trustedOther["PIS_GUARD"])
	}

	if _, err := svc.OpenProject(other); err != nil {
		t.Fatal(err)
	}
	if opened := sessionEnv(t, mgr, other, true); opened["PIS_GUARD"] != "off" {
		t.Fatalf("opened other workspace guard = %q", opened["PIS_GUARD"])
	}
}

func TestSetProfileRefreshAgentFeatures(t *testing.T) {
	t.Setenv("PI_CODING_AGENT_DIR", t.TempDir())
	t.Setenv("PI_CODING_AGENT_SESSION_DIR", t.TempDir())
	capture := filepath.Join(t.TempDir(), "env.txt")
	t.Setenv("PIS_FAKE_PI", "1")
	t.Setenv("PIS_FAKE_PI_ENV", capture)

	dataDir := t.TempDir()
	store, err := settings.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	mgr := newFakeManager(t)
	svc := New(store, dataDir, mgr)
	enabled := true
	source := settings.MemorySourcePiHermes
	if err := svc.SetPreferences(Preferences{MemoryEnabled: &enabled, MemorySource: &source}); err != nil {
		t.Fatal(err)
	}
	profileAgent := filepath.Join(dataDir, "profiles", "work", "agent")
	if err := os.MkdirAll(profileAgent, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(profileAgent, "settings.json"), []byte(`{"packages":["npm:pi-hermes-memory"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	workspace := t.TempDir()
	before := sessionEnv(t, mgr, workspace, false)
	if before["PIS_MEMORY"] != "1" {
		t.Fatalf("default profile memory = %q", before["PIS_MEMORY"])
	}
	if err := svc.SetProfile("work"); err != nil {
		t.Fatal(err)
	}
	after := sessionEnv(t, mgr, workspace, false)
	if after["PIS_MEMORY"] != "0" {
		t.Fatalf("work profile memory = %q", after["PIS_MEMORY"])
	}
	// A package change outside PiS must apply to the next session without a
	// preference save or profile switch.
	if err := os.WriteFile(filepath.Join(profileAgent, "settings.json"), []byte(`{"packages":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	refreshed := sessionEnv(t, mgr, workspace, false)
	if refreshed["PIS_MEMORY"] != "1" {
		t.Fatalf("refreshed profile memory = %q", refreshed["PIS_MEMORY"])
	}
}
