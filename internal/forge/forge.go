// Package forge drives the GitHub CLI (gh) and the GitLab CLI (glab) for
// pull requests, merge requests, and issues: detection, listing, viewing,
// checks, diff, checkout, creation, and edits. It shells out to the installed
// CLIs and stores no credentials.
package forge

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const commandTimeout = 30 * time.Second

const (
	defaultLimit = 20
	maxLimit     = 100
)

const (
	ghPRListFields    = "number,title,state,author,headRefName,baseRefName,url,isDraft,updatedAt"
	ghIssueListFields = "number,title,state,author,url,updatedAt"
	ghPRViewFields    = ghPRListFields + ",body"
	ghIssueViewFields = ghIssueListFields + ",body"
	ghCheckFields     = "name,state,link,description"
)

// Tool describes an installed forge CLI and its authentication state.
type Tool struct {
	Name          string `json:"name"` // gh or glab
	Path          string `json:"path,omitempty"`
	Version       string `json:"version,omitempty"`
	Authenticated bool   `json:"authenticated"`
	Error         string `json:"error,omitempty"`
}

// Check is one CI check on a pull or merge request.
type Check struct {
	Name        string `json:"name"`
	State       string `json:"state"`
	Link        string `json:"link,omitempty"`
	Description string `json:"description,omitempty"`
}

// Item is one pull request, merge request, or issue.
type Item struct {
	Kind      string  `json:"kind"` // "pr" or "issue"
	Number    int     `json:"number"`
	Title     string  `json:"title"`
	State     string  `json:"state"`
	Author    string  `json:"author,omitempty"`
	Branch    string  `json:"branch,omitempty"`
	Base      string  `json:"base,omitempty"`
	URL       string  `json:"url,omitempty"`
	Body      string  `json:"body,omitempty"`
	Draft     bool    `json:"draft,omitempty"`
	UpdatedAt string  `json:"updatedAt,omitempty"`
	Checks    []Check `json:"checks,omitempty"`
}

// CreateRequest is the input for creating a pull or merge request.
type CreateRequest struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Base  string `json:"base,omitempty"`
	Head  string `json:"head,omitempty"`
	Draft bool   `json:"draft,omitempty"`
}

// Service drives the gh and glab CLIs.
type Service struct{}

// New creates a forge service.
func New() *Service { return &Service{} }

// Detect reports whether gh and glab are installed, their versions, and their
// authentication state. It does not require workspace to exist.
func (s *Service) Detect(ctx context.Context, workspace string) []Tool {
	dir := ""
	if info, err := os.Stat(workspace); err == nil && info.IsDir() {
		if abs, err := filepath.Abs(workspace); err == nil {
			dir = abs
		}
	}
	tools := make([]Tool, 0, 2)
	for _, name := range []string{"gh", "glab"} {
		tool := Tool{Name: name}
		path, err := exec.LookPath(name)
		if err != nil {
			tool.Error = "not found in PATH"
			tools = append(tools, tool)
			continue
		}
		tool.Path = path
		stdout, stderr, err := runTool(ctx, dir, name, "--version")
		if err != nil {
			tool.Error = errorLine(stderr, err)
		} else if line := firstLine(stdout); line != "" {
			tool.Version = line
		}
		_, stderr, err = runTool(ctx, dir, name, "auth", "status")
		if err != nil {
			tool.Error = errorLine(stderr, err)
		} else {
			tool.Authenticated = true
		}
		tools = append(tools, tool)
	}
	return tools
}

// List returns pull requests or issues for the workspace. kind is "pr" or
// "issue"; state is "open", "closed", or "all", and any other value means
// "open". Limit defaults to 20 and is capped at 100.
func (s *Service) List(ctx context.Context, workspace, tool, kind, state string, limit int) ([]Item, error) {
	dir, err := prepare(workspace, tool, kind)
	if err != nil {
		return nil, err
	}
	return listAt(ctx, dir, tool, kind, normalizeState(state), normalizeLimit(limit))
}

// View returns one pull request or issue.
func (s *Service) View(ctx context.Context, workspace, tool, kind string, number int) (Item, error) {
	dir, err := prepare(workspace, tool, kind)
	if err != nil {
		return Item{}, err
	}
	return viewAt(ctx, dir, tool, kind, number)
}

