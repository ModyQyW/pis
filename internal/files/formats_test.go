package files

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestPreviewImageAndNotebook(t *testing.T) {
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "pixel.png"), []byte{0x89, 'P', 'N', 'G'}, 0o600); err != nil {
		t.Fatal(err)
	}
	svc := New()
	view, err := svc.Preview(ws, "pixel.png", 0)
	if err != nil {
		t.Fatal(err)
	}
	if view.Kind != "image" || !strings.HasPrefix(view.DataURL, "data:image/png;base64,") {
		t.Fatalf("view = %+v", view)
	}
	nb := filepath.Join(ws, "demo.ipynb")
	if err := os.WriteFile(nb, []byte(`{"cells":[{"cell_type":"code","source":["print(1)"]}]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	view, err = svc.Preview(ws, "demo.ipynb", 0)
	if err != nil {
		t.Fatal(err)
	}
	if view.Kind != "notebook" || !strings.Contains(view.Text, "print(1)") {
		t.Fatalf("view = %+v", view)
	}
}

func TestPreviewArchiveAndMember(t *testing.T) {
	ws := t.TempDir()
	var zipBuf bytes.Buffer
	zw := zip.NewWriter(&zipBuf)
	w, err := zw.Create("note.txt")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Write([]byte("hello zip")); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "bundle.zip"), zipBuf.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "notes!final.txt"), []byte("exact file"), 0o600); err != nil {
		t.Fatal(err)
	}
	svc := New()
	view, err := svc.Preview(ws, "bundle.zip", 0)
	if err != nil {
		t.Fatal(err)
	}
	if view.Kind != "archive" || len(view.Entries) != 1 || view.Entries[0].Name != "note.txt" {
		t.Fatalf("view = %+v", view)
	}
	member, err := svc.Preview(ws, "bundle.zip!note.txt", 0)
	if err != nil {
		t.Fatal(err)
	}
	if member.Text != "hello zip" {
		t.Fatalf("member text = %q", member.Text)
	}
	if _, err := svc.Preview(ws, "bundle.zip!../secret", 0); err == nil {
		t.Fatal("expected invalid member error")
	}

	var tarBuf bytes.Buffer
	gz := gzip.NewWriter(&tarBuf)
	tw := tar.NewWriter(gz)
	body := []byte("hello tar")
	if err := tw.WriteHeader(&tar.Header{Name: "file.txt", Mode: 0o600, Size: int64(len(body))}); err != nil {
		t.Fatal(err)
	}
	if _, err := tw.Write(body); err != nil {
		t.Fatal(err)
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "bundle.tar.gz"), tarBuf.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	view, err = svc.Preview(ws, "bundle.tar.gz", 0)
	if err != nil {
		t.Fatal(err)
	}
	if view.Kind != "archive" || len(view.Entries) != 1 || view.Entries[0].Name != "file.txt" {
		t.Fatalf("tar view = %+v", view)
	}
	member, err = svc.Preview(ws, "bundle.tar.gz!file.txt", 0)
	if err != nil {
		t.Fatal(err)
	}
	if member.Text != "hello tar" {
		t.Fatalf("tar member = %q", member.Text)
	}
}

func TestPreviewSQLite(t *testing.T) {
	if _, err := exec.LookPath("sqlite3"); err != nil {
		t.Skip("sqlite3 is not installed")
	}
	ws := t.TempDir()
	db := filepath.Join(ws, "data.db")
	if out, err := exec.Command("sqlite3", db, "CREATE TABLE items(name TEXT); INSERT INTO items VALUES ('alpha');").CombinedOutput(); err != nil {
		t.Fatalf("sqlite3 setup: %v: %s", err, out)
	}
	view, err := New().Preview(ws, "data.db", 0)
	if err != nil {
		t.Fatal(err)
	}
	if view.Kind != "database" || !strings.Contains(view.Text, "items") || !strings.Contains(view.Text, "alpha") {
		t.Fatalf("view = %+v", view)
	}
}

func TestParseSearchHTML(t *testing.T) {
	source := `<div class="result">
<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs">Example <b>Docs</b></a>
<a class="result__snippet" href="x">Read the &amp; docs.</a>
</div>
<div class="result">
<a class="result__a" href="http://127.0.0.1/private">Private</a>
</div>`
	results := parseSearchHTML(source, 5)
	if len(results) != 1 {
		t.Fatalf("got %d results, want 1", len(results))
	}
	if results[0].URL != "https://example.com/docs" || results[0].Title != "Example Docs" {
		t.Fatalf("unexpected first result: %+v", results[0])
	}
	if results[0].Snippet != "Read the & docs." {
		t.Fatalf("unexpected snippet: %q", results[0].Snippet)
	}
}

func TestFetchURL(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte("<html><body><h1>Title</h1><script>bad()</script><p>Hello &amp; welcome</p></body></html>"))
	}))
	defer server.Close()
	if _, err := New().FetchURL(server.URL); err == nil || !strings.Contains(err.Error(), "private or local") {
		t.Fatalf("expected loopback rejection, got %v", err)
	}
	title, text := extractHTML("<html><body><h1>Title</h1><script>bad()</script><p>Hello &amp; welcome</p></body></html>")
	combined := title + "\n" + text
	if !strings.Contains(combined, "Title") || !strings.Contains(combined, "Hello & welcome") {
		t.Fatalf("text = %q", combined)
	}
	if strings.Contains(combined, "bad()") {
		t.Fatalf("script text leaked: %q", combined)
	}
	if _, err := New().FetchURL("file:///etc/passwd"); err == nil {
		t.Fatal("expected non-http URL rejection")
	}
}
