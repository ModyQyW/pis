package app

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"pis/internal/files"
)

// LocalTools serves the bridge's web and document reads over loopback. The
// endpoint uses the same random token scheme as the agent endpoint. It
// validates every path through internal/files and every URL through the
// public-address transport.
type LocalTools struct {
	files            *files.Service
	sessionWorkspace func(string) (string, bool)
	webSearch        func() bool
}

// NewLocalTools creates the loopback tool service. sessionWorkspace resolves
// an open session ID to its workspace, so a request cannot choose its own
// workspace. webSearch reports whether the opt-in search tool is enabled.
func NewLocalTools(sessionWorkspace func(string) (string, bool), webSearch func() bool) *LocalTools {
	return &LocalTools{files: files.New(), sessionWorkspace: sessionWorkspace, webSearch: webSearch}
}

type localToolRequest struct {
	URL      string `json:"url,omitempty"`
	Query    string `json:"query,omitempty"`
	Path     string `json:"path,omitempty"`
	Limit    int    `json:"limit,omitempty"`
	MaxBytes int    `json:"maxBytes,omitempty"`
}

type localFetchResponse struct {
	Text      string `json:"text"`
	Truncated bool   `json:"truncated"`
}

type localSearchResponse struct {
	Results []files.SearchResult `json:"results"`
}

type localDocumentResponse struct {
	Text      string `json:"text"`
	Truncated bool   `json:"truncated"`
	Notice    string `json:"notice,omitempty"`
}

// Handler returns the authenticated HTTP handler for the bridge.
func (a *LocalTools) Handler(token string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/web/fetch", func(w http.ResponseWriter, r *http.Request) {
		if !localToolAuthorized(w, r, token) {
			return
		}
		var req localToolRequest
		if err := localToolBody(r, &req); err != nil {
			writeLocalToolError(w, err, http.StatusBadRequest)
			return
		}
		if _, err := a.workspaceFor(r); err != nil {
			writeLocalToolError(w, err, http.StatusForbidden)
			return
		}
		view, err := a.files.FetchURL(req.URL)
		if err != nil {
			writeLocalToolError(w, err, http.StatusBadRequest)
			return
		}
		text, clipped := clipLocalText(view.Text, 512<<10)
		writeLocalToolJSON(w, localFetchResponse{Text: text, Truncated: view.Truncated || clipped})
	})
	mux.HandleFunc("/web/search", func(w http.ResponseWriter, r *http.Request) {
		if !localToolAuthorized(w, r, token) {
			return
		}
		var req localToolRequest
		if err := localToolBody(r, &req); err != nil {
			writeLocalToolError(w, err, http.StatusBadRequest)
			return
		}
		if _, err := a.workspaceFor(r); err != nil {
			writeLocalToolError(w, err, http.StatusForbidden)
			return
		}
		if a.webSearch == nil || !a.webSearch() {
			writeLocalToolError(w, errors.New("web search is off"), http.StatusForbidden)
			return
		}
		results, err := a.files.SearchWeb(req.Query, req.Limit)
		if err != nil {
			writeLocalToolError(w, err, http.StatusBadRequest)
			return
		}
		writeLocalToolJSON(w, localSearchResponse{Results: results})
	})
	mux.HandleFunc("/document/read", func(w http.ResponseWriter, r *http.Request) {
		if !localToolAuthorized(w, r, token) {
			return
		}
		var req localToolRequest
		if err := localToolBody(r, &req); err != nil {
			writeLocalToolError(w, err, http.StatusBadRequest)
			return
		}
		workspace, err := a.workspaceFor(r)
		if err != nil {
			writeLocalToolError(w, err, http.StatusForbidden)
			return
		}
		view, err := a.files.ReadDocument(workspace, req.Path, req.MaxBytes)
		if err != nil {
			writeLocalToolError(w, err, http.StatusBadRequest)
			return
		}
		text, clipped := clipLocalText(view.Text, 512<<10)
		writeLocalToolJSON(w, localDocumentResponse{
			Text:      text,
			Truncated: view.Truncated || clipped,
			Notice:    view.Notice,
		})
	})
	return mux
}

func localToolAuthorized(w http.ResponseWriter, r *http.Request, token string) bool {
	if r.Method != http.MethodPost {
		writeLocalToolError(w, errors.New("method not allowed"), http.StatusMethodNotAllowed)
		return false
	}
	if token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Pis-Token")), []byte(token)) != 1 {
		writeLocalToolError(w, errors.New("forbidden"), http.StatusForbidden)
		return false
	}
	return true
}

func localToolBody(r *http.Request, out *localToolRequest) error {
	decoder := json.NewDecoder(io.LimitReader(r.Body, 64<<10))
	if err := decoder.Decode(out); err != nil {
		return errors.New("invalid request body")
	}
	return nil
}

func (a *LocalTools) workspaceFor(r *http.Request) (string, error) {
	sessionID := strings.TrimSpace(r.Header.Get("X-Pis-Session"))
	if sessionID == "" || a.sessionWorkspace == nil {
		return "", errors.New("session is required")
	}
	workspace, ok := a.sessionWorkspace(sessionID)
	if !ok {
		return "", errors.New("session is not open")
	}
	abs, err := filepath.Abs(workspace)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(abs)
	if err != nil || !info.IsDir() {
		return "", errors.New("workspace is not a directory")
	}
	return abs, nil
}

func clipLocalText(text string, max int) (string, bool) {
	if len(text) <= max {
		return text, false
	}
	for max > 0 && !utf8.RuneStart(text[max]) {
		max--
	}
	return text[:max], true
}

func writeLocalToolJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(value)
}

func writeLocalToolError(w http.ResponseWriter, err error, status int) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
}