// Checks returns the CI checks of a pull or merge request. For glab it reads
// the head pipeline reported by "mr view" and is best-effort: a project that
// does not report jobs yields an empty slice.
func (s *Service) Checks(ctx context.Context, workspace, tool string, number int) ([]Check, error) {
	dir, err := prepareTool(workspace, tool)
	if err != nil {
		return nil, err
	}
	if tool == "gh" {
		out, stderr, err := runTool(ctx, dir, tool, "pr", "checks", strconv.Itoa(number), "--json", ghCheckFields)
		if err != nil {
			return nil, commandError(tool, stderr, err)
		}
		checks := make([]Check, 0)
		if err := json.Unmarshal([]byte(out), &checks); err != nil {
			return nil, fmt.Errorf("%s pr checks: decode output: %w", tool, err)
		}
		return checks, nil
	}
	out, stderr, err := runTool(ctx, dir, tool, "mr", "view", strconv.Itoa(number), "--output", "json")
	if err != nil {
		return nil, commandError(tool, stderr, err)
	}
	var raw rawItem
	if err := json.Unmarshal([]byte(out), &raw); err != nil {
		return nil, fmt.Errorf("%s mr view: decode output: %w", tool, err)
	}
	checks := make([]Check, 0)
	if raw.HeadPipeline != nil {
		for _, job := range raw.HeadPipeline.Jobs {
			checks = append(checks, Check{Name: job.Name, State: job.Status, Link: job.WebURL, Description: job.Description})
		}
	}
	return checks, nil
}

// Diff returns the unified diff of a pull or merge request.
func (s *Service) Diff(ctx context.Context, workspace, tool string, number int) (string, error) {
	dir, err := prepareTool(workspace, tool)
	if err != nil {
		return "", err
	}
	out, stderr, err := runTool(ctx, dir, tool, prSub(tool), "diff", strconv.Itoa(number))
	if err != nil {
		return "", commandError(tool, stderr, err)
	}
	return out, nil
}

// Checkout checks out a pull or merge request branch in the workspace.
func (s *Service) Checkout(ctx context.Context, workspace, tool string, number int) error {
	dir, err := prepareTool(workspace, tool)
	if err != nil {
		return err
	}
	_, stderr, err := runTool(ctx, dir, tool, prSub(tool), "checkout", strconv.Itoa(number))
	if err != nil {
		return commandError(tool, stderr, err)
	}
	return nil
}

// Create opens a pull or merge request and returns it. Title is required. The
// item is read back from the URL printed by the CLI; when that fails, the
// newest matching title is used, and otherwise a minimal item with state OPEN
// is returned.
func (s *Service) Create(ctx context.Context, workspace, tool string, req CreateRequest) (Item, error) {
	dir, err := prepareTool(workspace, tool)
	if err != nil {
		return Item{}, err
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		return Item{}, errors.New("title is required")
	}
	var args []string
	if tool == "gh" {
		args = []string{"pr", "create", "--title", title, "--body", req.Body}
		if req.Base != "" {
			args = append(args, "--base", req.Base)
		}
		if req.Head != "" {
			args = append(args, "--head", req.Head)
		}
		if req.Draft {
			args = append(args, "--draft")
		}
	} else {
		args = []string{"mr", "create", "--title", title, "--description", req.Body}
		if req.Base != "" {
			args = append(args, "--target-branch", req.Base)
		}
		if req.Head != "" {
			args = append(args, "--source-branch", req.Head)
		}
		if req.Draft {
			args = append(args, "--draft")
		}
	}
	out, stderr, err := runTool(ctx, dir, tool, args...)
	if err != nil {
		return Item{}, commandError(tool, stderr, err)
	}
	url := firstURL(out)
	if number := numberFromURL(url); number > 0 {
		if item, err := viewAt(ctx, dir, tool, "pr", number); err == nil {
			return item, nil
		}
	}
	if items, err := listAt(ctx, dir, tool, "pr", "all", maxLimit); err == nil {
		for _, item := range items {
			if item.Title == title {
				return item, nil
			}
		}
	}
	return Item{
		Kind:   "pr",
		Title:  title,
		State:  "OPEN",
		Base:   req.Base,
		Branch: req.Head,
		URL:    url,
		Draft:  req.Draft,
	}, nil
}

