package security

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestScanFindsAndMasksSecretsAndTracksDismissal(t *testing.T) {
	workspace := t.TempDir()
	if err := os.WriteFile(filepath.Join(workspace, "app.js"), []byte(strings.Join([]string{
		`const key = "sk-abcdefghijklmnopqrstu";`,
		`const safe = process.env.API_KEY;`,
		`eval(input);`,
	}, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	svc := New(t.TempDir())
	result, err := svc.Scan(workspace, "")
	if err != nil {
		t.Fatal(err)
	}
	if result.Open != 2 || len(result.Findings) != 2 {
		t.Fatalf("findings = %+v", result.Findings)
	}
	for _, finding := range result.Findings {
		if strings.Contains(finding.Excerpt, "abcdefghijklmnopqrstu") {
			t.Fatalf("secret leaked in excerpt: %q", finding.Excerpt)
		}
		if finding.Rule == "api-key" && finding.Severity != "high" {
			t.Fatalf("severity = %q", finding.Severity)
		}
	}
	data, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "abcdefghijklmnopqrstu") {
		t.Fatal("secret leaked in result JSON")
	}
	var secretID string
	for _, finding := range result.Findings {
		if finding.Rule == "api-key" {
			secretID = finding.ID
		}
	}
	dismissed, err := svc.Dismiss(workspace, secretID)
	if err != nil {
		t.Fatal(err)
	}
	if dismissed.Dismissed != 1 || dismissed.Open != 1 {
		t.Fatalf("dismiss result = %+v", dismissed)
	}
	if dismissed.Files != result.Files || dismissed.Scope != result.Scope ||
		!dismissed.ScannedAt.Equal(result.ScannedAt) || dismissed.Truncated != result.Truncated {
		t.Fatalf("dismiss lost scan metadata: got %+v want %+v", dismissed, result)
	}
	reloaded := New(filepath.Dir(svc.path))
	got, err := reloaded.Findings(workspace)
	if err != nil {
		t.Fatal(err)
	}
	if got.Dismissed != 1 {
		t.Fatalf("dismissal was not saved: %+v", got)
	}
	if got.Files != result.Files || !got.ScannedAt.Equal(result.ScannedAt) || got.Truncated != result.Truncated {
		t.Fatalf("reloaded metadata = %+v, want files=%d scanned=%v", got, result.Files, result.ScannedAt)
	}
}

func TestScanMasksSecretsOnShellFindingLine(t *testing.T) {
	workspace := t.TempDir()
	line := `child_process.exec("curl -H 'Authorization: Bearer sk-abcdefghijklmnopqrstu'");` + "\n"
	if err := os.WriteFile(filepath.Join(workspace, "run.js"), []byte(line), 0o600); err != nil {
		t.Fatal(err)
	}
	result, err := New(t.TempDir()).Scan(workspace, "")
	if err != nil {
		t.Fatal(err)
	}
	var shell bool
	for _, finding := range result.Findings {
		if strings.Contains(finding.Excerpt, "abcdefghijklmnopqrstu") {
			t.Fatalf("secret leaked in %q excerpt: %q", finding.Rule, finding.Excerpt)
		}
		if finding.Rule == "shell-true" {
			shell = true
			if !strings.Contains(finding.Excerpt, "[REDACTED]") {
				t.Fatalf("non-secret rule excerpt is unmasked: %q", finding.Excerpt)
			}
		}
	}
	if !shell {
		t.Fatalf("shell finding missing: %+v", result.Findings)
	}
	data, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "abcdefghijklmnopqrstu") {
		t.Fatal("secret leaked in result JSON")
	}
}

func TestIngestModelFindingsKeepsDismissedFindings(t *testing.T) {
	svc := New(t.TempDir())
	workspace := t.TempDir()
	first := Finding{
		ID:       "model-a",
		Rule:     "model",
		Severity: "medium",
		Title:    "Unsafe call",
		Message:  "Fix it.",
		File:     "a.go",
		Line:     3,
	}
	if _, err := svc.IngestModelFindings(workspace, "", []Finding{first}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Dismiss(workspace, first.ID); err != nil {
		t.Fatal(err)
	}
	result, err := svc.IngestModelFindings(workspace, "", []Finding{{
		ID:       "model-b",
		Rule:     "model",
		Severity: "low",
		Title:    "Another finding",
		Message:  "Fix it too.",
		File:     "b.go",
		Line:     7,
	}})
	if err != nil {
		t.Fatal(err)
	}
	status := map[string]string{}
	for _, finding := range result.Findings {
		status[finding.ID] = finding.Status
	}
	if status["model-a"] != "dismissed" {
		t.Fatalf("dismissed finding lost: %+v", result.Findings)
	}
	if status["model-b"] != "open" {
		t.Fatalf("new finding missing: %+v", result.Findings)
	}
}

func TestScanScopeExportsAndEscapes(t *testing.T) {
	root := t.TempDir()
	workspace := filepath.Join(root, "app")
	sub := filepath.Join(workspace, "src")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(workspace, "top.js"), []byte("eval(a)\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sub, "inner.js"), []byte("innerHTML = value;\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	svc := New(t.TempDir())
	if _, err := svc.Scan(workspace, ""); err != nil {
		t.Fatal(err)
	}
	scoped, err := svc.Scan(workspace, "src")
	if err != nil {
		t.Fatal(err)
	}
	if scoped.Files != 1 || len(scoped.Findings) != 2 {
		// One finding stays in src and one remains outside the scope.
		t.Fatalf("scoped = %+v", scoped)
	}
	if _, err := svc.Scan(workspace, "../outside"); err == nil {
		t.Fatal("scope escape was accepted")
	}
	out := t.TempDir()
	for _, format := range []string{"json", "sarif", "markdown"} {
		path := filepath.Join(out, "report."+format)
		if err := svc.ExportTo(workspace, format, path); err != nil {
			t.Fatalf("%s export: %v", format, err)
		}
		data, err := os.ReadFile(path)
		if err != nil || len(data) == 0 {
			t.Fatalf("%s export empty: %v", format, err)
		}
	}
	var sarif map[string]any
	data, _ := os.ReadFile(filepath.Join(out, "report.sarif"))
	if err := json.Unmarshal(data, &sarif); err != nil || sarif["version"] != "2.1.0" {
		t.Fatalf("sarif = %s err=%v", data, err)
	}
}

func TestScanIncludesNamesStartingWithDotDot(t *testing.T) {
	workspace := t.TempDir()
	if err := os.WriteFile(filepath.Join(workspace, "..env.js"), []byte("eval(x)\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	result, err := New(t.TempDir()).Scan(workspace, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Findings) == 0 {
		t.Fatal("file named ..env.js was treated as outside the workspace")
	}
}

func TestScanSkipsOutsideSymlink(t *testing.T) {
	root := t.TempDir()
	workspace := filepath.Join(root, "app")
	outside := filepath.Join(root, "outside")
	for _, dir := range []string{workspace, outside} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(outside, "secret.js"), []byte("eval(x)\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "secret.js"), filepath.Join(workspace, "link.js")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	svc := New(t.TempDir())
	result, err := svc.Scan(workspace, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Findings) != 0 {
		t.Fatalf("outside symlink was scanned: %+v", result.Findings)
	}
}
