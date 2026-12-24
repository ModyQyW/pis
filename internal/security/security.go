// Package security scans a workspace for common vulnerability patterns, keeps
// the findings for each workspace, and exports them as JSON, SARIF, or
// Markdown. It is a local pattern check, not a dependency or binary audit.
package security

import (
	"bufio"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"
)

// Finding is one tracked issue.
type Finding struct {
	ID        string    `json:"id"`
	Rule      string    `json:"rule"`
	Severity  string    `json:"severity"`
	Title     string    `json:"title"`
	Message   string    `json:"message"`
	File      string    `json:"file"`
	Line      int       `json:"line"`
	Excerpt   string    `json:"excerpt,omitempty"`
	Status    string    `json:"status"`
	FirstSeen time.Time `json:"firstSeen"`
	LastSeen  time.Time `json:"lastSeen"`
}

// ScanResult is the state after one scan.
type ScanResult struct {
	Workspace string    `json:"workspace"`
	Scope     string    `json:"scope"`
	ScannedAt time.Time `json:"scannedAt"`
	Files     int       `json:"files"`
	Findings  []Finding `json:"findings"`
	Open      int       `json:"open"`
	Dismissed int       `json:"dismissed"`
	Truncated bool      `json:"truncated,omitempty"`
}

type rule struct {
	id       string
	severity string
	title    string
	message  string
	re       *regexp.Regexp
	secret   bool
}

var rules = []rule{
	{
		id: "private-key", severity: "high", title: "Private key block",
		message: "A private key block is committed in the workspace.",
		re:      regexp.MustCompile(`-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----`),
		secret:  true,
	},
	{
		id: "aws-access-key", severity: "high", title: "AWS access key",
		message: "An AWS access key id appears in the file.",
		re:      regexp.MustCompile(`AKIA[0-9A-Z]{16}`),
		secret:  true,
	},
	{
		id: "github-token", severity: "high", title: "GitHub token",
		message: "A GitHub token appears in the file.",
		re:      regexp.MustCompile(`gh[pousr]_[A-Za-z0-9]{20,}`),
		secret:  true,
	},
	{
		id: "api-key", severity: "high", title: "API key",
		message: "A value that looks like an API key appears in the file.",
		re:      regexp.MustCompile(`sk-[A-Za-z0-9_-]{16,}`),
		secret:  true,
	},
	{
		id: "hardcoded-secret", severity: "high", title: "Hardcoded credential",
		message: "A credential is assigned a literal value.",
		re:      regexp.MustCompile(`(?i)\b(?:password|passwd|api[_-]?key|secret|token)\b\s*[:=]\s*["'][^"']{8,}["']`),
		secret:  true,
	},
	{
		id: "shell-eval", severity: "medium", title: "Dynamic code execution",
		message: "Dynamic evaluation can run untrusted text as code.",
		re:      regexp.MustCompile(`\b(?:eval|new Function)\s*\(`),
	},
	{
		id: "shell-true", severity: "medium", title: "Shell command execution",
		message: "A subprocess runs through a shell and can expand metacharacters.",
		re:      regexp.MustCompile(`\b(?:shell\s*=\s*True|os\.system\s*\(|child_process\.exec\s*\()`),
	},
	{
		id: "raw-html", severity: "medium", title: "Unsanitized HTML sink",
		message: "Rendering raw HTML can introduce cross-site scripting when input is not trusted.",
		re:      regexp.MustCompile(`dangerouslySetInnerHTML|innerHTML\s*=`),
	},
}

var skipDirs = map[string]bool{
	".git": true, "node_modules": true, "dist": true, "build": true, "vendor": true,
	"coverage": true, ".next": true, ".cache": true, "out": true, ".venv": true,
	"target": true, "resources": true,
}

const (
	maxScanFiles    = 5000
	maxScanFileSize = 1 << 20
	maxLineLen      = 4096
	maxFindings     = 500
)

// Service owns the findings file.
type Service struct {
	path     string
	metaPath string
	mu       sync.Mutex

	loaded   bool
	findings map[string][]Finding
	// lastMeta keeps the most recent scan metadata in memory so dismissing a
	// finding keeps the file count, scope, timestamp, and truncation flag.
	lastMeta map[string]ScanResult
}

// New creates a service that stores findings under dataDir.
func New(dataDir string) *Service {
	return &Service{
		path:     filepath.Join(dataDir, "security-findings.json"),
		metaPath: filepath.Join(dataDir, "security-scan-meta.json"),
		findings: map[string][]Finding{},
		lastMeta: map[string]ScanResult{},
	}
}

