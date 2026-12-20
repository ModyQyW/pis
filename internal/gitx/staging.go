package gitx

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// maxPatchBytes caps a patch accepted from the UI.
const maxPatchBytes = 20 << 20

// maxCommitMessage is the largest commit message accepted, in characters.
const maxCommitMessage = 10000

// CommitRequest describes one commit. Paths select what to commit; when it
// is empty, the real index is committed as it stands.
type CommitRequest struct {
	Message string   `json:"message"`
	Paths   []string `json:"paths,omitempty"`
}

// CommitResult identifies the created commit.
type CommitResult struct {
	Hash    string `json:"hash"`
	Summary string `json:"summary"`
}

// Stage adds the given repository-relative paths to the index, including
// deletions and new files.
func (s *Service) Stage(ctx context.Context, workspace string, paths []string) error {
	dir, paths, err := stagingTarget(ctx, workspace, paths)
	if err != nil {
		return err
	}
	_, err = run(ctx, dir, append([]string{"--literal-pathspecs", "add", "-A", "--"}, paths...)...)
	return err
}

// Unstage removes the given paths from the index while keeping their worktree
// content. On a branch without commits it drops the index entries instead.
func (s *Service) Unstage(ctx context.Context, workspace string, paths []string) error {
	dir, paths, err := stagingTarget(ctx, workspace, paths)
	if err != nil {
		return err
	}
	if hasHead(ctx, dir) {
		_, err = run(ctx, dir, append([]string{"--literal-pathspecs", "reset", "-q", "HEAD", "--"}, paths...)...)
		return err
	}
	_, err = run(ctx, dir, append([]string{"--literal-pathspecs", "rm", "--cached", "-r", "--"}, paths...)...)
	return err
}

// StagePatch applies a git-format patch to the index only, leaving the
// worktree untouched. The patch must start with "diff --git " and must name
// only paths inside the repository.
func (s *Service) StagePatch(ctx context.Context, workspace, patch string) error {
	dir, err := stagingDir(ctx, workspace)
	if err != nil {
		return err
	}
	if err := validatePatch(patch); err != nil {
		return err
	}
	if _, err := gitInput(ctx, dir, patch, nil, "apply", "--check", "--cached", "--unidiff-zero"); err != nil {
		return err
	}
	_, err = gitInput(ctx, dir, patch, nil, "apply", "--cached", "--unidiff-zero")
	return err
}

// DiscardPatch reverses a patch in the index and then in the worktree. A staged
// hunk is removed from the index; a worktree hunk is reverted on disk. Either
// side may already lack the hunk, so one failed reverse is tolerated; an error
// is returned only when both fail and nothing was discarded.
func (s *Service) DiscardPatch(ctx context.Context, workspace, patch string) error {
	dir, err := stagingDir(ctx, workspace)
	if err != nil {
		return err
	}
	if err := validatePatch(patch); err != nil {
		return err
	}
	var indexErr error
	if _, err := gitInput(ctx, dir, patch, nil, "apply", "--reverse", "--cached", "--unidiff-zero"); err != nil {
		indexErr = err
	}
	var worktreeErr error
	if _, err := gitInput(ctx, dir, patch, nil, "apply", "--reverse", "--unidiff-zero"); err != nil {
		worktreeErr = err
	}
	if indexErr != nil && worktreeErr != nil {
		return fmt.Errorf("discard patch: index: %v; worktree: %v", indexErr, worktreeErr)
	}
	return nil
}

