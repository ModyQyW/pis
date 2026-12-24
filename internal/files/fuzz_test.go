package files

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func FuzzResolveFileConfinement(f *testing.F) {
	ws := f.TempDir()
	outside := f.TempDir()
	secret := filepath.Join(outside, "secret.txt")
	if err := os.WriteFile(secret, []byte("secret"), 0o600); err != nil {
		f.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(ws, "sub"), 0o755); err != nil {
		f.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "sub", "ok.txt"), []byte("ok"), 0o600); err != nil {
		f.Fatal(err)
	}
	_ = os.Symlink(secret, filepath.Join(ws, "escape.txt"))
	_ = os.Symlink(outside, filepath.Join(ws, "escape-dir"))

	seeds := []string{
		"",
		".",
		"..",
		"../secret.txt",
		"sub/../../secret.txt",
		"/etc/passwd",
		"escape.txt",
		"escape-dir/secret.txt",
		"sub/ok.txt",
		"sub/../sub/ok.txt",
		"a\x00b",
		`..\secret.txt`,
	}
	for _, s := range seeds {
		f.Add(s)
	}

	_, resolvedRoot, err := resolveWorkspace(ws)
	if err != nil {
		f.Fatal(err)
	}
	_, resolvedOutside, err := resolveWorkspace(outside)
	if err != nil {
		f.Fatal(err)
	}

	f.Fuzz(func(t *testing.T, rel string) {
		root, _, full, _, err := resolveFile(ws, rel)
		if err != nil {
			return
		}
		if root != resolvedRoot {
			t.Fatalf("unexpected root %q != %q", root, resolvedRoot)
		}
		if !within(resolvedRoot, full) {
			t.Fatalf("resolveFile(%q) escaped workspace: %q", rel, full)
		}
		if within(resolvedOutside, full) {
			t.Fatalf("resolveFile(%q) reached outside dir: %q", rel, full)
		}
	})
}

func FuzzPreviewFormats(f *testing.F) {
	f.Add(".zip", []byte("PK\x03\x04badzip"))
	f.Add(".tar", []byte("not a valid tar archive"))
	f.Add(".tar.gz", []byte{0x1f, 0x8b, 0x08, 0x00, 0x00})
	f.Add(".ipynb", []byte(`{"cells":[{"cell_type":"markdown","source":["hello"]}]}`))
	f.Add(".docx", []byte("PK\x03\x04"))
	f.Add(".epub", []byte("PK\x03\x04"))
	f.Add(".txt", []byte("plain text\x00binary"))

	allowed := map[string]bool{
		".zip":    true,
		".tar":    true,
		".tar.gz": true,
		".ipynb":  true,
		".docx":   true,
		".epub":   true,
		".txt":    true,
	}

	f.Fuzz(func(t *testing.T, ext string, data []byte) {
		if !allowed[ext] || len(data) > 64<<10 {
			return
		}
		ws := t.TempDir()
		name := "sample" + ext
		if err := os.WriteFile(filepath.Join(ws, name), data, 0o600); err != nil {
			t.Fatal(err)
		}
		svc := New()
		view, err := svc.Preview(ws, name, 4096)
		if err != nil {
			return
		}
		if len(view.Text) > 8192 {
			t.Fatalf("preview text exceeded expected bound: %d bytes", len(view.Text))
		}
	})
}

func TestPreviewPDFStreamsValidatedDescriptorOnStdin(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell stub requires POSIX sh")
	}
	ws := t.TempDir()
	binDir := t.TempDir()
	argsFile := filepath.Join(binDir, "args.txt")
	stub := filepath.Join(binDir, "pdftotext")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"" + argsFile + "\"\ncat\n"
	if err := os.WriteFile(stub, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))

	pdfPath := filepath.Join(ws, "doc.pdf")
	if err := os.WriteFile(pdfPath, []byte("hello from pdf stdin"), 0o600); err != nil {
		t.Fatal(err)
	}

	svc := New()
	view, err := svc.Preview(ws, "doc.pdf", 1024)
	if err != nil {
		t.Fatalf("Preview PDF failed: %v", err)
	}
	if view.Kind != "pdf" || view.Text != "hello from pdf stdin" {
		t.Fatalf("unexpected view: %+v", view)
	}
	rawArgs, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(rawArgs)) != "-\n-" {
		t.Fatalf("expected pdftotext args '-' '-', got %q", string(rawArgs))
	}
}

func TestExtractHTMLTitleAndUnicodeCaseShift(t *testing.T) {
	// Kelvin sign (U+212A) shrinks from 3 UTF-8 bytes to 1 byte under strings.ToLower.
	src := "<html><head><TITLE>Chapter 1</TITLE><style>body{color:red}</style></head>" +
		"<body><p>Temp 100\u212a \u1e9e \u0130</p><script>alert(1)</script><p>Second paragraph</p></body></html>"
	title, body := extractHTML(src)
	if title != "Chapter 1" {
		t.Fatalf("title = %q, want %q", title, "Chapter 1")
	}
	if !strings.Contains(body, "Temp 100\u212a") || !strings.Contains(body, "Second paragraph") {
		t.Fatalf("body missing expected paragraphs: %q", body)
	}
	if strings.Contains(body, "alert(1)") || strings.Contains(body, "color:red") {
		t.Fatalf("body leaked script/style content: %q", body)
	}
}

func TestClipTextPreservesUTF8Boundaries(t *testing.T) {
	text := "你好世界" // 4 runes x 3 bytes = 12 bytes
	clipped, truncated := clipText(text, 5)
	if !truncated {
		t.Fatal("expected truncated=true")
	}
	if clipped != "你" {
		t.Fatalf("clipped = %q, want %q", clipped, "你")
	}
}

func TestPreviewSQLiteUsesValidatedDescriptorOnUnix(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fd descriptor path requires Unix")
	}
	ws := t.TempDir()
	binDir := t.TempDir()
	argsFile := filepath.Join(binDir, "args.txt")
	stub := filepath.Join(binDir, "sqlite3")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"" + argsFile + "\"\nprintf '[]'\n"
	if err := os.WriteFile(stub, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))

	dbPath := filepath.Join(ws, "app.sqlite")
	if err := os.WriteFile(dbPath, []byte("SQLite format 3\x00"), 0o600); err != nil {
		t.Fatal(err)
	}
	svc := New()
	view, err := svc.Preview(ws, "app.sqlite", 1024)
	if err != nil {
		t.Fatalf("Preview SQLite failed: %v", err)
	}
	if view.Kind != "database" {
		t.Fatalf("unexpected kind: %+v", view)
	}
	rawArgs, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(rawArgs), "/dev/fd/3") {
		t.Fatalf("expected sqlite3 target /dev/fd/3, got %q", string(rawArgs))
	}
}
