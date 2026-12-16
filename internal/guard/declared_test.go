package guard

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"pis/internal/piconf"
)

func writePackage(t *testing.T, root, scope, name, index string) {
	t.Helper()
	dir := filepath.Join(root, "npm", "node_modules", filepath.FromSlash(name))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	manifest := map[string]any{
		"name":     name,
		"pi":       map[string]any{"extensions": []string{"./index.js"}},
		"keywords": []string{"pi-package"},
	}
	data, _ := json.Marshal(manifest)
	if err := os.WriteFile(filepath.Join(dir, "package.json"), data, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.js"), []byte(index), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestDeclaredGoalToolsAndConflictDisable(t *testing.T) {
	dir := t.TempDir()
	settings := `{"theme":"dark","packages":["npm:team-core","npm:team-extra"]}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	writePackage(t, dir, "", "team-core", `
export default function (pi) {
  pi.registerTool({
    name: "create_goal",
    execute() {},
  });
}
`)
	writePackage(t, dir, "", "team-extra", `
export default function (pi) {
  pi.registerTool({
    name: "get_goal",
    execute() {},
  });
  pi.registerTool({
    name: "create_goal",
    execute() {},
  });
}
`)
	goals := GoalPackages(dir, "", false)
	if len(goals) != 2 {
		t.Fatalf("goals = %#v", goals)
	}
	if goals[0].Mode != "declared:npm:team-core" || len(goals[0].Tools) != 1 {
		t.Fatalf("first goal = %#v", goals[0])
	}
	conflicts := Conflicts(dir, "", false)
	if len(conflicts) != 1 || len(conflicts[0].Sources) != 2 || conflicts[0].Tools[0] != "create_goal" {
		t.Fatalf("conflicts = %#v", conflicts)
	}
	if _, err := piconf.DisablePackage(dir, "", false, "npm:team-extra"); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "settings.json"))
	if err != nil {
		t.Fatal(err)
	}
	var parsed struct {
		Theme    string `json:"theme"`
		Packages []any  `json:"packages"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatal(err)
	}
	if parsed.Theme != "dark" || len(parsed.Packages) != 2 {
		t.Fatalf("settings after disable = %s", raw)
	}
	entry, _ := parsed.Packages[1].(map[string]any)
	if entry["autoload"] != false || entry["source"] != "npm:team-extra" {
		t.Fatalf("disabled entry = %#v", parsed.Packages[1])
	}
	if goals := GoalPackages(dir, "", false); len(goals) != 1 || goals[0].Source != "npm:team-core" {
		t.Fatalf("goals after disable = %#v", goals)
	}
	if conflicts := Conflicts(dir, "", false); len(conflicts) != 0 {
		t.Fatalf("conflicts after disable = %#v", conflicts)
	}
}

func TestDetectedUsesToolCallHookForUnknownGuard(t *testing.T) {
	dir := t.TempDir()
	settings := `{"packages":["npm:my-safety"]}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	writePackage(t, dir, "", "my-safety", `
export default function (pi) {
  pi.on("tool_call", async () => undefined);
}
`)
	got := Detected(dir, "", false)
	if len(got) != 1 || got[0].Kind != KindApproval || got[0].Name != "npm:my-safety" {
		t.Fatalf("detected = %#v", got)
	}
}

func TestDeclaredSurfacesAndPlans(t *testing.T) {
	dir := t.TempDir()
	settings := `{"packages":["npm:clicker","npm:viewer","npm:planner"]}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	writePackage(t, dir, "", "clicker", `pi.registerTool({ name: "computer_click" })`)
	writePackage(t, dir, "", "viewer", `pi.registerTool({ name: "browser_open" })`)
	writePackage(t, dir, "", "planner", `pi.registerTool({ name: "plan_set" })`)
	computer, browser := Surfaces(dir, "", false)
	if len(computer) != 1 || computer[0].Kind != SurfaceComputer || computer[0].Name != "npm:clicker" {
		t.Fatalf("computer = %#v", computer)
	}
	if len(browser) != 1 || browser[0].Kind != SurfaceBrowser || browser[0].Source != "npm:viewer" {
		t.Fatalf("browser = %#v", browser)
	}
	plans := PlanPackages(dir, "", false)
	if len(plans) != 1 || !strings.HasPrefix(plans[0].Mode, "declared:") || plans[0].Tools[0] != "plan_set" {
		t.Fatalf("plans = %#v", plans)
	}
}
