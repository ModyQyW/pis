package gitx

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// Worktree is one entry of `git worktree list --porcelain`.
type Worktree struct {
	Path     string `json:"path"`
	Head     string `json:"head,omitempty"`
	Branch   string `json:"branch,omitempty"`
	Bare     bool   `json:"bare,omitempty"`
	Detached bool   `json:"detached,omitempty"`
	Locked   bool   `json:"locked,omitempty"`
	Prunable bool   `json:"prunable,omitempty"`
	Main     bool   `json:"main,omitempty"`
}

// Worktrees lists the repository's worktrees.
func (s *Service) Worktrees(ctx context.Context, workspace string) ([]Worktree, error) {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return nil, err
	}
	out, err := run(ctx, dir, "worktree", "list", "--porcelain")
	if err != nil {
		return nil, err
	}
	var list []Worktree
	var current *Worktree
	flush := func() {
		if current != nil && current.Path != "" {
			list = append(list, *current)
		}
		current = nil
	}
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimRight(line, "\r")
		if line == "" {
			flush()
			continue
		}
		key, value, _ := strings.Cut(line, " ")
		if key == "worktree" {
			flush()
			current = &Worktree{Path: value}
			continue
		}
		if current == nil {
			continue
		}
		switch key {
		case "HEAD":
			current.Head = value
		case "branch":
			current.Branch = strings.TrimPrefix(value, "refs/heads/")
		case "bare":
			current.Bare = true
		case "detached":
			current.Detached = true
		case "locked":
			current.Locked = true
		case "prunable":
			current.Prunable = true
		}
	}
	flush()
	for i := range list {
		if resolved, err := filepath.EvalSymlinks(list[i].Path); err == nil {
			list[i].Path = resolved
		}
	}
	if len(list) > 0 {
		list[0].Main = true
	}
	return list, nil
}

// DeleteBranch deletes one local branch and its commits. It is a package
// function so the bound Git service does not expose it to the page.
func DeleteBranch(ctx context.Context, workspace, branch string) error {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return err
	}
	branch = strings.TrimSpace(branch)
	if branch == "" || strings.HasPrefix(branch, "-") {
		return errors.New("invalid branch name")
	}
	_, err = run(ctx, dir, "branch", "-D", "--", branch)
	return err
}

// AddWorktree creates a worktree at path. When createBranch is true, branch is
// created from HEAD; otherwise it is checked out.
func (s *Service) AddWorktree(ctx context.Context, workspace, path, branch string, createBranch bool) error {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return err
	}
	path = strings.TrimSpace(path)
	branch = strings.TrimSpace(branch)
	if path == "" {
		return errors.New("worktree path is required")
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	args := []string{"worktree", "add"}
	if createBranch {
		if branch == "" {
			return errors.New("branch name is required")
		}
		args = append(args, "-b", branch, abs)
	} else {
		args = append(args, abs)
		if branch != "" {
			args = append(args, "--", branch)
		}
	}
	_, err = run(ctx, dir, args...)
	return err
}

