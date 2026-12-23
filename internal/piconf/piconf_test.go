package piconf

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"pis/internal/settings"
	"pis/internal/trust"
)

func setupAgent(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", dir)
	t.Setenv("HOME", t.TempDir())
	return dir
}

func writeFile(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestSetResourceEnabledTogglesExactPath(t *testing.T) {
	// A legacy skills object keeps its fields when a resource is disabled.
	agent := setupAgent(t)
	settingsPath := filepath.Join(agent, "settings.json")
	writeFile(t, settingsPath, `{"skills":["!**/ignored/**","+old-skill","./keep"]}`)
	skillPath := filepath.Join(agent, "skills", "review", "SKILL.md")
	writeFile(t, skillPath, "---\nname: review\ndescription: Review.\n---\n")

	changed, err := SetResourceEnabled(agent, "", false, "skills", skillPath, false, false)
	if err != nil || !changed {
		t.Fatalf("disable: changed=%v err=%v", changed, err)
	}
	data, err := os.ReadFile(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	text := string(data)
	if !strings.Contains(text, `"-`+skillPath+`"`) || !strings.Contains(text, `"!**/ignored/**"`) ||
		!strings.Contains(text, `"+old-skill"`) || !strings.Contains(text, `"./keep"`) {
		t.Fatalf("settings after disable = %s", text)
	}
	changed, err = SetResourceEnabled(agent, "", false, "skills", skillPath, false, false)
	if err != nil || changed {
		t.Fatalf("repeated disable: changed=%v err=%v", changed, err)
	}
	changed, err = SetResourceEnabled(agent, "", false, "skills", skillPath, false, true)
	if err != nil || !changed {
		t.Fatalf("enable: changed=%v err=%v", changed, err)
	}
	data, err = os.ReadFile(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	text = string(data)
	if strings.Contains(text, `"-`+skillPath+`"`) || !strings.Contains(text, `"+`+skillPath+`"`) {
		t.Fatalf("settings after enable = %s", text)
	}
	changed, err = SetResourceEnabled(agent, "", false, "skills", skillPath, false, false)
	if err != nil || !changed {
		t.Fatalf("disable after enable: changed=%v err=%v", changed, err)
	}
	data, err = os.ReadFile(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	text = string(data)
	if strings.Contains(text, `"+`+skillPath+`"`) || !strings.Contains(text, `"-`+skillPath+`"`) {
		t.Fatalf("settings after disable = %s", text)
	}
}

func TestSetResourceEnabledRejectsSymlinkedProjectSettings(t *testing.T) {
	agent := setupAgent(t)
	workspace := t.TempDir()
	outside := filepath.Join(t.TempDir(), "settings.json")
	if err := os.WriteFile(outside, []byte("{}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(workspace, ".pi"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(workspace, ".pi", "settings.json")); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}
	skill := filepath.Join(workspace, ".pi", "skills", "notes", "SKILL.md")
	writeFile(t, skill, "---\nname: notes\ndescription: test\n---\n")
	if _, err := SetResourceEnabled(agent, workspace, true, "skills", skill, true, false); err == nil {
		t.Fatal("symlinked project settings were accepted")
	}
	data, err := os.ReadFile(outside)
	if err != nil || string(data) != "{}\n" {
		t.Fatalf("outside settings changed: %q %v", data, err)
	}
}

func TestSetResourceEnabledReplacesConfiguredPath(t *testing.T) {
	agent := setupAgent(t)
	settingsPath := filepath.Join(agent, "settings.json")
	writeFile(t, settingsPath, `{"skills":["./extra"]}`)
	extra := filepath.Join(agent, "extra")
	writeFile(t, filepath.Join(extra, "SKILL.md"), "---\nname: extra\ndescription: Extra.\n---\n")

	changed, err := SetResourceEnabled(agent, "", false, "skills", extra, false, false)
	if err != nil || !changed {
		t.Fatalf("disable: changed=%v err=%v", changed, err)
	}
	data, err := os.ReadFile(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	text := string(data)
	if strings.Contains(text, `"./extra"`) || !strings.Contains(text, `"-`+extra+`"`) {
		t.Fatalf("settings after disable = %s", text)
	}
	snap, err := New(nil).Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	var disabled *Resource
	for i := range snap.Skills {
		if snap.Skills[i].Name == "extra" {
			disabled = &snap.Skills[i]
		}
	}
	if disabled == nil || disabled.Active {
		t.Fatalf("disabled skill = %+v", snap.Skills)
	}

	changed, err = SetResourceEnabled(agent, "", false, "skills", extra, false, true)
	if err != nil || !changed {
		t.Fatalf("enable: changed=%v err=%v", changed, err)
	}
	data, err = os.ReadFile(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	text = string(data)
	if strings.Contains(text, `"-`+extra+`"`) || !strings.Contains(text, `"`+extra+`"`) {
		t.Fatalf("settings after enable = %s", text)
	}
	snap, err = New(nil).Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	enabled := false
	for _, item := range snap.Skills {
		if item.Name == "extra" && item.Active {
			enabled = true
		}
	}
	if !enabled {
		t.Fatalf("enabled skill missing: %+v", snap.Skills)
	}
}

func TestInspectReadsDefaultsSkillsAndRedactsKeys(t *testing.T) {
	agent := setupAgent(t)
	writeFile(t, filepath.Join(agent, "settings.json"), `{
  "defaultProvider": "magpie",
  "defaultModel": "group/deepseek-flash",
  "defaultThinkingLevel": "max",
  "skills": ["./extra-skills"],
  "packages": ["npm:pi-web-access", {"source": "npm:pi-lens", "skills": []}]
}`)
	writeFile(t, filepath.Join(agent, "models.json"), `{
  "$schema": "https://pi.dev/schemas/models.schema.json",
  "providers": {
    "magpie": {
      "api": "openai-completions",
      "baseUrl": "http://127.0.0.1:3425/v1",
      "apiKey": "$MAGPIE_KEY",
      "models": [{"id": "group/deepseek-flash", "contextWindow": 1000000}]
    }
  }
}`)
	writeFile(t, filepath.Join(agent, "skills", "review", "SKILL.md"), `---
name: review-code
description: Review changes for bugs.
---

# Review
`)
	writeFile(t, filepath.Join(agent, "extra-skills", "docs", "SKILL.md"), `---
name: docs
description: >
  Write user documentation
  in plain language.
---
`)
	writeFile(t, filepath.Join(agent, "extensions", "local.ts"), "export default function () {}\n")

	snap, err := New(nil).Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	if snap.Defaults.Provider != "magpie" || snap.Defaults.Model != "group/deepseek-flash" {
		t.Fatalf("defaults: %+v", snap.Defaults)
	}
	if len(snap.Providers) != 1 || !snap.Providers[0].APIKeySet || !snap.Providers[0].APIKeyEnv {
		t.Fatalf("provider: %+v", snap.Providers)
	}
	if snap.Providers[0].APIKeySet != true {
		t.Fatal("stored key must be reported by presence only")
	}
	var names []string
	for _, skill := range snap.Skills {
		names = append(names, skill.Name)
		if skill.Name == "docs" && skill.Description != "Write user documentation in plain language." {
			t.Fatalf("folded description: %q", skill.Description)
		}
	}
	if strings.Join(names, ",") != "docs,review-code" {
		t.Fatalf("skills: %v", names)
	}
	if len(snap.Extensions) != 1 || snap.Extensions[0].Name != "local" {
		t.Fatalf("extensions: %+v", snap.Extensions)
	}
	if len(snap.Packages) != 2 || snap.Packages[0].Source != "npm:pi-web-access" {
		t.Fatalf("packages: %+v", snap.Packages)
	}
	if snap.Fingerprint == "" {
		t.Fatal("fingerprint must be set")
	}
	if strings.Contains(snap.Fingerprint, "MAGPIE_KEY") {
		t.Fatal("fingerprint must not contain a key")
	}
}

func TestSaveProviderPreservesUnknownFieldsAndKeys(t *testing.T) {
	agent := setupAgent(t)
	path := filepath.Join(agent, "models.json")
	writeFile(t, path, `{
  "providers": {
    "lab": {
      "api": "openai-completions",
      "baseUrl": "https://lab.example/v1",
      "apiKey": "secret-value",
      "compat": {"supportsStore": false},
      "models": [{
        "id": "fast",
        "name": "Fast",
        "compat": {"supportsReasoningEffort": false},
        "cost": {"input": 1, "output": 2, "cacheRead": 0, "cacheWrite": 0}
      }]
    }
  }
}`)
	svc := New(nil)
	if err := svc.SaveProvider(ProviderInput{
		ID:      "lab",
		Name:    "Lab",
		API:     "openai-completions",
		BaseURL: "https://lab.example/v1",
		Models: []ProviderModel{
			{ID: "fast", Name: "Fast Ed", ContextWindow: 64000},
			{ID: "slow", Name: "Slow"},
		},
	}); err != nil {
		t.Fatal(err)
	}
	root, _, err := readObjectStrict(path)
	if err != nil {
		t.Fatal(err)
	}
	provider := root["providers"].(map[string]any)["lab"].(map[string]any)
	if provider["apiKey"] != "secret-value" {
		t.Fatal("an empty API key must keep the stored key")
	}
	if provider["compat"] == nil {
		t.Fatal("provider compat must be kept")
	}
	models := provider["models"].([]any)
	if len(models) != 2 {
		t.Fatalf("models: %v", models)
	}
	fast := models[0].(map[string]any)
	if fast["name"] != "Fast Ed" || fast["compat"] == nil || fast["cost"] == nil {
		t.Fatalf("existing model fields must be kept: %v", fast)
	}
	slow := models[1].(map[string]any)
	if slow["id"] != "slow" {
		t.Fatalf("new model: %v", slow)
	}

	if err := svc.SaveProvider(ProviderInput{ID: "lab", ClearKey: true}); err != nil {
		t.Fatal(err)
	}
	root, _, _ = readObjectStrict(path)
	provider = root["providers"].(map[string]any)["lab"].(map[string]any)
	if _, ok := provider["apiKey"]; ok {
		t.Fatal("ClearKey must remove the stored key")
	}
}

func TestDefaultsAndResourcesRoundTrip(t *testing.T) {
	agent := setupAgent(t)
	svc := New(nil)
	if err := svc.SetDefaults("lab", "fast", "high"); err != nil {
		t.Fatal(err)
	}
	if err := svc.AddPath("skills", "./team-skills"); err != nil {
		t.Fatal(err)
	}
	if err := svc.AddPath("skills", "./team-skills"); err != nil {
		t.Fatal(err)
	}
	if err := svc.AddPath("extensions", "/tmp/tools.ts"); err != nil {
		t.Fatal(err)
	}
	if err := svc.AddPackage("npm:pi-lens"); err != nil {
		t.Fatal(err)
	}
	root, _, _ := readObjectStrict(filepath.Join(agent, "settings.json"))
	if root["defaultProvider"] != "lab" || root["defaultModel"] != "fast" || root["defaultThinkingLevel"] != "high" {
		t.Fatalf("defaults: %v", root)
	}
	if got := stringList(root["skills"]); len(got) != 1 || got[0] != "./team-skills" {
		t.Fatalf("skills: %v", got)
	}
	if got := stringList(root["packages"]); len(got) != 1 || got[0] != "npm:pi-lens" {
		t.Fatalf("packages: %v", got)
	}
	if err := svc.RemovePath("skills", "./team-skills"); err != nil {
		t.Fatal(err)
	}
	if err := svc.RemovePackage("npm:pi-lens"); err != nil {
		t.Fatal(err)
	}
	root, _, _ = readObjectStrict(filepath.Join(agent, "settings.json"))
	if _, ok := root["skills"]; ok {
		t.Fatalf("empty list must be removed: %v", root)
	}
	if _, ok := root["packages"]; ok {
		t.Fatalf("empty list must be removed: %v", root)
	}
}

func TestWriteRefusesCorruptSettings(t *testing.T) {
	agent := setupAgent(t)
	path := filepath.Join(agent, "settings.json")
	writeFile(t, path, `{"defaultProvider": `)
	if err := New(nil).SetDefaults("lab", "fast", ""); err == nil {
		t.Fatal("a corrupt file must stop the write")
	}
	data, _ := os.ReadFile(path)
	if !strings.Contains(string(data), `{"defaultProvider":`) {
		t.Fatalf("file changed: %s", data)
	}
}

func TestParseModels(t *testing.T) {
	output := `provider               model                                     context  max-out  thinking  images
magpie                 group/deepseek-flash                      1.0M     393.2K   yes       yes
deepseek               deepseek-flash                            1M       384K     yes       yes
`
	models := parseModels(output)
	if len(models) != 2 {
		t.Fatalf("models: %v", models)
	}
	if models[0].Provider != "magpie" || models[0].ID != "group/deepseek-flash" || models[0].Context != "1.0M" {
		t.Fatalf("first: %+v", models[0])
	}
}

func TestInspectKeepsMissingConfiguredPaths(t *testing.T) {
	agent := setupAgent(t)
	writeFile(t, filepath.Join(agent, "settings.json"), `{"skills":["./missing-skill"],"extensions":["./missing.ts"]}`)
	svc := New(nil)
	snap, err := svc.Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	var skill, extension *Resource
	for i := range snap.Skills {
		if snap.Skills[i].Ref != "" {
			skill = &snap.Skills[i]
		}
	}
	for i := range snap.Extensions {
		if snap.Extensions[i].Ref != "" {
			extension = &snap.Extensions[i]
		}
	}
	if skill == nil || skill.Ref != "./missing-skill" || skill.Active {
		t.Fatalf("missing skill: %+v", skill)
	}
	if extension == nil || extension.Ref != "./missing.ts" || extension.Active {
		t.Fatalf("missing extension: %+v / all %+v", extension, snap.Extensions)
	}
	if err := svc.RemovePath("skills", skill.Ref); err != nil {
		t.Fatal(err)
	}
	root, _, _ := readObjectStrict(filepath.Join(agent, "settings.json"))
	if _, ok := root["skills"]; ok {
		t.Fatalf("skills key must be removed: %v", root)
	}
}

func TestSaveProviderRequiresModelForNewProvider(t *testing.T) {
	setupAgent(t)
	err := New(nil).SaveProvider(ProviderInput{ID: "lab", BaseURL: "https://lab.example/v1"})
	if err == nil {
		t.Fatal("a new provider without models must be rejected")
	}
}

func TestSaveProviderPreservesSymlink(t *testing.T) {
	agent := setupAgent(t)
	target := filepath.Join(t.TempDir(), "models.json")
	writeFile(t, target, `{"providers":{}}`)
	link := filepath.Join(agent, "models.json")
	if err := os.Symlink(target, link); err != nil {
		t.Skipf("symlink not available: %v", err)
	}
	err := New(nil).SaveProvider(ProviderInput{
		ID: "lab", BaseURL: "https://lab.example/v1",
		Models: []ProviderModel{{ID: "fast"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Lstat(link)
	if err != nil || info.Mode()&os.ModeSymlink == 0 {
		t.Fatalf("the settings link must stay a symlink: %v %v", info, err)
	}
	data, err := os.ReadFile(target)
	if err != nil || !strings.Contains(string(data), `"lab"`) {
		t.Fatalf("the link target must hold the provider: %s %v", data, err)
	}
}

func TestInspectIgnoresNonExtensionFiles(t *testing.T) {
	agent := setupAgent(t)
	writeFile(t, filepath.Join(agent, "extensions", "README.md"), "docs")
	writeFile(t, filepath.Join(agent, "extensions", "tool.ts"), "export default () => {}\n")
	snap, err := New(nil).Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Extensions) != 1 || snap.Extensions[0].Name != "tool" {
		t.Fatalf("extensions: %+v", snap.Extensions)
	}
}

func TestWriteRefusesOversizedConfig(t *testing.T) {
	agent := setupAgent(t)
	path := filepath.Join(agent, "settings.json")
	writeFile(t, path, "{}")
	if err := os.Truncate(path, 4<<20+1); err != nil {
		t.Fatal(err)
	}
	if err := New(nil).SetDefaults("lab", "fast", ""); err == nil {
		t.Fatal("an oversized config must not be rewritten")
	}
}

func TestInspectDoesNotWalkUntrustedProjectPaths(t *testing.T) {
	setupAgent(t)
	ws := t.TempDir()
	writeFile(t, filepath.Join(ws, ".pi", "settings.json"), `{"skills":["skills/private"]}`)
	writeFile(t, filepath.Join(ws, ".pi", "skills", "private", "SKILL.md"), "---\nname: private\ndescription: secret description\n---\n")
	snap, err := New(nil).Inspect(ws)
	if err != nil {
		t.Fatal(err)
	}
	var found *Resource
	for i := range snap.Skills {
		if snap.Skills[i].Project {
			found = &snap.Skills[i]
		}
	}
	if found == nil || !found.Project || found.Active || found.Description != "" || found.Ref != "skills/private" {
		t.Fatalf("untrusted project entry must not be read: %+v", found)
	}
	if filepath.IsAbs(found.Path) == false {
		t.Fatalf("the display path must be resolved: %q", found.Path)
	}
}

func TestFingerprintIgnoresProjectConfiguration(t *testing.T) {
	agent := setupAgent(t)
	writeFile(t, filepath.Join(agent, "settings.json"), `{"defaultProvider":"lab"}`)
	ws1 := t.TempDir()
	ws2 := t.TempDir()
	writeFile(t, filepath.Join(ws1, ".pi", "settings.json"), `{"skills":["a"]}`)
	writeFile(t, filepath.Join(ws2, ".pi", "settings.json"), `{"skills":["b"]}`)
	svc := New(nil)
	one, err := svc.Inspect(ws1)
	if err != nil {
		t.Fatal(err)
	}
	two, err := svc.Inspect(ws2)
	if err != nil {
		t.Fatal(err)
	}
	if one.Fingerprint != two.Fingerprint {
		t.Fatalf("project config must not change the user fingerprint: %s != %s", one.Fingerprint, two.Fingerprint)
	}
}

func TestModelsFileStaysPrivate(t *testing.T) {
	agent := setupAgent(t)
	path := filepath.Join(agent, "models.json")
	writeFile(t, path, `{"providers":{}}`)
	if err := os.Chmod(path, 0o644); err != nil {
		t.Fatal(err)
	}
	err := New(nil).SaveProvider(ProviderInput{
		ID: "lab", BaseURL: "https://lab.example/v1",
		Models: []ProviderModel{{ID: "fast"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("models.json must be private: %v %v", info, err)
	}
}

func TestSaveProviderWaitsForAnotherWriter(t *testing.T) {
	agent := setupAgent(t)
	path := filepath.Join(agent, "models.json")
	writeFile(t, path, `{"providers":{}}`)
	lock := path + ".lock"
	if err := os.Mkdir(lock, 0o700); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		done <- New(nil).SaveProvider(ProviderInput{
			ID: "lab", BaseURL: "https://lab.example/v1",
			Models: []ProviderModel{{ID: "fast"}},
		})
	}()
	select {
	case err := <-done:
		t.Fatalf("the edit must wait while pi holds the lock, got %v", err)
	case <-time.After(150 * time.Millisecond):
	}
	if err := os.Remove(lock); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("the edit must run after the lock is released: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the edit never took the released lock")
	}
	if _, err := os.Stat(lock); !os.IsNotExist(err) {
		t.Fatalf("the lock must be released: %v", err)
	}
}

func TestSaveProviderRefusesUnexpectedModelsShape(t *testing.T) {
	agent := setupAgent(t)
	path := filepath.Join(agent, "models.json")
	original := `{"providers":{"lab":{"baseUrl":"https://lab.example/v1","models":{"fast":{"id":"fast"}}}}}`
	writeFile(t, path, original)
	err := New(nil).SaveProvider(ProviderInput{
		ID: "lab", BaseURL: "https://lab.example/v1",
		Models: []ProviderModel{{ID: "fast"}},
	})
	if err == nil {
		t.Fatal("an unexpected models shape must stop the write")
	}
	data, _ := os.ReadFile(path)
	if string(data) != original {
		t.Fatalf("file changed: %s", data)
	}
}

func TestSaveProviderCreateRejectsExisting(t *testing.T) {
	agent := setupAgent(t)
	writeFile(t, filepath.Join(agent, "models.json"), `{"providers":{"lab":{"baseUrl":"https://a","models":[{"id":"fast"}]}}}`)
	err := New(nil).SaveProvider(ProviderInput{
		ID: "lab", Create: true, BaseURL: "https://b",
		Models: []ProviderModel{{ID: "other"}},
	})
	if err == nil {
		t.Fatal("create must reject an existing provider")
	}
}

func TestReadModelsAcceptsJSONCAndWarns(t *testing.T) {
	agent := setupAgent(t)
	writeFile(t, filepath.Join(agent, "models.json"), `{
  "providers": {
    "lab": {
      "baseUrl": "https://lab.example/v1", // endpoint
      "models": [{"id": "fast"},],
    },
  },
}`)
	snap, err := New(nil).Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Providers) != 1 || len(snap.Providers[0].Models) != 1 {
		t.Fatalf("providers: %+v", snap.Providers)
	}
	if !strings.Contains(strings.Join(snap.Warnings, "\n"), "plain JSON") {
		t.Fatalf("JSONC warning missing: %v", snap.Warnings)
	}
	if err := New(nil).SaveProvider(ProviderInput{ID: "lab", BaseURL: "https://lab.example/v1"}); err != nil {
		t.Fatal(err)
	}
	root, _, err := readObjectStrict(filepath.Join(agent, "models.json"))
	if err != nil || root["providers"] == nil {
		t.Fatalf("saved file must be plain JSON: %v %v", root, err)
	}
}

func TestLegacySkillsObjectSurvivesPathEdits(t *testing.T) {
	agent := setupAgent(t)
	path := filepath.Join(agent, "settings.json")
	writeFile(t, path, `{"skills":{"enableSkillCommands":false,"customDirectories":["./a"]}}`)
	svc := New(nil)
	if err := svc.AddPath("skills", "./b"); err != nil {
		t.Fatal(err)
	}
	root, _, _ := readObjectStrict(path)
	object, ok := root["skills"].(map[string]any)
	if !ok || object["enableSkillCommands"] != false || len(stringList(object["customDirectories"])) != 2 {
		t.Fatalf("legacy object must be preserved: %v", root)
	}
	if err := svc.RemovePath("skills", "./a"); err != nil {
		t.Fatal(err)
	}
	root, _, _ = readObjectStrict(path)
	object, _ = root["skills"].(map[string]any)
	if object == nil || object["enableSkillCommands"] != false || len(stringList(object["customDirectories"])) != 1 {
		t.Fatalf("legacy object after remove: %v", root)
	}
	skillPath := filepath.Join(agent, "skills", "review", "SKILL.md")
	if _, err := SetResourceEnabled(agent, "", false, "skills", skillPath, false, false); err != nil {
		t.Fatal(err)
	}
	root, _, _ = readObjectStrict(path)
	object, _ = root["skills"].(map[string]any)
	if object == nil || object["enableSkillCommands"] != false ||
		len(stringList(object["customDirectories"])) != 2 || !strings.Contains(strings.Join(stringList(object["customDirectories"]), "\n"), "-"+skillPath) {
		t.Fatalf("legacy object after disable: %v", root)
	}
}

func TestExtensionDiscoveryMirrorsPi(t *testing.T) {
	agent := setupAgent(t)
	ext := filepath.Join(agent, "extensions")
	writeFile(t, filepath.Join(ext, "tool.ts"), "export default () => {}\n")
	writeFile(t, filepath.Join(ext, "ignored.mjs"), "export default () => {}\n")
	writeFile(t, filepath.Join(ext, "README.md"), "docs")
	writeFile(t, filepath.Join(ext, "lib", "helper.ts"), "export const x = 1;\n")
	writeFile(t, filepath.Join(ext, "pkg", "package.json"), `{"pi":{"extensions":["./src/index.ts"]}}`)
	writeFile(t, filepath.Join(ext, "pkg", "src", "index.ts"), "export default () => {}\n")
	snap, err := New(nil).Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, item := range snap.Extensions {
		names = append(names, item.Name)
	}
	if strings.Join(names, ",") != "pkg,tool" {
		t.Fatalf("extensions: %v", names)
	}
}

func TestConfiguredMarkdownSkillAndBuiltinExtension(t *testing.T) {
	agent := setupAgent(t)
	writeFile(t, filepath.Join(agent, "settings.json"), `{"skills":["./notes.md"],"extensions":["builtin:mcp","./tools.mjs"]}`)
	writeFile(t, filepath.Join(agent, "notes.md"), "---\nname: notes\ndescription: >-\n  A standalone\n  skill.\n---\n")
	writeFile(t, filepath.Join(agent, "tools.mjs"), "export default () => {}\n")
	snap, err := New(nil).Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Skills) != 1 || snap.Skills[0].Name != "notes" || snap.Skills[0].Description != "A standalone skill." || !snap.Skills[0].Active {
		t.Fatalf("markdown skill: %+v", snap.Skills)
	}
	if len(snap.Extensions) != 1 || snap.Extensions[0].Name != "tools" || snap.Extensions[0].Active {
		t.Fatalf("configured extension: %+v", snap.Extensions)
	}
}

func TestInspectHonorsSignedResourceEntries(t *testing.T) {
	agent := setupAgent(t)
	hiddenSkill := filepath.Join(agent, "skills", "ignored", "hidden")
	forcedSkill := filepath.Join(agent, "skills", "ignored", "forced")
	extraSkill := filepath.Join(agent, "extra")
	writeFile(t, filepath.Join(agent, "skills", "keep", "SKILL.md"), "---\nname: keep\ndescription: Keep.\n---\n")
	writeFile(t, filepath.Join(hiddenSkill, "SKILL.md"), "---\nname: hidden\ndescription: Hidden.\n---\n")
	writeFile(t, filepath.Join(forcedSkill, "SKILL.md"), "---\nname: forced\ndescription: Forced.\n---\n")
	writeFile(t, filepath.Join(extraSkill, "SKILL.md"), "---\nname: extra\ndescription: Extra.\n---\n")
	ignoredExt := filepath.Join(agent, "extensions", "ignored")
	hiddenExt := filepath.Join(agent, "extensions", "hidden.ts")
	extraExt := filepath.Join(agent, "extra.ts")
	writeFile(t, filepath.Join(agent, "extensions", "keep.ts"), "export default () => {}\n")
	writeFile(t, filepath.Join(ignoredExt, "index.ts"), "export default () => {}\n")
	writeFile(t, hiddenExt, "export default () => {}\n")
	writeFile(t, extraExt, "export default () => {}\n")
	writeFile(t, filepath.Join(agent, "settings.json"), fmt.Sprintf(
		`{"skills":["!**/ignored/**","./extra","-%s","+%s"],"extensions":["!**/ignored","./extra.ts","-%s","-%s"]}`,
		extraSkill, forcedSkill, hiddenExt, extraExt,
	))

	snap, err := New(nil).Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	skills := map[string]Resource{}
	for _, item := range snap.Skills {
		skills[item.Name] = item
	}
	if len(skills) != 4 {
		t.Fatalf("skills = %+v", snap.Skills)
	}
	if !skills["keep"].Active || skills["hidden"].Active || !skills["forced"].Active || skills["extra"].Active {
		t.Fatalf("skill activity = %+v", skills)
	}
	if skills["extra"].Ref != "./extra" {
		t.Fatalf("configured skill ref = %+v", skills["extra"])
	}
	extensions := map[string]Resource{}
	for _, item := range snap.Extensions {
		extensions[item.Name] = item
	}
	if len(extensions) != 4 {
		t.Fatalf("extensions = %+v", snap.Extensions)
	}
	if !extensions["keep"].Active || extensions["ignored"].Active || extensions["hidden"].Active || extensions["extra"].Active {
		t.Fatalf("extension activity = %+v", extensions)
	}
	if extensions["extra"].Ref != "./extra.ts" {
		t.Fatalf("configured extension ref = %+v", extensions["extra"])
	}
}

func TestInspectSkipsSignedProjectEntriesBeforeTrust(t *testing.T) {
	setupAgent(t)
	ws := t.TempDir()
	writeFile(t, filepath.Join(ws, ".pi", "settings.json"),
		`{"skills":["skills/private","-skills/private","+skills/other","!**/ignored/**"],"extensions":["tools.ts","-tools.ts"]}`)
	snap, err := New(nil).Inspect(ws)
	if err != nil {
		t.Fatal(err)
	}
	var projectSkills, projectExtensions []Resource
	for _, item := range snap.Skills {
		if item.Project {
			projectSkills = append(projectSkills, item)
		}
	}
	for _, item := range snap.Extensions {
		if item.Project {
			projectExtensions = append(projectExtensions, item)
		}
	}
	if len(projectSkills) != 1 || projectSkills[0].Ref != "skills/private" || projectSkills[0].Active {
		t.Fatalf("untrusted project skills = %+v", projectSkills)
	}
	if len(projectExtensions) != 1 || projectExtensions[0].Ref != "tools.ts" || projectExtensions[0].Active {
		t.Fatalf("untrusted project extensions = %+v", projectExtensions)
	}
}

func TestTrustedProjectResourcePatternsApply(t *testing.T) {
	agent := setupAgent(t)
	ws := t.TempDir()
	teamSkill := filepath.Join(ws, ".pi", "skills", "team")
	writeFile(t, filepath.Join(teamSkill, "SKILL.md"), "---\nname: team\ndescription: Team.\n---\n")
	project := map[string]any{"skills": []any{"-" + teamSkill}}
	skills := discoverSkills(map[string]any{}, project, agent, ws, true)
	var found *Resource
	for i := range skills {
		if skills[i].Name == "team" {
			found = &skills[i]
		}
	}
	if found == nil || found.Active || !found.Project {
		t.Fatalf("trusted project skill = %+v / all %+v", found, skills)
	}
}

func TestStaleSettingsLockIsReplaced(t *testing.T) {
	agent := setupAgent(t)
	writeFile(t, filepath.Join(agent, "settings.json"), "{}")
	lock := filepath.Join(agent, "settings.json.lock")
	if err := os.Mkdir(lock, 0o700); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-time.Minute)
	if err := os.Chtimes(lock, old, old); err != nil {
		t.Fatal(err)
	}
	if err := New(nil).AddPath("skills", "./x"); err != nil {
		t.Fatalf("a stale lock must be replaced: %v", err)
	}
	if _, err := os.Stat(lock); !os.IsNotExist(err) {
		t.Fatalf("the lock must be released: %v", err)
	}
}

func TestFingerprintTracksUserMCP(t *testing.T) {
	agent := setupAgent(t)
	path := filepath.Join(agent, "mcp.json")
	writeFile(t, path, `{"mcpServers":{"docs":{"url":"https://a.example/mcp"}}}`)
	svc := New(nil)
	one, err := svc.Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, path, `{"mcpServers":{"docs":{"url":"https://b.example/mcp"}}}`)
	two, err := svc.Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	if one.Fingerprint == two.Fingerprint {
		t.Fatal("a user MCP change must change the fingerprint")
	}
	writeFile(t, path, `{"mcpServers":{"docs":{"url":"https://b.example/mcp","headers":{"Authorization":"Bearer one"}}}}`)
	three, err := svc.Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	if two.Fingerprint == three.Fingerprint {
		t.Fatal("an added MCP header must change the fingerprint")
	}
	writeFile(t, path, `{"mcpServers":{"docs":{"url":"https://b.example/mcp","headers":{"Authorization":"Bearer two"}}}}`)
	four, err := svc.Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	if three.Fingerprint == four.Fingerprint {
		t.Fatal("a changed MCP header must change the fingerprint")
	}
}

func TestFingerprintTracksActiveResourcesAndPackages(t *testing.T) {
	base := Snapshot{
		Skills:   []Resource{{Path: "/skills/a", Active: true}},
		Packages: []Package{{Source: "npm:a", Active: true}},
	}
	changed := base
	changed.Skills = []Resource{{Path: "/skills/a", Active: false}}
	if fingerprint(base) == fingerprint(changed) {
		t.Fatal("a disabled skill must change the fingerprint")
	}
	changed = base
	changed.Packages = []Package{{Source: "npm:a", Active: false}}
	if fingerprint(base) == fingerprint(changed) {
		t.Fatal("a disabled package must change the fingerprint")
	}
}

func TestAddPathCreatesMissingAgentDir(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "new-agent")
	t.Setenv("PI_CODING_AGENT_DIR", dir)
	t.Setenv("HOME", t.TempDir())
	if err := New(nil).AddPath("skills", "./x"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "settings.json")); err != nil {
		t.Fatal(err)
	}
}

func TestParseModelsRequiresHeader(t *testing.T) {
	if models := parseModels("No models available. Use /login to add a provider.\n"); len(models) != 0 {
		t.Fatalf("models: %+v", models)
	}
}

func TestSettingsWithBOM(t *testing.T) {
	agent := setupAgent(t)
	writeFile(t, filepath.Join(agent, "settings.json"), "\ufeff"+`{"defaultProvider":"lab","defaultModel":"fast"}`)
	snap, err := New(nil).Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	if snap.Defaults.Provider != "lab" || snap.Defaults.Model != "fast" {
		t.Fatalf("defaults: %+v", snap.Defaults)
	}
}

func TestSetDefaultsRejectsHalfState(t *testing.T) {
	setupAgent(t)
	if err := New(nil).SetDefaults("lab", "", ""); err == nil {
		t.Fatal("a provider without a model must be rejected")
	}
	if err := New(nil).SetDefaults("", "fast", ""); err == nil {
		t.Fatal("a model without a provider must be rejected")
	}
}

func TestSaveProviderRejectsClearAndNewKey(t *testing.T) {
	setupAgent(t)
	err := New(nil).SaveProvider(ProviderInput{
		ID: "lab", BaseURL: "https://lab.example/v1", ClearKey: true, APIKey: "new",
		Models: []ProviderModel{{ID: "fast"}},
	})
	if err == nil {
		t.Fatal("clear and a new key must conflict")
	}
}

func TestProjectDefaultsAreReportedSeparately(t *testing.T) {
	agent := setupAgent(t)
	writeFile(t, filepath.Join(agent, "settings.json"), `{"defaultProvider":"user","defaultModel":"user-model"}`)
	ws := t.TempDir()
	writeFile(t, filepath.Join(ws, ".pi", "settings.json"), `{"defaultProvider":"project","defaultModel":"project-model"}`)
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	canonical, err := filepath.EvalSymlinks(ws)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Update(func(c *settings.Settings) error {
		c.Trust[canonical] = settings.TrustTrusted
		c.TrustResources[canonical] = trust.Fingerprint(trust.Inspect(canonical, agent, nil, nil).Resources)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	snap, err := New(store).Inspect(ws)
	if err != nil {
		t.Fatal(err)
	}
	if !snap.Trusted || snap.Defaults.Provider != "user" || snap.Defaults.Model != "user-model" {
		t.Fatalf("user defaults: %+v", snap.Defaults)
	}
	if snap.ProjectDefaults == nil || snap.ProjectDefaults.Provider != "project" || snap.ProjectDefaults.Model != "project-model" {
		t.Fatalf("project defaults: %+v", snap.ProjectDefaults)
	}
}

func TestInspectFindsMarkdownAndSymlinkedSkills(t *testing.T) {
	agent := setupAgent(t)
	writeFile(t, filepath.Join(agent, "skills", "notes.md"), "---\nname: notes\ndescription: standalone\n---\n")
	target := t.TempDir()
	writeFile(t, filepath.Join(target, "SKILL.md"), "---\nname: team\ndescription: shared\n---\n")
	if err := os.Symlink(target, filepath.Join(agent, "skills", "team")); err != nil {
		t.Skipf("symlink not available: %v", err)
	}
	snap, err := New(nil).Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, skill := range snap.Skills {
		names = append(names, skill.Name)
	}
	if strings.Join(names, ",") != "notes,team" {
		t.Fatalf("skills: %v", names)
	}
}

func TestSkillsWithoutDescriptionAreNotListed(t *testing.T) {
	agent := setupAgent(t)
	writeFile(t, filepath.Join(agent, "skills", "README.md"), "# Notes\n")
	writeFile(t, filepath.Join(agent, "skills", "good", "SKILL.md"), "---\nname: good\ndescription: Works.\n---\n")
	writeFile(t, filepath.Join(agent, "settings.json"), `{"skills":["./skills/bad"]}`)
	writeFile(t, filepath.Join(agent, "skills", "bad", "SKILL.md"), "---\nname: bad\n---\n")
	snap, err := New(nil).Inspect("")
	if err != nil {
		t.Fatal(err)
	}
	var found []Resource
	for _, skill := range snap.Skills {
		if skill.Ref != "" {
			found = append(found, skill)
		}
	}
	if len(found) != 1 || found[0].Name != "bad" || found[0].Active {
		t.Fatalf("configured invalid skill: %+v", found)
	}
	for _, skill := range snap.Skills {
		if skill.Name == "README" || skill.Name == "bad" && skill.Active {
			t.Fatalf("invalid skill listed: %+v", snap.Skills)
		}
	}
}

func TestSaveProviderKeepsDanglingSymlink(t *testing.T) {
	agent := setupAgent(t)
	target := filepath.Join(t.TempDir(), "models.json")
	link := filepath.Join(agent, "models.json")
	if err := os.Symlink(target, link); err != nil {
		t.Skipf("symlink not available: %v", err)
	}
	err := New(nil).SaveProvider(ProviderInput{
		ID: "lab", BaseURL: "https://lab.example/v1",
		Models: []ProviderModel{{ID: "fast"}},
	})
	if err != nil {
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

func TestInspectRejectsProjectSettingsSymlink(t *testing.T) {
	agent := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agent)
	ws := t.TempDir()
	if err := os.MkdirAll(filepath.Join(ws, ".pi"), 0o755); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(t.TempDir(), "settings.json")
	if err := os.WriteFile(outside, []byte(`{"defaultProvider":"secret","defaultModel":"hidden"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(ws, ".pi", "settings.json")); err != nil {
		t.Skipf("symlink not available: %v", err)
	}
	snap, err := New(nil).Inspect(ws)
	if err != nil {
		t.Fatal(err)
	}
	if snap.ProjectDefaults != nil {
		t.Fatalf("project settings were read through a symlink: %+v", snap.ProjectDefaults)
	}
	found := false
	for _, warning := range snap.Warnings {
		if strings.Contains(warning, "symbolic link") {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("missing symlink warning: %v", snap.Warnings)
	}
}
