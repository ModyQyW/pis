// Package files provides read-only workspace file search for the composer.
// It never writes or executes project files.
package files

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// Hit is one file suggestion.
type Hit struct {
	Path string `json:"path"`
	Name string `json:"name"`
}

type cacheEntry struct {
	files []string
	at    time.Time
}

// Service caches workspace file lists briefly; search is local and cheap.
type Service struct {
	mu    sync.Mutex
	cache map[string]cacheEntry
}

// New creates a file service.
func New() *Service { return &Service{cache: map[string]cacheEntry{}} }

const cacheTTL = 20 * time.Second

func resolveWorkspace(workspace string) (abs, root string, err error) {
	if strings.TrimSpace(workspace) == "" {
		return "", "", errors.New("empty workspace")
	}
	abs, err = filepath.Abs(workspace)
	if err != nil {
		return "", "", err
	}
	info, err := os.Stat(abs)
	if err != nil || !info.IsDir() {
		return "", "", errors.New("workspace is not a directory")
	}
	root = abs
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		root = resolved
	}
	return abs, root, nil
}

// Search returns workspace-relative paths matching query, best first.
func (s *Service) Search(workspace, query string, limit int) ([]Hit, error) {
	if limit <= 0 || limit > 50 {
		limit = 12
	}
	abs, _, err := resolveWorkspace(workspace)
	if err != nil {
		return nil, err
	}
	files, err := s.list(abs)
	if err != nil {
		return nil, err
	}
	query = strings.TrimSpace(query)
	if query == "" {
		out := make([]Hit, 0, min(limit, len(files)))
		for _, path := range files[:min(limit, len(files))] {
			out = append(out, Hit{Path: path, Name: filepath.Base(path)})
		}
		return out, nil
	}
	type scored struct {
		hit   Hit
		score int
	}
	var matches []scored
	for _, path := range files {
		score := rank(path, query)
		if score <= 0 {
			continue
		}
		matches = append(matches, scored{Hit{Path: path, Name: filepath.Base(path)}, score})
	}
	sort.SliceStable(matches, func(i, j int) bool {
		if matches[i].score != matches[j].score {
			return matches[i].score > matches[j].score
		}
		return matches[i].hit.Path < matches[j].hit.Path
	})
	if len(matches) > limit {
		matches = matches[:limit]
	}
	out := make([]Hit, len(matches))
	for i, m := range matches {
		out[i] = m.hit
	}
	return out, nil
}

func (s *Service) list(workspace string) ([]string, error) {
	s.mu.Lock()
	if ent, ok := s.cache[workspace]; ok && time.Since(ent.at) < cacheTTL {
		files := ent.files
		s.mu.Unlock()
		return files, nil
	}
	s.mu.Unlock()

	files, err := gitFiles(workspace)
	if err != nil {
		files, err = walkFiles(workspace)
		if err != nil {
			return nil, err
		}
	}
	s.mu.Lock()
	if len(s.cache) >= maxCachedWorkspaces {
		for key, ent := range s.cache {
			if time.Since(ent.at) >= cacheTTL {
				delete(s.cache, key)
			}
		}
		if len(s.cache) >= maxCachedWorkspaces {
			s.cache = map[string]cacheEntry{}
		}
	}
	s.cache[workspace] = cacheEntry{files: files, at: time.Now()}
	s.mu.Unlock()
	return files, nil
}

const maxCachedWorkspaces = 16

func gitFiles(workspace string) ([]string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", "--no-pager", "-c", "core.fsmonitor=false", "-C", workspace, "ls-files", "--cached", "--others", "--exclude-standard", "-z")
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	reader := bufio.NewReaderSize(stdout, 64<<10)
	files := make([]string, 0, 256)
	total := 0
	capped := false
	for len(files) < 50000 && total < 16<<20 {
		part, err := reader.ReadString(0)
		total += len(part)
		part = strings.TrimSuffix(part, "\x00")
		if part != "" {
			files = append(files, part)
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			_ = cmd.Wait()
			return nil, err
		}
	}
	if len(files) >= 50000 || total >= 16<<20 {
		capped = true
		cancel()
	}
	waitErr := cmd.Wait()
	if !capped && waitErr != nil {
		return nil, waitErr
	}
	if len(files) == 0 {
		return nil, errors.New("no files")
	}
	return files, nil
}

func walkFiles(workspace string) ([]string, error) {
	var files []string
	skip := map[string]bool{
		".git": true, "node_modules": true, "dist": true, "build": true,
		".mygo": true, ".next": true, "target": true, "vendor": true,
		"Pods": true, ".cache": true,
	}
	err := filepath.WalkDir(workspace, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if path != workspace && skip[d.Name()] {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(workspace, path)
		if err != nil || strings.HasPrefix(rel, "..") {
			return nil
		}
		files = append(files, filepath.ToSlash(rel))
		if len(files) >= 50000 {
			return filepath.SkipAll
		}
		return nil
	})
	if err != nil && !errors.Is(err, filepath.SkipAll) {
		return nil, err
	}
	if len(files) == 0 {
		return nil, errors.New("no files")
	}
	return files, nil
}

