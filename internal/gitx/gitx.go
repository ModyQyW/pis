// Package gitx manages the workspace's Git state for the changes panel:
// status, diff, numstat, staging, hunk discard, commits, one-path restore,
// and worktrees.
package gitx

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

// File is one changed path.
type File struct {
	Path      string `json:"path"`
	OldPath   string `json:"oldPath,omitempty"`
	Status    string `json:"status"` // M A D R C ?? U
	Staged    bool   `json:"staged"`
	Additions int    `json:"additions"`
	Deletions int    `json:"deletions"`
	Binary    bool   `json:"binary"`
}

// Status is the workspace's Git summary.
type Status struct {
	IsRepo   bool   `json:"isRepo"`
	Root     string `json:"root,omitempty"`
	Branch   string `json:"branch,omitempty"`
	Files    []File `json:"files"`
	Error    string `json:"error,omitempty"`
	Ahead    int    `json:"ahead"`
	Behind   int    `json:"behind"`
	Upstream string `json:"upstream,omitempty"`
}

// Service reads Git state.
type Service struct{}

// New creates a Git service.
func New() *Service { return &Service{} }

// Status returns the working tree summary for workspace.
func (s *Service) Status(ctx context.Context, workspace string) (Status, error) {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return Status{}, err
	}
	root, err := run(ctx, dir, "rev-parse", "--show-toplevel")
	if err != nil {
		return Status{IsRepo: false, Error: "not a git repository"}, nil
	}
	out := Status{IsRepo: true, Root: strings.TrimSpace(root), Files: []File{}}
	if branch, err := run(ctx, dir, "rev-parse", "--abbrev-ref", "HEAD"); err == nil {
		out.Branch = strings.TrimSpace(branch)
	}
	if upstream, err := run(ctx, dir, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"); err == nil {
		out.Upstream = strings.TrimSpace(upstream)
		if counts, err := run(ctx, dir, "rev-list", "--left-right", "--count", "@{upstream}...HEAD"); err == nil {
			fields := strings.Fields(counts)
			if len(fields) == 2 {
				out.Behind, _ = strconv.Atoi(fields[0])
				out.Ahead, _ = strconv.Atoi(fields[1])
			}
		}
	}
	statusOut, err := run(ctx, dir, "status", "--porcelain=v1", "--untracked-files=all", "-z")
	if err != nil {
		return out, fmt.Errorf("git status: %w", err)
	}
	out.Files = parseStatus(statusOut)
	adds := numstat(ctx, dir)
	for i := range out.Files {
		f := &out.Files[i]
		if stat, ok := adds[f.Path]; ok {
			f.Additions, f.Deletions, f.Binary = stat[0], stat[1], stat[2] != 0
		} else if f.Status == "??" {
			f.Additions = countLines(filepath.Join(out.Root, f.Path), out.Root)
		}
	}
	return out, nil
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
	// Git compares the working directory with the resolved repository path.
	// Resolve symlinked ancestors, such as /var on macOS, before running git.
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		return resolved, nil
	}
	return abs, nil
}

// gitCommand builds a non-interactive git command with shared safety flags.
// core.fsmonitor is disabled so repository config cannot run a hook, and
// --no-pager keeps output machine-readable even if pager config is set.
func gitCommand(ctx context.Context, dir string, args ...string) *exec.Cmd {
	argv := make([]string, 0, len(args)+5)
	argv = append(argv, "--no-pager", "-c", "core.fsmonitor=false", "-C", dir)
	argv = append(argv, args...)
	cmd := exec.CommandContext(ctx, "git", argv...)
	configureProcessGroup(cmd)
	return cmd
}

// run executes git with the caller's context. It adds no deadline so commits,
// diffs, and restores can finish on large repositories or through slow hooks.
func run(ctx context.Context, dir string, args ...string) (string, error) {
	cmd := gitCommand(ctx, dir, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = err.Error()
		}
		return "", errors.New(msg)
	}
	return stdout.String(), nil
}

func parseStatus(out string) []File {
	records := strings.Split(out, "\x00")
	var files []File
	for i := 0; i < len(records); i++ {
		rec := records[i]
		if len(rec) < 4 {
			continue
		}
		x, y := rec[0], rec[1]
		path := rec[3:]
		if x == '!' {
			continue
		}
		file := File{Path: filepath.ToSlash(path), Staged: x != ' ' && x != '?'}
		switch {
		case x == '?' && y == '?':
			file.Status = "??"
		case x == 'R' || y == 'R':
			file.Status = "R"
		case x == 'C' || y == 'C':
			file.Status = "C"
		case x == 'U' || y == 'U':
			file.Status = "U"
		case x == 'A' || y == 'A':
			file.Status = "A"
		case x == 'D' || y == 'D':
			file.Status = "D"
		default:
			file.Status = "M"
		}
		if (x == 'R' || x == 'C') && i+1 < len(records) {
			file.OldPath = filepath.ToSlash(records[i+1])
			i++
		}
		files = append(files, file)
	}
	return files
}

func numstat(ctx context.Context, dir string) map[string][3]int {
	res := map[string][3]int{}
	out, err := run(ctx, dir, "diff", "HEAD", "--numstat", "-z", "--no-ext-diff")
	if err != nil {
		return res
	}
	records := strings.Split(out, "\x00")
	for i := 0; i < len(records); i++ {
		rec := records[i]
		if rec == "" {
			continue
		}
		parts := strings.SplitN(rec, "\t", 3)
		if len(parts) < 3 {
			continue
		}
		path := parts[2]
		if path == "" {
			// With -z a rename is: "add\tdel\t\0old\0new\0". The new path
			// is the one status reports, so stats must use it.
			if i+2 < len(records) {
				path = records[i+2]
				i += 2
			} else {
				continue
			}
		}
		add, del := 0, 0
		binary := 0
		if parts[0] == "-" || parts[1] == "-" {
			binary = 1
		} else {
			add, _ = strconv.Atoi(parts[0])
			del, _ = strconv.Atoi(parts[1])
		}
		res[filepath.ToSlash(path)] = [3]int{add, del, binary}
	}
	return res
}

