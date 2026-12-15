package piconf

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"pis/internal/settings"
)

func TestPackageArgs(t *testing.T) {
	args, err := packageArgs("install", " npm:pi-lens@1.0.0 ")
	if err != nil || strings.Join(args, " ") != "install npm:pi-lens@1.0.0" {
		t.Fatalf("args=%v err=%v", args, err)
	}
	args, err = packageArgs("update", "")
	if err != nil || strings.Join(args, " ") != "update --extensions" {
		t.Fatalf("args=%v err=%v", args, err)
	}
	if _, err := packageArgs("install", ""); err == nil {
		t.Fatal("expected validation error")
	}
	if _, err := packageArgs("install", "npm:x\nrm -rf /"); err == nil {
		t.Fatal("expected newline rejection")
	}
	if _, err := packageArgs("bogus", "npm:x"); err == nil {
		t.Fatal("expected unknown action error")
	}
}

func TestInstallPackageRunsPiCLI(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", dir)
	log := filepath.Join(dir, "calls.log")
	script := filepath.Join(dir, "pi")
	body := "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo '1.6.0'; exit 0; fi\necho \"$@\" >> \"$PIS_TEST_LOG\"\n"
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PIS_TEST_LOG", log)
	store, err := settings.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Update(func(c *settings.Settings) error {
		c.PiPath = script
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	svc := New(store)
	if err := svc.InstallPackage("npm:pi-demo"); err != nil {
		t.Fatal(err)
	}
	if err := svc.UpdatePackages(); err != nil {
		t.Fatal(err)
	}
	if err := svc.UninstallPackage("npm:pi-demo"); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	want := []string{"install npm:pi-demo", "update --extensions", "remove npm:pi-demo"}
	if len(lines) != len(want) {
		t.Fatalf("calls = %v", lines)
	}
	for i := range want {
		if lines[i] != want[i] {
			t.Fatalf("call %d = %q, want %q", i, lines[i], want[i])
		}
	}
}
