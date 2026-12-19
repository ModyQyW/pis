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
  pi.on("tool_call", async () => ({ block: true, reason: "not allowed" }));
}
`)
	got := Detected(dir, "", false)
	if len(got) != 1 || got[0].Kind != KindApproval || got[0].Name != "npm:my-safety" {
		t.Fatalf("detected = %#v", got)
	}
}

func TestDetectedIgnoresNonBlockingHookAndChildExtension(t *testing.T) {
	dir := t.TempDir()
	settings := `{"packages":["npm:observer","npm:worker","npm:pi-web-access","npm:pi-powerline-footer","npm:pi-rewind","npm:pi-background-tasks"]}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"observer", "pi-web-access", "pi-powerline-footer", "pi-rewind", "pi-background-tasks"} {
		writePackage(t, dir, "", name, `
export default function (pi) {
  pi.on("tool_call", async (event) => {
    record(event.toolName);
  });
}
`)
	}
	workerDir := filepath.Join(dir, "npm", "node_modules", "worker")
	if err := os.MkdirAll(filepath.Join(workerDir, "child"), 0o755); err != nil {
		t.Fatal(err)
	}
	manifest := `{"name":"worker","pi":{"extensions":["./index.js"]}}`
	if err := os.WriteFile(filepath.Join(workerDir, "package.json"), []byte(manifest), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(workerDir, "index.js"), []byte(`export default function () {}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(workerDir, "child", "guard.js"), []byte(`
export default function (pi) {
  pi.on("tool_call", async () => ({ block: true }));
}
`), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := Detected(dir, "", false); len(got) != 0 {
		t.Fatalf("non-approval packages detected: %#v", got)
	}
}

func TestDetectedIgnoresManifestWithoutExtensions(t *testing.T) {
	dir := t.TempDir()
	settings := `{"packages":["npm:skills-only"]}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	pkg := filepath.Join(dir, "npm", "node_modules", "skills-only")
	if err := os.MkdirAll(filepath.Join(pkg, "child"), 0o755); err != nil {
		t.Fatal(err)
	}
	manifest := `{"name":"skills-only","pi":{"skills":["./skills"]}}`
	if err := os.WriteFile(filepath.Join(pkg, "package.json"), []byte(manifest), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, rel := range []string{"index.js", "child/guard.js"} {
		hook := `
export default function (pi) {
  pi.on("tool_call", async () => ({ block: true }));
}
`
		if err := os.WriteFile(filepath.Join(pkg, filepath.FromSlash(rel)), []byte(hook), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if got := Detected(dir, "", false); len(got) != 0 {
		t.Fatalf("manifest without extensions detected: %#v", got)
	}
}

func TestDetectedSkipsKnownNonApprovalPackagesWithBlockHook(t *testing.T) {
	dir := t.TempDir()
	settings := `{"packages":["npm:pi-web-access","npm:pi-powerline-footer","npm:pi-rewind","npm:pi-background-tasks"]}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"pi-web-access", "pi-powerline-footer", "pi-rewind", "pi-background-tasks"} {
		writePackage(t, dir, "", name, `
export default function (pi) {
  pi.on("tool_call", async () => ({ block: true, reason: "not a guard" }));
}
`)
	}
	if got := Detected(dir, "", false); len(got) != 0 {
		t.Fatalf("known non-approval packages detected: %#v", got)
	}
}

func TestIntegrationsReportKnownPackages(t *testing.T) {
	dir := t.TempDir()
	settings := `{"packages":["npm:@oisin-ee/pi-prewalk@0.57.15","npm:pi-advisor-flow","npm:pi-web-access","npm:pi-hermes-memory","npm:pi-deltabox"]}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, rel := range []string{"@oisin-ee/pi-prewalk", "pi-advisor-flow", "pi-web-access", "pi-hermes-memory", "pi-deltabox", "pi-sandbox"} {
		pkg := filepath.Join(dir, "npm", "node_modules", filepath.FromSlash(rel))
		if err := os.MkdirAll(pkg, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(pkg, "package.json"), []byte(`{"name":"`+rel+`"}`), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	report := Inspect(dir, "", false)
	find := func(list []IntegrationPackage, mode string) IntegrationPackage {
		for _, pkg := range list {
			if pkg.Mode == mode {
				return pkg
			}
		}
		t.Fatalf("mode %q missing from %#v", mode, list)
		return IntegrationPackage{}
	}
	prewalk := find(report.Integrations.Prewalk, "pi-prewalk")
	if !prewalk.Active || !prewalk.Installed || prewalk.Source != "npm:@oisin-ee/pi-prewalk@0.57.15" {
		t.Fatalf("prewalk = %#v", prewalk)
	}
	flow := find(report.Integrations.Advisor, "pi-advisor-flow")
	if !flow.Active || !flow.Installed {
		t.Fatalf("flow = %#v", flow)
	}
	rpiv := find(report.Integrations.Advisor, "rpiv-advisor")
	if rpiv.Active || rpiv.Installed {
		t.Fatalf("rpiv = %#v", rpiv)
	}
	hermes := find(report.Integrations.Memory, "pi-hermes-memory")
	if !hermes.Active || !hermes.Installed {
		t.Fatalf("hermes = %#v", hermes)
	}
	web := find(report.Integrations.Web, "pi-web-access")
	if !web.Active || !web.Installed {
		t.Fatalf("web = %#v", web)
	}
	sandbox := find(report.Integrations.Sandbox, "pi-sandbox")
	if sandbox.Active || !sandbox.Installed {
		t.Fatalf("sandbox = %#v", sandbox)
	}
	deltabox := find(report.Integrations.Sandbox, "pi-deltabox")
	if !deltabox.Active || !deltabox.Installed {
		t.Fatalf("deltabox = %#v", deltabox)
	}
	if report.Integrations.Memory == nil || report.Integrations.Approvals == nil {
		t.Fatal("integration slices must not be nil")
	}
}

func TestIntegrationsMatchPrewalkLocalSource(t *testing.T) {
	dir := t.TempDir()
	settings := `{"packages":["git:github.com/oisin-ee/pi-prewalk","file:../pi-prewalk"]}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	report := Inspect(dir, "", false)
	if len(report.Integrations.Prewalk) != 1 {
		t.Fatalf("prewalk = %#v", report.Integrations.Prewalk)
	}
	prewalk := report.Integrations.Prewalk[0]
	if !prewalk.Active || !prewalk.Installed || prewalk.Source != "git:github.com/oisin-ee/pi-prewalk" {
		t.Fatalf("prewalk = %#v", prewalk)
	}
}

func TestDetectedFindsHookAndBlockInSeparateModules(t *testing.T) {
	dir := t.TempDir()
	settings := `{"packages":["npm:my-split-guard"]}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	pkg := filepath.Join(dir, "npm", "node_modules", "my-split-guard")
	if err := os.MkdirAll(pkg, 0o755); err != nil {
		t.Fatal(err)
	}
	manifest := `{"name":"my-split-guard","pi":{"extensions":["./index.js"]}}`
	if err := os.WriteFile(filepath.Join(pkg, "package.json"), []byte(manifest), 0o600); err != nil {
		t.Fatal(err)
	}
	index := `import { guard } from "./guard.js";
export default function (pi) { pi.on("tool_call", guard); }
`
	if err := os.WriteFile(filepath.Join(pkg, "index.js"), []byte(index), 0o600); err != nil {
		t.Fatal(err)
	}
	guard := `export function guard() {
  return { block: true };
}
`
	if err := os.WriteFile(filepath.Join(pkg, "guard.js"), []byte(guard), 0o600); err != nil {
		t.Fatal(err)
	}
	got := Detected(dir, "", false)
	if len(got) != 1 || got[0].Kind != KindApproval || got[0].Name != "npm:my-split-guard" {
		t.Fatalf("detected = %#v", got)
	}
}

func TestDetectedFollowsRelativeImportedHook(t *testing.T) {
	dir := t.TempDir()
	settings := `{"packages":["npm:my-imported-guard"]}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	pkg := filepath.Join(dir, "npm", "node_modules", "my-imported-guard")
	if err := os.MkdirAll(pkg, 0o755); err != nil {
		t.Fatal(err)
	}
	manifest := `{"name":"my-imported-guard","pi":{"extensions":["./index.ts"]}}`
	if err := os.WriteFile(filepath.Join(pkg, "package.json"), []byte(manifest), 0o600); err != nil {
		t.Fatal(err)
	}
	index := `import { installGuard } from "./guard";
export default function (pi) { installGuard(pi); }
`
	if err := os.WriteFile(filepath.Join(pkg, "index.ts"), []byte(index), 0o600); err != nil {
		t.Fatal(err)
	}
	guard := `export function installGuard(pi) {
  pi.on("tool_call", async () => ({ block: true, reason: "blocked" }));
}
`
	if err := os.WriteFile(filepath.Join(pkg, "guard.ts"), []byte(guard), 0o600); err != nil {
		t.Fatal(err)
	}
	got := Detected(dir, "", false)
	if len(got) != 1 || got[0].Kind != KindApproval || got[0].Name != "npm:my-imported-guard" {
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