// Update edits the title or body of a pull or merge request. At least one of
// title and body must be non-nil.
func (s *Service) Update(ctx context.Context, workspace, tool string, number int, title, body *string) error {
	dir, err := prepareTool(workspace, tool)
	if err != nil {
		return err
	}
	if title == nil && body == nil {
		return errors.New("nothing to update")
	}
	var args []string
	if tool == "gh" {
		args = []string{"pr", "edit", strconv.Itoa(number)}
		if title != nil {
			args = append(args, "--title", *title)
		}
		if body != nil {
			args = append(args, "--body", *body)
		}
	} else {
		args = []string{"mr", "update", strconv.Itoa(number)}
		if title != nil {
			args = append(args, "--title", *title)
		}
		if body != nil {
			args = append(args, "--description", *body)
		}
	}
	_, stderr, err := runTool(ctx, dir, tool, args...)
	if err != nil {
		return commandError(tool, stderr, err)
	}
	return nil
}

func listAt(ctx context.Context, dir, tool, kind, state string, limit int) ([]Item, error) {
	var args []string
	if tool == "gh" {
		args = []string{prSubForKind(tool, kind), "list", "--json", ghListFields(kind), "--limit", strconv.Itoa(limit), "--state", state}
	} else {
		args = []string{prSubForKind(tool, kind), "list", "--output", "json", "--per-page", strconv.Itoa(limit), "--state", glabState(state)}
	}
	out, stderr, err := runTool(ctx, dir, tool, args...)
	if err != nil {
		return nil, commandError(tool, stderr, err)
	}
	return decodeItems(out, tool, kind)
}

func viewAt(ctx context.Context, dir, tool, kind string, number int) (Item, error) {
	var args []string
	if tool == "gh" {
		args = []string{prSubForKind(tool, kind), "view", strconv.Itoa(number), "--json", ghViewFields(kind)}
	} else {
		args = []string{prSubForKind(tool, kind), "view", strconv.Itoa(number), "--output", "json"}
	}
	out, stderr, err := runTool(ctx, dir, tool, args...)
	if err != nil {
		return Item{}, commandError(tool, stderr, err)
	}
	var raw rawItem
	if err := json.Unmarshal([]byte(out), &raw); err != nil {
		return Item{}, fmt.Errorf("%s %s view: decode output: %w", tool, kind, err)
	}
	return raw.normalize(tool, kind), nil
}

func decodeItems(out, tool, kind string) ([]Item, error) {
	var raws []rawItem
	if err := json.Unmarshal([]byte(out), &raws); err != nil {
		return nil, fmt.Errorf("%s %s list: decode output: %w", tool, kind, err)
	}
	items := make([]Item, 0, len(raws))
	for _, raw := range raws {
		items = append(items, raw.normalize(tool, kind))
	}
	return items, nil
}

// rawItem holds every field of the gh and glab JSON shapes. normalize maps it
// to Item for one tool.
type rawItem struct {
	Number       int          `json:"number"`
	IID          int          `json:"iid"`
	Title        string       `json:"title"`
	State        string       `json:"state"`
	Author       any          `json:"author"`
	HeadRefName  string       `json:"headRefName"`
	BaseRefName  string       `json:"baseRefName"`
	SourceBranch string       `json:"source_branch"`
	TargetBranch string       `json:"target_branch"`
	URL          string       `json:"url"`
	WebURL       string       `json:"web_url"`
	IsDraft      bool         `json:"isDraft"`
	Draft        bool         `json:"draft"`
	UpdatedAt    string       `json:"updatedAt"`
	UpdatedAtISO string       `json:"updated_at"`
	Body         string       `json:"body"`
	Description  string       `json:"description"`
	HeadPipeline *rawPipeline `json:"head_pipeline"`
}

type rawPipeline struct {
	Jobs []rawJob `json:"jobs"`
}

type rawJob struct {
	Name        string `json:"name"`
	Status      string `json:"status"`
	WebURL      string `json:"web_url"`
	Description string `json:"description"`
}

func (r rawItem) normalize(tool, kind string) Item {
	item := Item{
		Kind:   kind,
		Title:  r.Title,
		State:  r.State,
		Author: authorName(r.Author),
	}
	if tool == "gh" {
		item.Number = r.Number
		item.Branch = r.HeadRefName
		item.Base = r.BaseRefName
		item.URL = r.URL
		item.Body = r.Body
		item.Draft = r.IsDraft
		item.UpdatedAt = r.UpdatedAt
	} else {
		item.Number = r.IID
		item.Branch = r.SourceBranch
		item.Base = r.TargetBranch
		item.URL = r.WebURL
		item.Body = r.Description
		item.Draft = r.Draft
		item.UpdatedAt = r.UpdatedAtISO
	}
	return item
}

