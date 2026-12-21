package app

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeDocx(t *testing.T, dir, name, text string) {
	t.Helper()
	path := filepath.Join(dir, name)
	file, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	writer := zip.NewWriter(file)
	member, err := writer.Create("word/document.xml")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := member.Write([]byte(`<w:document><w:body><w:p><w:r><w:t>` + text + `</w:t></w:r></w:p></w:body></w:document>`)); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestLocalToolsBindWorkspaceAndRequireToken(t *testing.T) {
	workspace := t.TempDir()
	other := t.TempDir()
	writeDocx(t, workspace, "doc.docx", "workspace text")
	writeDocx(t, other, "doc.docx", "other text")
	search := false
	tools := NewLocalTools(func(token string) (string, string, bool) {
		if token == "secret" {
			return "s1", workspace, true
		}
		if token == "secret2" {
			return "s2", other, true
		}
		return "", "", false
	}, func() bool { return search })
	server := httptest.NewServer(tools.Handler())
	defer server.Close()

	call := func(method, token, session, path string, body map[string]any) (*http.Response, map[string]any) {
		t.Helper()
		data, _ := json.Marshal(body)
		req, err := http.NewRequest(method, server.URL+path, bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		if token != "" {
			req.Header.Set("X-Pis-Token", token)
		}
		if session != "" {
			req.Header.Set("X-Pis-Session", session)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		decoded := map[string]any{}
		_ = json.NewDecoder(resp.Body).Decode(&decoded)
		return resp, decoded
	}

	resp, data := call(http.MethodPost, "secret", "s1", "/document/read", map[string]any{
		"workspace": other,
		"path":      "doc.docx",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d body = %v", resp.StatusCode, data)
	}
	text, _ := data["text"].(string)
	if !strings.Contains(text, "workspace text") || strings.Contains(text, "other text") {
		t.Fatalf("text = %q", text)
	}

	if resp, _ := call(http.MethodPost, "", "s1", "/document/read", map[string]any{"path": "doc.docx"}); resp.StatusCode != http.StatusForbidden {
		t.Fatalf("missing token status = %d", resp.StatusCode)
	}
	if resp, _ := call(http.MethodPost, "wrong", "s1", "/document/read", map[string]any{"path": "doc.docx"}); resp.StatusCode != http.StatusForbidden {
		t.Fatalf("wrong token status = %d", resp.StatusCode)
	}
	if resp, _ := call(http.MethodPost, "secret", "", "/document/read", map[string]any{"path": "doc.docx"}); resp.StatusCode != http.StatusForbidden {
		t.Fatalf("missing session status = %d", resp.StatusCode)
	}
	if resp, _ := call(http.MethodPost, "secret", "gone", "/document/read", map[string]any{"path": "doc.docx"}); resp.StatusCode != http.StatusForbidden {
		t.Fatalf("unknown session status = %d", resp.StatusCode)
	}
	if resp, _ := call(http.MethodPost, "secret", "s2", "/document/read", map[string]any{"path": "doc.docx"}); resp.StatusCode != http.StatusForbidden {
		t.Fatalf("cross-session token status = %d", resp.StatusCode)
	}
	if resp, _ := call(http.MethodPost, "secret", "s1", "/document/read", map[string]any{"path": "../" + filepath.Base(other) + "/doc.docx"}); resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("outside path status = %d", resp.StatusCode)
	}
	if resp, _ := call(http.MethodGet, "secret", "s1", "/document/read", nil); resp.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("GET status = %d", resp.StatusCode)
	}
	for _, path := range []string{"/web/fetch", "/web/search"} {
		if resp, _ := call(http.MethodPost, "secret", "", path, map[string]any{"url": "https://example.com", "query": "x"}); resp.StatusCode != http.StatusForbidden {
			t.Fatalf("%s missing session status = %d", path, resp.StatusCode)
		}
		if resp, _ := call(http.MethodPost, "secret", "gone", path, map[string]any{"url": "https://example.com", "query": "x"}); resp.StatusCode != http.StatusForbidden {
			t.Fatalf("%s unknown session status = %d", path, resp.StatusCode)
		}
	}
	resp, data = call(http.MethodPost, "secret", "s1", "/web/search", map[string]any{"query": "x"})
	if resp.StatusCode != http.StatusForbidden || data["error"] != "web search is off" {
		t.Fatalf("disabled search status = %d body = %v", resp.StatusCode, data)
	}
	search = true
	resp, _ = call(http.MethodPost, "secret", "gone", "/web/search", map[string]any{"query": "x"})
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("enabled search without session status = %d", resp.StatusCode)
	}
}