func countLines(path, root string) int {
	realRoot := root
	if resolved, err := filepath.EvalSymlinks(root); err == nil {
		realRoot = resolved
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil || !withinDir(realRoot, resolved) {
		return 0
	}
	info, err := os.Stat(resolved)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 2<<20 {
		return 0
	}
	data, err := os.ReadFile(resolved)
	if err != nil {
		return 0
	}
	if bytes.IndexByte(data, 0) >= 0 {
		return 0
	}
	n := bytes.Count(data, []byte("\n"))
	if len(data) > 0 && data[len(data)-1] != '\n' {
		n++
	}
	return n
}

// Diff returns a unified diff for one path.
func (s *Service) Diff(ctx context.Context, workspace, path string) (string, error) {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return "", err
	}
	dir = repoRoot(ctx, dir)
	if !safeRel(path) {
		return "", errors.New("invalid path")
	}
	out, err := run(ctx, dir, "--literal-pathspecs", "diff", "HEAD", "--no-ext-diff", "--unified=3", "--", path)
	if err == nil {
		if strings.TrimSpace(out) != "" {
			return out, nil
		}
		// A tracked path with no diff is unchanged; do not fall back to
		// rendering its worktree contents as a whole-file addition.
		if isTrackedPath(ctx, dir, path) || !isUntrackedPath(ctx, dir, path) {
			return out, nil
		}
	}
	// Untracked: show the whole file as an addition.
	full := filepath.Join(dir, path)
	root := dir
	if resolved, err := filepath.EvalSymlinks(dir); err == nil {
		root = resolved
	}
	resolved, err := filepath.EvalSymlinks(full)
	if err != nil || !withinDir(root, resolved) {
		return out, nil
	}
	info, statErr := os.Stat(resolved)
	if statErr != nil || !info.Mode().IsRegular() || info.Size() > 2<<20 {
		return out, nil
	}
	data, readErr := os.ReadFile(resolved)
	if readErr != nil || bytes.IndexByte(data, 0) >= 0 {
		return out, nil
	}
	text := strings.TrimSuffix(string(data), "\n")
	lines := strings.Split(text, "\n")
	if text == "" {
		lines = nil
	}
	var b strings.Builder
	fmt.Fprintf(&b, "@@ -0,0 +1,%d @@\n", len(lines))
	for _, line := range lines {
		b.WriteByte('+')
		b.WriteString(line)
		b.WriteByte('\n')
	}
	return b.String(), nil
}

// Revert restores one tracked path to HEAD in both the index and worktree.
// Untracked paths have no HEAD version and are rejected.
func (s *Service) Revert(ctx context.Context, workspace, path string) error {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return err
	}
	dir = repoRoot(ctx, dir)
	if !safeRel(path) {
		return errors.New("invalid path")
	}
	// Read the whole status: a pathspec hides the rename pairing, so a
	// restored rename would keep the old path deleted and lose the new one.
	status, err := s.Status(ctx, workspace)
	if err != nil {
		return err
	}
	target := filepath.ToSlash(path)
	var file *File
	for i := range status.Files {
		if status.Files[i].Path == target {
			file = &status.Files[i]
			break
		}
	}
	if file == nil {
		return errors.New("path is not changed")
	}
	if file.Status == "??" {
		return errors.New("untracked file has no HEAD version to restore")
	}
	// A rename is one change with two paths; restoring only the new one
	// deletes it, because HEAD has no such file.
	paths := []string{path}
	if file.Status == "R" || file.Status == "C" {
		if file.OldPath == "" || !safeRel(file.OldPath) {
			return errors.New("cannot restore a rename without its old path")
		}
		paths = append(paths, file.OldPath)
	}
	args := append([]string{"--literal-pathspecs", "restore", "--source=HEAD", "--staged", "--worktree", "--"}, paths...)
	_, err = run(ctx, dir, args...)
	return err
}

func safeRel(path string) bool {
	if path == "" || filepath.IsAbs(path) {
		return false
	}
	clean := filepath.Clean(path)
	return clean != ".." && !strings.HasPrefix(clean, ".."+string(filepath.Separator))
}

// isTrackedPath reports whether path exists in the index or HEAD.
func isTrackedPath(ctx context.Context, dir, path string) bool {
	args := []string{"--literal-pathspecs", "ls-files", "--error-unmatch"}
	if hasHead(ctx, dir) {
		args = append(args, "--with-tree=HEAD")
	}
	args = append(args, "--", path)
	_, err := run(ctx, dir, args...)
	return err == nil
}

// isUntrackedPath reports whether path is an unignored untracked file.
func isUntrackedPath(ctx context.Context, dir, path string) bool {
	out, err := run(ctx, dir, "--literal-pathspecs", "ls-files", "--others", "--exclude-standard", "-z", "--", path)
	if err != nil {
		return false
	}
	for _, entry := range strings.Split(out, "\x00") {
		if entry == path {
			return true
		}
	}
	return false
}

// repoRoot returns the repository top level so root-relative status paths work
// from a workspace that is a subdirectory. Falls back to dir outside Git.
func repoRoot(ctx context.Context, dir string) string {
	out, err := run(ctx, dir, "rev-parse", "--show-toplevel")
	if err != nil {
		return dir
	}
	if root := strings.TrimSpace(out); root != "" {
		return root
	}
	return dir
}

// withinDir reports whether target is root or below it. Both must be resolved.
func withinDir(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	return rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)))
}