// Commit creates a commit from the given message and selection. With no Paths
// it commits the real index. Otherwise it builds a temporary index from HEAD so
// the real index and worktree stay untouched. Hooks run normally.
func (s *Service) Commit(ctx context.Context, workspace string, req CommitRequest) (CommitResult, error) {
	dir, err := stagingDir(ctx, workspace)
	if err != nil {
		return CommitResult{}, err
	}
	message := strings.TrimSpace(req.Message)
	if message == "" {
		return CommitResult{}, errors.New("commit message is required")
	}
	if utf8.RuneCountInString(message) > maxCommitMessage {
		return CommitResult{}, fmt.Errorf("commit message exceeds %d characters", maxCommitMessage)
	}
	var paths []string
	if len(req.Paths) > 0 {
		paths, err = validatePaths(req.Paths)
		if err != nil {
			return CommitResult{}, err
		}
	}
	if len(paths) == 0 {
		if _, err := run(ctx, dir, "commit", "-m", message); err != nil {
			return CommitResult{}, err
		}
		return commitResult(ctx, dir, nil)
	}

	env, cleanup, err := tempIndex()
	if err != nil {
		return CommitResult{}, err
	}
	defer cleanup()
	base := []string{"read-tree", "HEAD"}
	if !hasHead(ctx, dir) {
		base = []string{"read-tree", "--empty"}
	}
	if _, err := gitInput(ctx, dir, "", env, base...); err != nil {
		return CommitResult{}, err
	}
	if len(paths) > 0 {
		args := append([]string{"--literal-pathspecs", "add", "-A", "--"}, paths...)
		if _, err := gitInput(ctx, dir, "", env, args...); err != nil {
			return CommitResult{}, err
		}
	}
	if _, err := gitInput(ctx, dir, "", env, "commit", "-m", message); err != nil {
		return CommitResult{}, err
	}
	return commitResult(ctx, dir, env)
}

// stagingDir returns the repository top level for workspace.
func stagingDir(ctx context.Context, workspace string) (string, error) {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return "", err
	}
	out, err := run(ctx, dir, "rev-parse", "--show-toplevel")
	if err != nil {
		return "", errors.New("not a git repository")
	}
	root := strings.TrimSpace(out)
	if root == "" {
		return "", errors.New("not a git repository")
	}
	return root, nil
}

// stagingTarget validates the workspace and paths for a write operation.
func stagingTarget(ctx context.Context, workspace string, paths []string) (string, []string, error) {
	dir, err := stagingDir(ctx, workspace)
	if err != nil {
		return "", nil, err
	}
	paths, err = validatePaths(paths)
	if err != nil {
		return "", nil, err
	}
	return dir, paths, nil
}

// validatePaths rejects empty lists and paths that could leave the repository.
func validatePaths(paths []string) ([]string, error) {
	if len(paths) == 0 {
		return nil, errors.New("no paths")
	}
	out := make([]string, 0, len(paths))
	for _, path := range paths {
		if !validRelPath(path) {
			return nil, fmt.Errorf("invalid path: %s", path)
		}
		out = append(out, path)
	}
	return out, nil
}

// validRelPath reports whether path is a non-empty forward-slash path that
// stays inside the repository.
func validRelPath(path string) bool {
	if path == "" || strings.ContainsRune(path, '\\') || strings.ContainsRune(path, 0) {
		return false
	}
	return safeRel(path)
}

// hasHead reports whether the repository has a commit to read a tree from.
func hasHead(ctx context.Context, dir string) bool {
	_, err := run(ctx, dir, "rev-parse", "--verify", "--quiet", "HEAD")
	return err == nil
}

// gitInput runs git with optional stdin and extra environment variables. Every
// call gets an 8s budget unless the caller's context is shorter.
func gitInput(ctx context.Context, dir, input string, env []string, args ...string) (string, error) {
	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cctx, "git", append([]string{"-C", dir}, args...)...)
	configureProcessGroup(cmd)
	if input != "" {
		cmd.Stdin = strings.NewReader(input)
	}
	if len(env) > 0 {
		cmd.Env = append(os.Environ(), env...)
	}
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

