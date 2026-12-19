package guard

import (
	"os"
	"path/filepath"
	"testing"
)

func writeSettings(t *testing.T, dir, body string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
}

func names(pkgs []GuardPackage) []string {
	out := make([]string, len(pkgs))
	for i, pkg := range pkgs {
		out[i] = pkg.Name
	}
	return out
}

func TestDetectedFromSettings(t *testing.T) {
	dir := t.TempDir()
	writeSettings(t, dir, `{"packages":["npm:pi-subagents","npm:cc-safety-net"]}`)
	got := names(Detected(dir, "", false))
	if len(got) != 1 || got[0] != "cc-safety-net" {
		t.Fatalf("got %v", got)
	}
}

func TestDetectedNamesPermissionSystemAndSandbox(t *testing.T) {
	dir := t.TempDir()
	writeSettings(t, dir, `{"packages":["npm:@gotgenes/pi-permission-system@46.1.0","npm:pi-sandbox","npm:pi-agent-sandbox","npm:pi-deltabox"]}`)
	got := Detected(dir, "", false)
	want := []GuardPackage{
		{Name: "@gotgenes/pi-permission-system", Kind: KindApproval},
		{Name: "pi-sandbox", Kind: KindSandbox},
		{Name: "pi-agent-sandbox", Kind: KindSandbox},
		{Name: "pi-deltabox", Kind: KindSandbox},
	}
	if len(got) != len(want) {
		t.Fatalf("got %v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
}

// The ids feed a length check in the UI, so an absent guard must be an empty
// array and never nil.
func TestDetectedIsNeverNil(t *testing.T) {
	got := Detected(t.TempDir(), "", false)
	if got == nil {
		t.Fatal("nil slice serializes to null")
	}
	if len(got) != 0 {
		t.Fatalf("got %v", got)
	}
}

// A scoped fork and a plain entry are one guard, not two prompts.
func TestDetectedDedupesForks(t *testing.T) {
	dir := t.TempDir()
	writeSettings(t, dir, `{"packages":[{"source":"npm:@gotgenes/pi-permission-system"},"pi-permission-system"]}`)
	if got := Detected(dir, "", false); len(got) != 1 {
		t.Fatalf("got %v", got)
	}
}

// A package installed but not listed in settings is not loaded by pi.
func TestDetectedIgnoresInstalledOnlyPackage(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "npm", "node_modules", "@gotgenes", "pi-permission-system"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got := names(Detected(dir, "", false)); len(got) != 0 {
		t.Fatalf("got %v", got)
	}
}

// An entry with autoload false loads no resources, so it must not turn the
// built-in approvals off.
func TestDetectedSkipsAutoloadFalse(t *testing.T) {
	dir := t.TempDir()
	writeSettings(t, dir, `{"packages":[{"source":"npm:@gotgenes/pi-permission-system","autoload":false}]}`)
	if got := names(Detected(dir, "", false)); len(got) != 0 {
		t.Fatalf("got %v", got)
	}
}

func TestDetectedCountsExplicitResources(t *testing.T) {
	dir := t.TempDir()
	writeSettings(t, dir, `{"packages":[{"source":"npm:@gotgenes/pi-permission-system","autoload":false,"extensions":["index.ts"]}]}`)
	if got := names(Detected(dir, "", false)); len(got) != 1 || got[0] != "@gotgenes/pi-permission-system" {
		t.Fatalf("got %v", got)
	}
}