func authorName(value any) string {
	switch a := value.(type) {
	case string:
		return a
	case map[string]any:
		for _, key := range []string{"login", "username", "name"} {
			if name, ok := a[key].(string); ok {
				return name
			}
		}
	}
	return ""
}

func prepare(workspace, tool, kind string) (string, error) {
	if err := validateTool(tool); err != nil {
		return "", err
	}
	if kind != "pr" && kind != "issue" {
		return "", fmt.Errorf("unknown kind %q", kind)
	}
	return workspaceDir(workspace)
}

func prepareTool(workspace, tool string) (string, error) {
	if err := validateTool(tool); err != nil {
		return "", err
	}
	return workspaceDir(workspace)
}

func validateTool(tool string) error {
	if tool != "gh" && tool != "glab" {
		return fmt.Errorf("unknown forge tool %q", tool)
	}
	return nil
}

func workspaceDir(workspace string) (string, error) {
	if strings.TrimSpace(workspace) == "" {
		return "", errors.New("empty workspace")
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

// runTool runs one CLI command without a shell, with a 30 second timeout and
// prompts disabled. It returns stdout and trimmed stderr.
func runTool(ctx context.Context, dir, tool string, args ...string) (string, string, error) {
	cctx, cancel := context.WithTimeout(ctx, commandTimeout)
	defer cancel()
	cmd := exec.CommandContext(cctx, tool, args...)
	if dir != "" {
		cmd.Dir = dir
	}
	cmd.Env = commandEnv()
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	return stdout.String(), strings.TrimSpace(stderr.String()), err
}

// commandEnv returns the current environment with non-interactive CLI hints
// set. Existing values of those keys are replaced, not duplicated.
func commandEnv() []string {
	parent := os.Environ()
	env := make([]string, 0, len(parent)+3)
	for _, entry := range parent {
		switch {
		case strings.HasPrefix(entry, "GH_PROMPT_DISABLED="),
			strings.HasPrefix(entry, "NO_COLOR="),
			strings.HasPrefix(entry, "CLICOLOR="):
			continue
		}
		env = append(env, entry)
	}
	return append(env, "GH_PROMPT_DISABLED=1", "NO_COLOR=1", "CLICOLOR=0")
}

// commandError includes the tool name and its stderr, cut to 500 characters.
func commandError(tool, stderr string, err error) error {
	msg := strings.TrimSpace(stderr)
	if msg == "" {
		msg = err.Error()
	}
	if runes := []rune(msg); len(runes) > 500 {
		msg = string(runes[:500])
	}
	return fmt.Errorf("%s: %s", tool, msg)
}

func errorLine(stderr string, err error) string {
	msg := strings.TrimSpace(stderr)
	if msg == "" {
		msg = err.Error()
	}
	return firstLine(msg)
}

func firstLine(text string) string {
	if i := strings.IndexByte(text, '\n'); i >= 0 {
		text = text[:i]
	}
	return strings.TrimSpace(text)
}

func normalizeState(state string) string {
	switch strings.ToLower(strings.TrimSpace(state)) {
	case "closed":
		return "closed"
	case "all":
		return "all"
	default:
		return "open"
	}
}

func glabState(state string) string {
	if state == "open" {
		return "opened"
	}
	return state
}

func normalizeLimit(limit int) int {
	if limit <= 0 {
		return defaultLimit
	}
	if limit > maxLimit {
		return maxLimit
	}
	return limit
}

func prSub(tool string) string {
	if tool == "gh" {
		return "pr"
	}
	return "mr"
}

func prSubForKind(tool, kind string) string {
	if kind == "issue" {
		return "issue"
	}
	return prSub(tool)
}

func ghListFields(kind string) string {
	if kind == "issue" {
		return ghIssueListFields
	}
	return ghPRListFields
}

func ghViewFields(kind string) string {
	if kind == "issue" {
		return ghIssueViewFields
	}
	return ghPRViewFields
}

var (
	urlPattern    = regexp.MustCompile(`https?://[^\s<>"']+`)
	numberPattern = regexp.MustCompile(`/(\d+)/?$`)
)

func firstURL(text string) string {
	return urlPattern.FindString(text)
}

func numberFromURL(url string) int {
	match := numberPattern.FindStringSubmatch(strings.TrimSpace(url))
	if len(match) != 2 {
		return 0
	}
	number, err := strconv.Atoi(match[1])
	if err != nil {
		return 0
	}
	return number
}