func (s *Service) loadLocked() {
	if s.loaded {
		return
	}
	s.loaded = true
	data, err := os.ReadFile(s.path)
	if err != nil {
		return
	}
	var list map[string][]Finding
	if json.Unmarshal(data, &list) == nil && list != nil {
		s.findings = list
	}
	if meta, err := os.ReadFile(s.metaPath); err == nil {
		var saved map[string]ScanResult
		if json.Unmarshal(meta, &saved) == nil && saved != nil {
			s.lastMeta = saved
		}
	}
}

func (s *Service) saveMetaLocked() error {
	if s.metaPath == "" {
		return nil
	}
	data, err := json.MarshalIndent(s.lastMeta, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	dir := filepath.Dir(s.metaPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".security-meta-*.json")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(name, s.metaPath)
}

func (s *Service) saveLocked() error {
	data, err := json.MarshalIndent(s.findings, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	dir := filepath.Dir(s.path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".security-*.json")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(name, s.path)
}

func canonicalWorkspace(workspace string) (string, error) {
	workspace = strings.TrimSpace(workspace)
	if workspace == "" {
		return "", errors.New("empty workspace")
	}
	abs, err := filepath.Abs(workspace)
	if err != nil {
		return "", err
	}
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		abs = resolved
	}
	info, err := os.Stat(abs)
	if err != nil || !info.IsDir() {
		return "", errors.New("workspace is not a directory")
	}
	return abs, nil
}

func resolveScope(workspace, scope string) (string, string, error) {
	scope = strings.TrimSpace(scope)
	if scope == "" || scope == "." {
		return workspace, "", nil
	}
	clean := filepath.Clean(scope)
	if filepath.IsAbs(clean) {
		rel, err := filepath.Rel(workspace, clean)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return "", "", errors.New("scope is outside the workspace")
		}
		clean = rel
	}
	if clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", "", errors.New("scope is outside the workspace")
	}
	target := filepath.Join(workspace, clean)
	real := target
	if resolved, err := filepath.EvalSymlinks(target); err == nil {
		real = resolved
	}
	rel, err := filepath.Rel(workspace, real)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", "", errors.New("scope is outside the workspace")
	}
	if info, err := os.Stat(target); err != nil || (!info.IsDir() && !info.Mode().IsRegular()) {
		return "", "", errors.New("scope is not a file or directory")
	}
	return target, filepath.ToSlash(clean), nil
}

func skipLineSecret(line string) bool {
	low := strings.ToLower(line)
	for _, marker := range []string{
		"process.env", "os.getenv", "os.environ", "getenv(", "getenv \"",
		"${", "$(", "example", "placeholder", "your_", "your-", "redacted",
		"dummy", "changeme", "xxxx", "<", ">",
	} {
		if strings.Contains(low, marker) {
			return true
		}
	}
	if strings.Contains(line, "os.Getenv") || strings.Contains(line, "os.LookupEnv") {
		return true
	}
	return false
}

var (
	authHeaderSecretRE = regexp.MustCompile(`(?i)(\b(?:bearer|basic|token)\s+)[A-Za-z0-9._~+/=-]{8,}`)
	urlCredsSecretRE   = regexp.MustCompile(`(https?://)[^/\s:@]+:[^/\s@]+@`)
)

func maskSecret(line string) string {
	for _, r := range rules {
		if r.secret {
			line = r.re.ReplaceAllString(line, "[REDACTED]")
		}
	}
	line = authHeaderSecretRE.ReplaceAllString(line, "${1}[REDACTED]")
	line = urlCredsSecretRE.ReplaceAllString(line, "${1}[REDACTED]@")
	return line
}

func findingID(workspace, ruleID, file string, line int, text string) string {
	sum := sha1.Sum([]byte(workspace + "\x00" + ruleID + "\x00" + file + "\x00" + fmt.Sprint(line) + "\x00" + text))
	return hex.EncodeToString(sum[:8])
}

