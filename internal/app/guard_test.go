package app

import (
	"testing"

	"pis/internal/guard"
	"pis/internal/sandbox"
	"pis/internal/settings"
)

func TestEffectiveGuardPolicy(t *testing.T) {
	base := settings.Defaults()
	if got := EffectiveGuardPolicy(base, nil); got != "smart" {
		t.Fatalf("smart default: %q", got)
	}
	disabled := base
	disabled.Permissions.Disabled = true
	if got := EffectiveGuardPolicy(disabled, nil); got != "off" {
		t.Fatalf("disabled: %q", got)
	}
	allow := base
	allow.Permissions.Policy = settings.PolicyAllow
	if got := EffectiveGuardPolicy(allow, nil); got != "off" {
		t.Fatalf("allow: %q", got)
	}
	if got := EffectiveGuardPolicy(base, []guard.GuardPackage{{Name: "cc-safety-net", Kind: guard.KindApproval}}); got != "off" {
		t.Fatalf("detected guard should disable ours: %q", got)
	}
	forced := base
	// A sandbox contains commands but decides no approvals, so it does not
	// replace PiS's prompts.
	sandbox := []guard.GuardPackage{{Name: "pi-sandbox", Kind: guard.KindSandbox}}
	if got := EffectiveGuardPolicy(base, sandbox); got != "smart" {
		t.Fatalf("sandbox should keep ours on: %q", got)
	}
	forced.Permissions.Force = true
	if got := EffectiveGuardPolicy(forced, []guard.GuardPackage{{Name: "cc-safety-net", Kind: guard.KindApproval}}); got != "smart" {
		t.Fatalf("forced: %q", got)
	}
}

// The sandbox setting must never turn on where no sandbox can confine pi,
// or the user would believe a boundary exists when it does not.
func TestSetPreferencesRejectsUnsupportedSandbox(t *testing.T) {
	if sandbox.Supported() {
		t.Skip("this platform has a sandbox")
	}
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	on := true
	if err := svc.SetPreferences(Preferences{Sandbox: &on}); err == nil {
		t.Fatal("want an error without a sandbox")
	}
}

func TestSetPreferencesAcceptsDeclaredPackageModes(t *testing.T) {
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	plan := "declared:npm:team-plan"
	goal := "declared:npm:team-goal"
	if err := svc.SetPreferences(Preferences{PlanMode: &plan, GoalMode: &goal}); err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.PlanMode != plan || cfg.GoalMode != goal {
		t.Fatalf("stored modes = %q, %q", cfg.PlanMode, cfg.GoalMode)
	}
	bad := "declared:"
	if err := svc.SetPreferences(Preferences{PlanMode: &bad}); err == nil {
		t.Fatal("empty declared source was accepted")
	}
}

func TestCheckpointModePreferencesAndStatus(t *testing.T) {
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	mode := guard.CheckpointModeRewind
	if err := svc.SetPreferences(Preferences{CheckpointMode: &mode}); err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.CheckpointMode != mode {
		t.Fatalf("stored checkpoint mode = %q", cfg.CheckpointMode)
	}
	bad := "unknown-checkpoint"
	if err := svc.SetPreferences(Preferences{CheckpointMode: &bad}); err == nil {
		t.Fatal("unknown checkpoint mode was accepted")
	}
	// A selected package that is no longer installed falls back to the
	// built-in implementation instead of disabling checkpoints.
	if got := checkpointStatusFor(cfg, nil).Mode; got != guard.CheckpointModePis {
		t.Fatalf("missing package fallback = %q", got)
	}
	installed := []guard.CheckpointPackage{{Mode: guard.CheckpointModeRewind, Source: "npm:pi-rewind"}}
	if got := checkpointStatusFor(cfg, installed).Mode; got != guard.CheckpointModeRewind {
		t.Fatalf("installed package mode = %q", got)
	}
	off := guard.CheckpointModeOff
	if err := svc.SetPreferences(Preferences{CheckpointMode: &off}); err != nil {
		t.Fatal(err)
	}
	if got := checkpointStatusFor(store.Snapshot(), installed).Mode; got != guard.CheckpointModeOff {
		t.Fatalf("off mode = %q", got)
	}
}

func TestSetPreferencesValidatesFontFamiliesAndSize(t *testing.T) {
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	codeFamily := "jetbrains-mono"
	textFamily := "serif"
	textSize := 16.5
	if err := svc.SetPreferences(Preferences{
		CodeFontFamily: &codeFamily,
		TextFontFamily: &textFamily,
		TextFontSize:   &textSize,
	}); err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.CodeFontFamily != codeFamily || cfg.TextFontFamily != textFamily || cfg.TextFontSize != textSize {
		t.Fatalf("stored font settings = %q, %q, %v", cfg.CodeFontFamily, cfg.TextFontFamily, cfg.TextFontSize)
	}
	badCode := "comic"
	if err := svc.SetPreferences(Preferences{CodeFontFamily: &badCode}); err == nil {
		t.Fatal("unknown code font family was accepted")
	}
	badText := "papyrus"
	if err := svc.SetPreferences(Preferences{TextFontFamily: &badText}); err == nil {
		t.Fatal("unknown text font family was accepted")
	}
	for _, badSize := range []float64{11, 18.5, 30} {
		if err := svc.SetPreferences(Preferences{TextFontSize: &badSize}); err == nil {
			t.Fatalf("out-of-range text font size %v was accepted", badSize)
		}
	}
}