// validatePatch checks the patch envelope and every path it names.
func validatePatch(patch string) error {
	if len(patch) > maxPatchBytes {
		return fmt.Errorf("patch exceeds %d bytes", maxPatchBytes)
	}
	if !strings.HasPrefix(patch, "diff --git ") {
		return errors.New("patch must start with diff --git")
	}
	inHunk := false
	for _, line := range strings.Split(patch, "\n") {
		line = strings.TrimSuffix(line, "\r")
		if strings.HasPrefix(line, "diff --git ") {
			inHunk = false
			if err := checkDiffGitHeader(line[len("diff --git "):]); err != nil {
				return err
			}
			continue
		}
		if strings.HasPrefix(line, "@@ ") {
			inHunk = true
			continue
		}
		if inHunk {
			continue
		}
		switch {
		case strings.HasPrefix(line, "+++ "):
			if err := checkPatchPath(line[len("+++ "):]); err != nil {
				return err
			}
		case strings.HasPrefix(line, "--- "):
			if err := checkPatchPath(line[len("--- "):]); err != nil {
				return err
			}
		case strings.HasPrefix(line, "rename from "):
			if err := checkPatchPath(line[len("rename from "):]); err != nil {
				return err
			}
		case strings.HasPrefix(line, "rename to "):
			if err := checkPatchPath(line[len("rename to "):]); err != nil {
				return err
			}
		case strings.HasPrefix(line, "copy from "):
			if err := checkPatchPath(line[len("copy from "):]); err != nil {
				return err
			}
		case strings.HasPrefix(line, "copy to "):
			if err := checkPatchPath(line[len("copy to "):]); err != nil {
				return err
			}
		case line == "GIT binary patch":
			return errors.New("binary patches are not supported")
		}
	}
	return nil
}

func checkDiffGitHeader(rest string) error {
	parts := make([]string, 0, 2)
	s := rest
	for len(s) > 0 && len(parts) < 2 {
		s = strings.TrimLeft(s, " ")
		if s == "" {
			break
		}
		if s[0] == '"' {
			end := 1
			escaped := false
			for end < len(s) {
				if escaped {
					escaped = false
					end++
					continue
				}
				if s[end] == '\\' {
					escaped = true
					end++
					continue
				}
				if s[end] == '"' {
					end++
					break
				}
				end++
			}
			parts = append(parts, s[:end])
			s = s[end:]
			continue
		}
		idx := strings.IndexByte(s, ' ')
		if idx < 0 {
			parts = append(parts, s)
			break
		}
		parts = append(parts, s[:idx])
		s = s[idx+1:]
		// If two unquoted paths have no quotes, standard git headers hold
		// two tokens separated by a single space unless filenames contain spaces.
	}
	for _, part := range parts {
		if err := checkPatchPath(part); err != nil {
			return err
		}
	}
	return nil
}

// checkPatchPath validates one ---/+++ header value. /dev/null means the file
// is created or deleted, not a path inside the repository.
func checkPatchPath(token string) error {
	if strings.HasPrefix(token, "\"") {
		unquoted, err := strconv.Unquote(token)
		if err != nil {
			return errors.New("invalid quoted path in patch")
		}
		token = unquoted
	} else {
		if i := strings.IndexByte(token, '\t'); i >= 0 {
			token = token[:i]
		}
		token = strings.TrimSpace(token)
	}
	if token == "" || token == "/dev/null" {
		return nil
	}
	if strings.HasPrefix(token, "a/") || strings.HasPrefix(token, "b/") {
		token = token[2:]
	}
	if !validRelPath(token) {
		return fmt.Errorf("patch path escapes the repository: %s", token)
	}
	return nil
}

// tempIndex reserves a path for GIT_INDEX_FILE and returns the environment and
// a cleanup that removes it.
func tempIndex() ([]string, func(), error) {
	file, err := os.CreateTemp("", "pis-index-")
	if err != nil {
		return nil, nil, err
	}
	name := file.Name()
	if err := file.Close(); err != nil {
		os.Remove(name)
		return nil, nil, err
	}
	// git read-tree needs to create the index itself; an empty file is invalid.
	if err := os.Remove(name); err != nil {
		return nil, nil, err
	}
	return []string{"GIT_INDEX_FILE=" + name}, func() { os.Remove(name) }, nil
}

// commitResult reads the short hash and the stat summary of HEAD.
func commitResult(ctx context.Context, dir string, env []string) (CommitResult, error) {
	hash, err := gitInput(ctx, dir, "", env, "rev-parse", "--short", "HEAD")
	if err != nil {
		return CommitResult{}, err
	}
	summary, err := gitInput(ctx, dir, "", env, "show", "--stat", "--oneline", "--format=%s")
	if err != nil {
		return CommitResult{Hash: strings.TrimSpace(hash)}, err
	}
	return CommitResult{Hash: strings.TrimSpace(hash), Summary: strings.TrimSpace(summary)}, nil
}