func scanFile(workspace, path string, rel string, now time.Time, out *[]Finding) {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxScanFileSize {
		return
	}
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	stat, err := f.Stat()
	if err != nil || !stat.Mode().IsRegular() || stat.Size() > maxScanFileSize {
		return
	}
	reader := bufio.NewReaderSize(f, 64*1024)
	lineNo := 0
	for {
		raw, err := reader.ReadString('\n')
		if len(raw) > 0 {
			lineNo++
			line := strings.TrimRight(raw, "\r\n")
			if len(line) > maxLineLen {
				line = line[:maxLineLen]
			}
			if strings.IndexByte(line, 0) >= 0 {
				return
			}
			for _, r := range rules {
				if len(*out) >= maxFindings {
					return
				}
				if !r.re.MatchString(line) {
					continue
				}
				if r.id == "hardcoded-secret" && skipLineSecret(line) {
					continue
				}
				excerpt := strings.TrimSpace(maskSecret(line))
				if len(excerpt) > 200 {
					excerpt = excerpt[:200] + "…"
				}
				*out = append(*out, Finding{
					ID:        findingID(workspace, r.id, rel, lineNo, line),
					Rule:      r.id,
					Severity:  r.severity,
					Title:     r.title,
					Message:   r.message,
					File:      filepath.ToSlash(rel),
					Line:      lineNo,
					Excerpt:   excerpt,
					Status:    "open",
					FirstSeen: now,
					LastSeen:  now,
				})
			}
		}
		if err != nil {
			return
		}
	}
}

// Scan checks a workspace folder or one file inside it.
func (s *Service) Scan(workspace, scope string) (ScanResult, error) {
	abs, err := canonicalWorkspace(workspace)
	if err != nil {
		return ScanResult{}, err
	}
	target, cleanScope, err := resolveScope(abs, scope)
	if err != nil {
		return ScanResult{}, err
	}
	now := time.Now().UTC()
	found := []Finding{}
	files := 0
	truncated := false
	walkErr := filepath.WalkDir(target, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if path != target && (skipDirs[d.Name()] || strings.HasPrefix(d.Name(), ".") && d.Name() != ".github") {
				return filepath.SkipDir
			}
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		if files >= maxScanFiles {
			truncated = true
			return filepath.SkipAll
		}
		real := path
		if resolved, err := filepath.EvalSymlinks(path); err == nil {
			real = resolved
		}
		rel, err := filepath.Rel(abs, path)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return nil
		}
		if !strings.HasPrefix(real, abs+string(filepath.Separator)) && real != abs {
			return nil
		}
		files++
		before := len(found)
		scanFile(abs, path, rel, now, &found)
		if len(found) == before {
			return nil
		}
		if len(found) >= maxFindings {
			truncated = true
			return filepath.SkipAll
		}
		return nil
	})
	if walkErr != nil && !errors.Is(walkErr, filepath.SkipAll) {
		return ScanResult{}, walkErr
	}

	s.mu.Lock()
	s.loadLocked()
	previous := map[string]Finding{}
	for _, f := range s.findings[abs] {
		previous[f.ID] = f
	}
	merged := make([]Finding, 0, len(s.findings[abs])+len(found))
	seen := map[string]bool{}
	scopePrefix := cleanScope
	if scopePrefix != "" && scopePrefix != "." {
		scopePrefix = strings.TrimSuffix(scopePrefix, "/") + "/"
	}
	inScope := func(f Finding) bool {
		if cleanScope == "" || cleanScope == "." {
			return true
		}
		if info, err := os.Stat(target); err == nil && !info.IsDir() {
			return f.File == cleanScope
		}
		return f.File == strings.TrimSuffix(cleanScope, "/") || strings.HasPrefix(f.File, scopePrefix)
	}
	for _, old := range s.findings[abs] {
		if inScope(old) && old.Rule != "model" {
			continue
		}
		if !seen[old.ID] {
			seen[old.ID] = true
			merged = append(merged, old)
		}
	}
	for _, f := range found {
		if prev, ok := previous[f.ID]; ok {
			f.FirstSeen = prev.FirstSeen
			f.Status = prev.Status
		}
		if !seen[f.ID] {
			seen[f.ID] = true
			merged = append(merged, f)
		}
	}
	sortFindings(merged)
	s.findings[abs] = merged
	if err := s.saveLocked(); err != nil {
		s.mu.Unlock()
		return ScanResult{}, err
	}
	result := makeResult(abs, cleanScope, now, files, merged)
	result.Truncated = truncated
	s.lastMeta[abs] = ScanResult{
		Workspace: abs,
		Scope:     cleanScope,
		ScannedAt: now,
		Files:     files,
		Truncated: truncated,
	}
	if err := s.saveMetaLocked(); err != nil {
		s.mu.Unlock()
		return ScanResult{}, err
	}
	s.mu.Unlock()
	return result, nil
}

func sortFindings(list []Finding) {
	rank := func(severity string) int {
		switch severity {
		case "high":
			return 0
		case "medium":
			return 1
		default:
			return 2
		}
	}
	sort.SliceStable(list, func(i, j int) bool {
		if rank(list[i].Severity) != rank(list[j].Severity) {
			return rank(list[i].Severity) < rank(list[j].Severity)
		}
		if list[i].File != list[j].File {
			return list[i].File < list[j].File
		}
		if list[i].Line != list[j].Line {
			return list[i].Line < list[j].Line
		}
		return list[i].Rule < list[j].Rule
	})
}