// An unknown interval must not reach the updater, which would never check.
func TestSetPreferencesRejectsUnknownCheckInterval(t *testing.T) {
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	bad := 7
	if err := svc.SetPreferences(Preferences{CheckInterval: &bad}); err == nil {
		t.Fatal("want an error for an unknown interval")
	}
	good := settings.DefaultCheckInterval
	if err := svc.SetPreferences(Preferences{CheckInterval: &good}); err != nil {
		t.Fatal(err)
	}
}

func TestSetPreferencesPlanOffAndPackageSources(t *testing.T) {
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)
	off := guard.PlanModeOff
	memory := settings.MemorySourcePiHermes
	prewalk := settings.PrewalkSettings{Enabled: true, Source: settings.PrewalkSourcePiPrewalk}
	advisor := settings.AdvisorSettings{Enabled: true, Source: settings.AdvisorSourceRpiv}
	computerOff := true
	browserOff := true
	if err := svc.SetPreferences(Preferences{
		PlanMode:         &off,
		MemorySource:     &memory,
		Prewalk:          &prewalk,
		Advisor:          &advisor,
		ComputerDisabled: &computerOff,
		BrowserDisabled:  &browserOff,
	}); err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.PlanMode != guard.PlanModeOff || cfg.Memory.Source != settings.MemorySourcePiHermes ||
		cfg.Prewalk.Source != settings.PrewalkSourcePiPrewalk ||
		cfg.Advisor.Source != settings.AdvisorSourceRpiv ||
		!cfg.ComputerDisabled || !cfg.BrowserDisabled {
		t.Fatalf("stored settings = %+v", cfg)
	}
	if got := planStatusFor(cfg, nil).Mode; got != guard.PlanModeOff {
		t.Fatalf("plan mode = %q", got)
	}
	bad := "unknown-package"
	if err := svc.SetPreferences(Preferences{MemorySource: &bad}); err == nil {
		t.Fatal("unknown memory source was accepted")
	}
	badPrewalk := settings.PrewalkSettings{Source: "unknown-package"}
	if err := svc.SetPreferences(Preferences{Prewalk: &badPrewalk}); err == nil {
		t.Fatal("unknown prewalk source was accepted")
	}
	badAdvisor := settings.AdvisorSettings{Source: "unknown-package"}
	if err := svc.SetPreferences(Preferences{Advisor: &badAdvisor}); err == nil {
		t.Fatal("unknown advisor source was accepted")
	}
}

func TestBridgeFeaturesDisableBuiltinExternalSources(t *testing.T) {
	cfg := settings.Defaults()
	cfg.Roles["smol"] = settings.Role{Model: settings.ModelChoice{Provider: "p", Model: "m"}}
	cfg.Roles["advisor"] = settings.Role{Model: settings.ModelChoice{Provider: "p", Model: "a"}}
	cfg.Prewalk = settings.PrewalkSettings{Enabled: true, Source: settings.PrewalkSourcePiPrewalk}
	cfg.Advisor = settings.AdvisorSettings{Enabled: true, Source: settings.AdvisorSourcePiFlow}
	cfg.ComputerDisabled = true
	cfg.BrowserDisabled = true
	active := guard.Integrations{
		Prewalk: []guard.IntegrationPackage{{Mode: settings.PrewalkSourcePiPrewalk, Active: true}},
		Advisor: []guard.IntegrationPackage{{Mode: settings.AdvisorSourcePiFlow, Active: true}},
	}
	out := bridgeFeatures(cfg, active)
	if out.PrewalkTarget != "" || out.Advisor != "" {
		t.Fatalf("external packages kept built-in features on: %+v", out)
	}
	if !out.ComputerDisabled || !out.BrowserDisabled || out.PrewalkExternal != true {
		t.Fatalf("bridge flags = %+v", out)
	}
}

func TestBridgeFeaturesEnableBuiltinWhenExternalSourceIsInactive(t *testing.T) {
	cfg := settings.Defaults()
	cfg.Roles["smol"] = settings.Role{Model: settings.ModelChoice{Provider: "p", Model: "m"}}
	cfg.Roles["advisor"] = settings.Role{Model: settings.ModelChoice{Provider: "p", Model: "a"}}
	cfg.Prewalk = settings.PrewalkSettings{
		Enabled: true,
		Source:  settings.PrewalkSourcePiPrewalk,
	}
	cfg.Advisor = settings.AdvisorSettings{
		Enabled: true,
		Source:  settings.AdvisorSourcePiFlow,
	}
	out := bridgeFeatures(cfg, guard.Integrations{})
	if out.PrewalkTarget == "" || out.Advisor == "" || out.PrewalkExternal {
		t.Fatalf("inactive external source did not fall back: %+v", out)
	}
}

func TestLocalMemoryFallsBackWhenExternalSourceIsInactive(t *testing.T) {
	cfg := settings.Defaults()
	cfg.Memory.Enabled = true
	cfg.Memory.Source = settings.MemorySourcePiHermes
	if !localMemoryEnabled(cfg, guard.Integrations{}) {
		t.Fatal("inactive external memory source kept local memory off")
	}
	active := guard.Integrations{
		Memory: []guard.IntegrationPackage{{Mode: settings.MemorySourcePiHermes, Active: true}},
	}
	if localMemoryEnabled(cfg, active) {
		t.Fatal("active external memory source kept local memory on")
	}
	cfg.Memory.Source = settings.MemorySourcePis
	if !localMemoryEnabled(cfg, active) {
		t.Fatal("built-in memory source was turned off")
	}
}
