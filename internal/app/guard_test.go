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