func makeResult(workspace, scope string, at time.Time, files int, list []Finding) ScanResult {
	out := ScanResult{
		Workspace: workspace,
		Scope:     scope,
		ScannedAt: at,
		Files:     files,
		Findings:  append([]Finding{}, list...),
	}
	for _, f := range list {
		if f.Status == "dismissed" {
			out.Dismissed++
		} else {
			out.Open++
		}
	}
	return out
}

// Findings returns the tracked findings for a workspace.
func (s *Service) Findings(workspace string) (ScanResult, error) {
	abs, err := canonicalWorkspace(workspace)
	if err != nil {
		return ScanResult{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.loadLocked()
	meta := s.lastMeta[abs]
	result := makeResult(abs, meta.Scope, meta.ScannedAt, meta.Files, s.findings[abs])
	result.Truncated = meta.Truncated
	return result, nil
}

// Dismiss marks one finding as dismissed and saves the change.
func (s *Service) Dismiss(workspace, id string) (ScanResult, error) {
	abs, err := canonicalWorkspace(workspace)
	if err != nil {
		return ScanResult{}, err
	}
	if strings.TrimSpace(id) == "" {
		return ScanResult{}, errors.New("empty finding id")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.loadLocked()
	found := false
	list := s.findings[abs]
	for i := range list {
		if list[i].ID == id {
			list[i].Status = "dismissed"
			found = true
			break
		}
	}
	if !found {
		return ScanResult{}, errors.New("finding not found")
	}
	s.findings[abs] = list
	if err := s.saveLocked(); err != nil {
		return ScanResult{}, err
	}
	meta := s.lastMeta[abs]
	result := makeResult(abs, meta.Scope, meta.ScannedAt, meta.Files, list)
	result.Truncated = meta.Truncated
	return result, nil
}

// IngestModelFindings replaces the open model findings in scope with a new
// list. It keeps pattern findings and dismissed model findings.
func (s *Service) IngestModelFindings(workspace, scope string, found []Finding) (ScanResult, error) {
	abs, err := canonicalWorkspace(workspace)
	if err != nil {
		return ScanResult{}, err
	}
	_, cleanScope, err := resolveScope(abs, scope)
	if err != nil {
		return ScanResult{}, err
	}
	now := time.Now().UTC()
	scopePrefix := strings.TrimSuffix(filepath.ToSlash(cleanScope), "/") + "/"
	inScope := func(file string) bool {
		if cleanScope == "" || cleanScope == "." {
			return true
		}
		clean := filepath.ToSlash(filepath.Clean(cleanScope))
		return file == clean || strings.HasPrefix(file, scopePrefix)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.loadLocked()
	previous := map[string]Finding{}
	for _, f := range s.findings[abs] {
		previous[f.ID] = f
	}
	merged := make([]Finding, 0, len(s.findings[abs])+len(found))
	seen := map[string]bool{}
	for _, old := range s.findings[abs] {
		if old.Rule == "model" && inScope(old.File) && old.Status != "dismissed" {
			continue
		}
		if !seen[old.ID] {
			seen[old.ID] = true
			merged = append(merged, old)
		}
	}
	for _, f := range found {
		if strings.TrimSpace(f.File) == "" || strings.TrimSpace(f.Title) == "" || f.Line < 1 {
			continue
		}
		if !inScope(f.File) {
			continue
		}
		if f.Rule == "" {
			f.Rule = "model"
		}
		if f.ID == "" {
			f.ID = findingID(abs, f.Rule, f.File, f.Line, f.Message)
		}
		if prev, ok := previous[f.ID]; ok {
			f.FirstSeen = prev.FirstSeen
			f.Status = prev.Status
		}
		if f.Status == "" {
			f.Status = "open"
		}
		if f.FirstSeen.IsZero() {
			f.FirstSeen = now
		}
		f.LastSeen = now
		if seen[f.ID] {
			continue
		}
		if len(merged) >= maxFindings {
			break
		}
		seen[f.ID] = true
		merged = append(merged, f)
	}
	sortFindings(merged)
	s.findings[abs] = merged
	if err := s.saveLocked(); err != nil {
		return ScanResult{}, err
	}
	meta := s.lastMeta[abs]
	meta.Workspace = abs
	meta.Scope = cleanScope
	meta.ScannedAt = now
	s.lastMeta[abs] = meta
	if err := s.saveMetaLocked(); err != nil {
		return ScanResult{}, err
	}
	result := makeResult(abs, cleanScope, now, meta.Files, merged)
	result.Truncated = meta.Truncated
	return result, nil
}

// Export writes the tracked findings to the destination chosen in a save
// dialog. Format is json, sarif, or markdown.
func (s *Service) Export(workspace, format string) (string, error) {
	format = normalizeFormat(format)
	abs, err := canonicalWorkspace(workspace)
	if err != nil {
		return "", err
	}
	ext := map[string]string{"json": "json", "sarif": "sarif.json", "markdown": "md"}[format]
	dest, err := mygo.Dialog.Save(mygo.SaveDialogOptions{
		Title:       "Export security findings",
		DefaultPath: filepath.Base(abs) + "-security." + ext,
		Filters:     []mygo.FileFilter{{Name: "Security report", Extensions: []string{ext}}},
	})
	if err != nil || dest == "" {
		return "", err
	}
	if err := s.ExportTo(workspace, format, dest); err != nil {
		return "", err
	}
	return dest, nil
}

// ExportTo writes a report to an explicit path.
func (s *Service) ExportTo(workspace, format, dest string) error {
	format = normalizeFormat(format)
	if strings.TrimSpace(dest) == "" {
		return errors.New("empty destination")
	}
	abs, err := canonicalWorkspace(workspace)
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.loadLocked()
	list := append([]Finding{}, s.findings[abs]...)
	s.mu.Unlock()
	var data []byte
	switch format {
	case "json":
		payload := map[string]any{
			"workspace":  abs,
			"exportedAt": time.Now().UTC().Format(time.RFC3339),
			"findings":   list,
		}
		data, err = json.MarshalIndent(payload, "", "  ")
		if err != nil {
			return err
		}
		data = append(data, '\n')
	case "sarif":
		data, err = json.MarshalIndent(sarifReport(list), "", "  ")
		if err != nil {
			return err
		}
		data = append(data, '\n')
	default:
		data = []byte(markdownReport(abs, list))
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o700); err != nil {
		return err
	}
	return os.WriteFile(dest, data, 0o600)
}

func normalizeFormat(format string) string {
	switch strings.ToLower(strings.TrimSpace(format)) {
	case "sarif":
		return "sarif"
	case "markdown", "md":
		return "markdown"
	default:
		return "json"
	}
}

func sarifReport(list []Finding) map[string]any {
	ruleList := []any{}
	index := map[string]int{}
	for _, r := range rules {
		index[r.id] = len(ruleList)
		ruleList = append(ruleList, map[string]any{
			"id":               r.id,
			"name":             r.title,
			"shortDescription": map[string]any{"text": r.message},
			"properties":       map[string]any{"severity": r.severity},
		})
	}
	hasModel := false
	for _, f := range list {
		if f.Rule == "model" {
			hasModel = true
			break
		}
	}
	if hasModel {
		index["model"] = len(ruleList)
		ruleList = append(ruleList, map[string]any{
			"id":               "model",
			"name":             "Model security review",
			"shortDescription": map[string]any{"text": "A finding reported by the review model."},
			"properties":       map[string]any{"severity": "medium"},
		})
	}
	results := []any{}
	for _, f := range list {
		if f.Status == "dismissed" {
			continue
		}
		results = append(results, map[string]any{
			"ruleId":    f.Rule,
			"ruleIndex": index[f.Rule],
			"level":     map[string]string{"high": "error", "medium": "warning", "low": "note"}[f.Severity],
			"message":   map[string]any{"text": f.Message},
			"locations": []any{map[string]any{
				"physicalLocation": map[string]any{
					"artifactLocation": map[string]any{"uri": f.File},
					"region":           map[string]any{"startLine": f.Line},
				},
			}},
		})
	}
	return map[string]any{
		"$schema": "https://json.schemastore.org/sarif-2.1.0.json",
		"version": "2.1.0",
		"runs": []any{map[string]any{
			"tool": map[string]any{"driver": map[string]any{
				"name":  "PiS security scan",
				"rules": ruleList,
			}},
			"results": results,
		}},
	}
}

func markdownReport(workspace string, list []Finding) string {
	var b strings.Builder
	b.WriteString("# Security scan findings\n\n")
	b.WriteString("Workspace: `" + workspace + "`\n\n")
	b.WriteString("| Severity | Status | Location | Rule | Message |\n")
	b.WriteString("| --- | --- | --- | --- | --- |\n")
	for _, f := range list {
		fmt.Fprintf(&b, "| %s | %s | %s:%d | %s | %s |\n",
			f.Severity, f.Status, f.File, f.Line, f.Rule, strings.ReplaceAll(f.Message, "|", "\\|"))
	}
	return b.String()
}