// CopyWorkingChanges copies tracked diffs and untracked files from workspace
// into a linked worktree. The source working tree stays unchanged. It is a
// package function so the bound Git service does not expose it to the page.
func CopyWorkingChanges(ctx context.Context, workspace, target string) error {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return err
	}
	targetAbs, err := workspaceDir(target)
	if err != nil {
		return err
	}
	if !isLinkedWorktree(ctx, workspace, targetAbs) {
		return errors.New("copy working changes: target is not a linked worktree of the workspace")
	}
	top, err := run(ctx, dir, "rev-parse", "--show-toplevel")
	if err != nil {
		return err
	}
	top = strings.TrimSpace(top)
	if top == "" {
		top = dir
	}
	relDir, err := filepath.Rel(top, dir)
	if err != nil {
		return err
	}
	diffArgs := []string{"diff", "HEAD", "--binary", "--no-ext-diff", "--no-color"}
	if relDir != "." && relDir != "" {
		diffArgs = append(diffArgs, "--", filepath.ToSlash(relDir))
	}
	diff, err := run(ctx, top, diffArgs...)
	if err != nil {
		return err
	}
	if strings.TrimSpace(diff) != "" {
		cmd := gitCommand(ctx, targetAbs, "apply", "--binary", "--whitespace=nowarn", "-")
		cmd.Stdin = strings.NewReader(diff)
		var stderr bytes.Buffer
		cmd.Stderr = &stderr
		if err := cmd.Run(); err != nil {
			msg := strings.TrimSpace(stderr.String())
			if msg == "" {
				msg = err.Error()
			}
			return errors.New("copy working changes: " + msg)
		}
	}
	args := []string{"ls-files", "--others", "--exclude-standard", "-z"}
	if relDir != "." && relDir != "" {
		args = append(args, "--", filepath.ToSlash(relDir))
	}
	untracked, err := run(ctx, top, args...)
	if err != nil {
		return err
	}
	for _, rel := range strings.Split(untracked, "\x00") {
		if rel == "" || filepath.IsAbs(rel) || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			continue
		}
		cleanRel := filepath.Clean(filepath.FromSlash(rel))
		src := filepath.Join(top, cleanRel)
		info, err := os.Lstat(src)
		if err != nil {
			continue
		}
		dst := filepath.Join(targetAbs, cleanRel)
		if info.Mode()&os.ModeSymlink != 0 {
			link, err := os.Readlink(src)
			if err != nil {
				return err
			}
			if err := ensureWorktreeParent(targetAbs, dst); err != nil {
				return err
			}
			if _, err := os.Lstat(dst); err == nil {
				continue
			} else if !errors.Is(err, os.ErrNotExist) {
				return err
			}
			if err := os.Symlink(link, dst); err != nil {
				return err
			}
			continue
		}
		if !info.Mode().IsRegular() {
			continue
		}
		if err := ensureWorktreeParent(targetAbs, dst); err != nil {
			return err
		}
		in, err := os.Open(src)
		if err != nil {
			return err
		}
		out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_EXCL, info.Mode().Perm())
		if err != nil {
			in.Close()
			return err
		}
		_, copyErr := io.Copy(out, in)
		closeErr := out.Close()
		in.Close()
		if copyErr != nil {
			return copyErr
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}

// isLinkedWorktree reports whether target is a linked worktree of workspace.
func isLinkedWorktree(ctx context.Context, workspace, target string) bool {
	list, err := New().Worktrees(ctx, workspace)
	if err != nil {
		return false
	}
	resolved := target
	if value, err := filepath.EvalSymlinks(target); err == nil {
		resolved = value
	}
	for _, wt := range list {
		if !wt.Main && wt.Path == resolved {
			return true
		}
	}
	return false
}

// ensureWorktreeParent creates parent directories inside a worktree and rejects
// symbolic links or files along the path.
func ensureWorktreeParent(root, dst string) error {
	rel, err := filepath.Rel(root, dst)
	if err != nil || filepath.IsAbs(rel) || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return errors.New("copy working changes: destination is outside the worktree")
	}
	parent := filepath.Dir(rel)
	if parent == "." {
		return nil
	}
	current := root
	for _, part := range strings.Split(parent, string(filepath.Separator)) {
		current = filepath.Join(current, part)
		info, err := os.Lstat(current)
		if errors.Is(err, os.ErrNotExist) {
			if err := os.Mkdir(current, 0o755); err != nil {
				return err
			}
			continue
		}
		if err != nil {
			return err
		}
		if !info.IsDir() {
			return fmt.Errorf("copy working changes: %s is not a directory", current)
		}
	}
	return nil
}

// RemoveWorktree removes a linked worktree. The main worktree cannot be
// removed by git and is reported as an error.
func (s *Service) RemoveWorktree(ctx context.Context, workspace, path string, force bool) error {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return err
	}
	path = strings.TrimSpace(path)
	if path == "" {
		return errors.New("worktree path is required")
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	args := []string{"worktree", "remove"}
	if force {
		args = append(args, "--force")
	}
	args = append(args, abs)
	_, err = run(ctx, dir, args...)
	return err
}