// rank scores a path for a query. Basename matches beat path-only matches,
// and a prefix beats a substring.
func rank(path, query string) int {
	p := strings.ToLower(path)
	q := strings.ToLower(query)
	base := strings.ToLower(filepath.Base(path))
	score := 0
	switch {
	case strings.HasPrefix(base, q):
		score = 3000
	case strings.Contains(base, q):
		score = 2000 - min(strings.Index(base, q), 200)
	default:
		if idx := strings.Index(p, q); idx >= 0 {
			score = 1000 - min(idx, 300)
			if idx == 0 || p[idx-1] == '/' {
				score += 150
			}
		} else {
			score = subseqScore(p, q)
		}
	}
	if score > 0 {
		// Prefer shorter paths among equal matches.
		score -= min(len(path)/12, 60)
	}
	return score
}

func subseqScore(s, q string) int {
	if q == "" {
		return 0
	}
	qi := 0
	gaps := 0
	last := -1
	for i := 0; i < len(s) && qi < len(q); i++ {
		if s[i] != q[qi] {
			continue
		}
		if last >= 0 && i != last+1 {
			gaps += i - last - 1
		}
		last = i
		qi++
	}
	if qi != len(q) {
		return 0
	}
	return max(80, 500-gaps*4)
}

// ArchiveEntry is one member listed from an archive preview.
type ArchiveEntry struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
}

// FileView is a read-only preview of a workspace file.
type FileView struct {
	Path      string         `json:"path"`
	Text      string         `json:"text"`
	Size      int64          `json:"size"`
	Truncated bool           `json:"truncated"`
	Binary    bool           `json:"binary"`
	Kind      string         `json:"kind,omitempty"`
	MIMEType  string         `json:"mime,omitempty"`
	DataURL   string         `json:"dataUrl,omitempty"`
	Entries   []ArchiveEntry `json:"entries,omitempty"`
	// Notice is a machine-readable message that replaces Text in the UI.
	Notice string `json:"notice,omitempty"`
}

// List returns up to limit workspace-relative files.
func (s *Service) List(workspace string, limit int) ([]Hit, error) {
	if limit <= 0 || limit > 500 {
		limit = 300
	}
	abs, _, err := resolveWorkspace(workspace)
	if err != nil {
		return nil, err
	}
	files, err := s.list(abs)
	if err != nil {
		return nil, err
	}
	if len(files) > limit {
		files = files[:limit]
	}
	out := make([]Hit, len(files))
	for i, path := range files {
		out[i] = Hit{Path: path, Name: filepath.Base(path)}
	}
	return out, nil
}

// resolveFile checks that rel names a regular file inside the workspace.
func resolveFile(workspace, rel string) (root, clean, full string, info os.FileInfo, err error) {
	abs, root, err := resolveWorkspace(workspace)
	if err != nil {
		return "", "", "", nil, err
	}
	if rel == "" || filepath.IsAbs(rel) {
		return "", "", "", nil, errors.New("invalid path")
	}
	clean = filepath.Clean(rel)
	if clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", "", "", nil, errors.New("path escapes the workspace")
	}
	full, err = filepath.EvalSymlinks(filepath.Join(abs, clean))
	if err != nil {
		return "", "", "", nil, errors.New("file not found")
	}
	if !within(root, full) {
		return "", "", "", nil, errors.New("path escapes the workspace")
	}
	info, err = os.Stat(full)
	if err != nil || info.IsDir() {
		return "", "", "", nil, errors.New("file not found")
	}
	if !info.Mode().IsRegular() {
		return "", "", "", nil, errors.New("not a regular file")
	}
	return root, clean, full, info, nil
}

// openResolvedFile opens a validated file inside root without following a
// replacement symlink that escapes the workspace, and verifies that the opened
// descriptor is a regular file.
func openResolvedFile(root, full string) (*os.File, os.FileInfo, error) {
	rel, err := filepath.Rel(root, full)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return nil, nil, errors.New("path escapes the workspace")
	}
	dir, err := os.OpenRoot(root)
	if err != nil {
		return nil, nil, err
	}
	defer dir.Close()
	f, err := dir.Open(rel)
	if err != nil {
		return nil, nil, err
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, nil, err
	}
	if !info.Mode().IsRegular() {
		_ = f.Close()
		return nil, nil, errors.New("not a regular file")
	}
	return f, info, nil
}

// Read returns a UTF-8 preview, refusing paths outside the workspace.
func (s *Service) Read(workspace, rel string, maxBytes int) (FileView, error) {
	root, clean, full, _, err := resolveFile(workspace, rel)
	if err != nil {
		return FileView{}, err
	}
	if maxBytes <= 0 || maxBytes > 2<<20 {
		maxBytes = 512 << 10
	}
	f, info, err := openResolvedFile(root, full)
	if err != nil {
		return FileView{}, err
	}
	defer f.Close()
	view := FileView{Path: clean, Size: info.Size()}
	if info.Size() > int64(maxBytes) {
		view.Truncated = true
	}
	buf := make([]byte, maxBytes)
	n, err := io.ReadFull(f, buf)
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return FileView{}, err
	}
	data := buf[:n]
	if bytes.IndexByte(data, 0) >= 0 {
		view.Binary = true
		return view, nil
	}
	view.Text = string(data)
	return view, nil
}

// within reports whether target is root or below it. Both must be resolved.
func within(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	return rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)))
}
