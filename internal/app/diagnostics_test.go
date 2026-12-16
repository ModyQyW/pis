package app

import (
	"archive/zip"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"pis/internal/settings"
)

func TestDiagnosticsBundleContainsReportAndRedactedLogs(t *testing.T) {
	dir := t.TempDir()
	store, err := settings.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "logs"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "logs", "pis.log"), []byte("start\nkey sk-abcdefghijklmnopqrstu\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	svc := New(store, dir, nil)
	dest := filepath.Join(t.TempDir(), "bundle.zip")
	if err := svc.writeDiagnosticsBundle(dest); err != nil {
		t.Fatal(err)
	}
	zr, err := zip.OpenReader(dest)
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	files := map[string]string{}
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			t.Fatal(err)
		}
		files[f.Name] = string(data)
	}
	for _, name := range []string{"diagnostics.json", "report.txt", "settings.json", "logs/pis.log"} {
		if files[name] == "" {
			t.Fatalf("bundle is missing %s: %v", name, files)
		}
	}
	if strings.Contains(files["logs/pis.log"], "abcdefghijklmnopqrstu") {
		t.Fatal("secret was not redacted from the log")
	}
	if !strings.Contains(files["report.txt"], "PiS ") || !strings.Contains(files["report.txt"], "logs:") {
		t.Fatalf("report = %q", files["report.txt"])
	}
}

func TestRedactLogCoversCommonSecretShapes(t *testing.T) {
	input := strings.Join([]string{
		"Authorization: Bearer abcdef1234567890",
		"token=supersecretvalue123",
		"https://user:password@example.com/path",
		"AIza" + strings.Repeat("a", 35),
		"eyJabcdefghij.abcdefghij.abcdefghij",
	}, "\n")
	got := redactLog(input)
	for _, secret := range []string{
		"abcdef1234567890",
		"supersecretvalue123",
		"user:password",
		strings.Repeat("a", 35),
		"eyJabcdefghij",
	} {
		if strings.Contains(got, secret) {
			t.Fatalf("secret %q leaked in %q", secret, got)
		}
	}
	if !strings.Contains(got, "https://[REDACTED]@example.com/path") {
		t.Fatalf("URL shape changed: %q", got)
	}
}
