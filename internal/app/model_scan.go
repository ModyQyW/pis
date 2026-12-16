package app

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"regexp"
	"strings"

	"pis/internal/security"
)

var modelNoisePath = regexp.MustCompile(`(?i)(^|/)(node_modules|vendor|dist|build|coverage|snapshots?|__snapshots__)(/|$)|\.min\.(js|css)$|\.(snap|map)$`)

type modelFinding struct {
	Path     string `json:"path"`
	Line     int    `json:"line"`
	Severity string `json:"severity"`
	Title    string `json:"title"`
	Message  string `json:"message"`
}

const modelScanSystemPrompt = "You are a security reviewer. Reply with a JSON array only. " +
	"Each item has path, line, severity, title, and message. Severity is high, medium, or low."

const modelScanPrompt = "Review the diff from standard input for security vulnerabilities that the change introduces. " +
	"For each finding, give a workspace-relative path, a positive line number, severity (high, medium, or low), " +
	"a short title, and a one-sentence message with a fix. Ignore lock files, generated files, vendored code, " +
	"and speculative hardening. Reply with a JSON array. Use [] when there are no findings."

// modelSecurityFindings asks a review model to analyze the working diff and
// returns findings without saving them. The caller stores them through
// security.Service.IngestModelFindings.
func (s *Service) modelSecurityFindings(ctx context.Context, workspace, scope string) ([]security.Finding, error) {
	diff, err := workspaceReviewDiff(ctx, workspace)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(diff.Diff) == "" {
		return nil, errors.New("there are no changes to scan")
	}
	body := diff.Diff
	if len(body) > 160_000 {
		body = body[:160_000]
	}
	out, err := s.runHeadless(ctx, workspace, "review", modelScanSystemPrompt, modelScanPrompt, body)
	if err != nil {
		return nil, err
	}
	items, err := parseModelFindings(out)
	if err != nil {
		return nil, err
	}
	cleanScope := strings.TrimSpace(scope)
	if cleanScope != "" {
		if filepath.IsAbs(cleanScope) {
			rel, err := filepath.Rel(workspace, cleanScope)
			if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
				return nil, errors.New("scope is outside the workspace")
			}
			cleanScope = rel
		}
		cleanScope = filepath.ToSlash(filepath.Clean(cleanScope))
		if cleanScope == "." {
			cleanScope = ""
		}
		cleanScope = strings.TrimSuffix(cleanScope, "/")
		if cleanScope == ".." || strings.HasPrefix(cleanScope, "../") {
			return nil, errors.New("scope is outside the workspace")
		}
	}
	outFindings := make([]security.Finding, 0, len(items))
	for _, item := range items {
		file := filepath.ToSlash(item.Path)
		if file == "" || strings.HasPrefix(file, "/") || strings.Contains(file, "..") {
			continue
		}
		if cleanScope != "" && file != cleanScope && !strings.HasPrefix(file, cleanScope+"/") {
			continue
		}
		if modelNoisePath.MatchString(file) {
			continue
		}
		outFindings = append(outFindings, security.Finding{
			Rule:     "model",
			Severity: item.Severity,
			Title:    item.Title,
			Message:  item.Message,
			File:     file,
			Line:     item.Line,
			Status:   "open",
		})
		if len(outFindings) == 50 {
			break
		}
	}
	return outFindings, nil
}

func parseModelFindings(raw string) ([]modelFinding, error) {
	text := strings.TrimSpace(raw)
	text = commitFence.ReplaceAllString(text, "")
	text = strings.TrimSpace(text)
	start := strings.Index(text, "[")
	end := strings.LastIndex(text, "]")
	if start < 0 || end < start {
		return nil, errors.New("the model did not return a JSON array")
	}
	var items []modelFinding
	if err := json.Unmarshal([]byte(text[start:end+1]), &items); err != nil {
		return nil, errors.New("the model returned invalid finding JSON")
	}
	out := make([]modelFinding, 0, len(items))
	for _, item := range items {
		item.Path = strings.TrimSpace(item.Path)
		item.Title = strings.TrimSpace(item.Title)
		item.Message = strings.TrimSpace(item.Message)
		item.Severity = strings.ToLower(strings.TrimSpace(item.Severity))
		if item.Path == "" || item.Title == "" || item.Message == "" || item.Line < 1 {
			continue
		}
		if item.Severity != "high" && item.Severity != "medium" && item.Severity != "low" {
			item.Severity = "medium"
		}
		if len(item.Path) > 500 || len(item.Title) > 200 || len(item.Message) > 2000 {
			continue
		}
		out = append(out, item)
	}
	return out, nil
}
