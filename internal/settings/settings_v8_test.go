package settings

import (
	"os"
	"path/filepath"
	"testing"
)

func TestStreamRuleValidationAndCleaning(t *testing.T) {
	valid := []StreamRule{
		{Name: "", Pattern: "danger", Scope: "", Action: "", Message: " stop "},
		{Name: "tools", Pattern: "^rm ", Scope: "tool:bash", Action: "remind", Message: "careful"},
	}
	if err := ValidateStreamRules(valid); err != nil {
		t.Fatal(err)
	}
	cleaned := CleanStreamRules(valid)
	if cleaned[0].Name != "rule 1" || cleaned[0].Scope != "text" || cleaned[0].Action != "block" || cleaned[0].Message != "stop" {
		t.Fatalf("cleaned = %+v", cleaned[0])
	}
	invalid := []StreamRule{
		{Pattern: "(", Message: "bad regex"},
		{Pattern: "x", Message: ""},
		{Pattern: "x", Scope: "window", Message: "bad scope"},
		{Pattern: "x", Scope: "tool:", Message: "no tool"},
		{Pattern: "x", Action: "explode", Message: "bad action"},
		{Pattern: "(?m)^x", Message: "JavaScript incompatible"},
		{Pattern: `\Afoo`, Message: "JavaScript incompatible anchor"},
	}
	for _, rule := range invalid {
		if err := ValidateStreamRules([]StreamRule{rule}); err == nil {
			t.Fatalf("expected error for %+v", rule)
		}
	}
	if err := ValidateStreamRules([]StreamRule{{Pattern: "(?i)danger", Message: "ok"}}); err != nil {
		t.Fatalf("leading (?i) must be accepted: %v", err)
	}
}

func TestKeybindingAndProfileValidation(t *testing.T) {
	if err := ValidateKeybindings(map[string]string{"newChat": "Mod+N", "compact": ""}); err != nil {
		t.Fatal(err)
	}
	if err := ValidateKeybindings(map[string]string{"bad action": "Mod+K"}); err == nil {
		t.Fatal("expected action validation error")
	}
	if err := ValidateKeybindings(map[string]string{"newChat": "Mod+\nN"}); err == nil {
		t.Fatal("expected newline rejection")
	}
	for _, combo := range []string{"K", "Shift+K", "Mod", "Mod+K+J"} {
		if err := ValidateKeybindings(map[string]string{"newChat": combo}); err == nil {
			t.Fatalf("expected invalid keybinding error for %q", combo)
		}
	}
	for _, name := range []string{"", "default", "work", "work_2", "a-b"} {
		if !ValidProfileName(name) {
			t.Errorf("ValidProfileName(%q) = false", name)
		}
	}
	for _, name := range []string{"../evil", "Upper", "-start", "has space", "a/b"} {
		if ValidProfileName(name) {
			t.Errorf("ValidProfileName(%q) = true", name)
		}
	}
}

func TestWorkflowSourceValidationAndSurfaceDefaults(t *testing.T) {
	dir := t.TempDir()
	data := `{"version":10,"memory":{"enabled":true,"source":"unknown"},"prewalk":{"enabled":true,"source":"unknown"},"advisor":{"enabled":true,"source":"unknown"},"computerDisabled":true,"browserDisabled":true}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.Memory.Source != "" || cfg.Prewalk.Source != "" || cfg.Advisor.Source != "" {
		t.Fatalf("invalid sources kept: %+v", cfg)
	}
	if !cfg.ComputerDisabled || !cfg.BrowserDisabled {
		t.Fatalf("control switches did not persist: %+v", cfg)
	}
	for _, source := range []string{MemorySourcePis, MemorySourcePiHermes, MemorySourcePiMemory} {
		if !ValidMemorySource(source) {
			t.Errorf("ValidMemorySource(%q) = false", source)
		}
	}
	for _, source := range []string{PrewalkSourcePis, PrewalkSourcePiPrewalk} {
		if !ValidPrewalkSource(source) {
			t.Errorf("ValidPrewalkSource(%q) = false", source)
		}
	}
	for _, source := range []string{AdvisorSourcePis, AdvisorSourcePiFlow, AdvisorSourceRpiv} {
		if !ValidAdvisorSource(source) {
			t.Errorf("ValidAdvisorSource(%q) = false", source)
		}
	}
}

func TestVersion7MigratesToWorkflowDefaults(t *testing.T) {
	dir := t.TempDir()
	data := `{"version":7,"theme":"dark","keybindings":{"newChat":"Mod+K"}}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.Version != Version {
		t.Fatalf("version = %d, want %d", cfg.Version, Version)
	}
	if cfg.Prewalk.Enabled || cfg.Advisor.Enabled || cfg.Voice.Enabled || cfg.Compaction.ThresholdTokens != 0 {
		t.Fatalf("workflow defaults = %+v", cfg)
	}
	if len(cfg.StreamRules) != 0 || len(cfg.Keybindings) != 0 || cfg.VimMode || cfg.Profile != "" {
		t.Fatalf("v8 fields did not reset: %+v", cfg)
	}
	if cfg.Theme != ThemeDark {
		t.Fatalf("theme = %q, want dark", cfg.Theme)
	}
}
