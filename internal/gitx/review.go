package gitx

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"regexp"
	"strings"

	"pis/internal/capbuf"
)

// ReviewDiff is one change prepared for review mode.
type ReviewDiff struct {
	Label     string `json:"label"`
	Diff      string `json:"diff"`
	Truncated bool   `json:"truncated"`
	Files     int    `json:"files"`
}

// maxReviewBytes caps the patch sent to the model. A larger diff is cut at a
// line boundary and marked truncated.
const maxReviewBytes = 600 << 10

var reviewRef = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z._/~^-]{0,199}$`)

// ReviewDiff builds a patch for review. kind is "working", "commit", or
// "range". A commit uses value as the revision; a range uses value as the
// base and head (default HEAD). Untracked files are appended to a working
// diff so a new file is reviewed too.
func (s *Service) ReviewDiff(ctx context.Context, workspace, kind, value, head string) (ReviewDiff, error) {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return ReviewDiff{}, err
	}
	switch kind {
	case "working":
		var out string
		if hasHead(ctx, dir) {
			diff, err := run(ctx, dir, "diff", "HEAD", "--no-ext-diff", "--no-textconv", "--no-color")
			if err != nil {
				return ReviewDiff{}, err
			}
			out = diff
		} else {
			// An unborn branch has no HEAD. Show staged and unstaged changes
			// separately so staged files are not dropped.
			staged, err := run(ctx, dir, "diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-color")
			if err != nil {
				return ReviewDiff{}, err
			}
			unstaged, err := run(ctx, dir, "diff", "--no-ext-diff", "--no-textconv", "--no-color")
			if err != nil {
				return ReviewDiff{}, err
			}
			out = staged + unstaged
		}
		extra, extraTruncated := untrackedPatches(ctx, dir)
		res := finishReview("Working tree", out+extra)
		if extraTruncated {
			res.Truncated = true
		}
		return res, nil
	case "commit":
		value = strings.TrimSpace(value)
		if !reviewRef.MatchString(value) {
			return ReviewDiff{}, errors.New("invalid commit")
		}
		out, err := run(ctx, dir, "show", "--format=", "--no-ext-diff", "--no-textconv", "--no-color", value)
		if err != nil {
			return ReviewDiff{}, err
		}
		short := value
		if len(short) > 12 {
			short = short[:12]
		}
		return finishReview("Commit "+short, out), nil
	case "range":
		base := strings.TrimSpace(value)
		if !reviewRef.MatchString(base) {
			return ReviewDiff{}, errors.New("invalid base revision")
		}
		if strings.TrimSpace(head) == "" {
			head = "HEAD"
		}
		if !reviewRef.MatchString(head) {
			return ReviewDiff{}, errors.New("invalid head revision")
		}
		out, err := run(ctx, dir, "diff", base+"..."+head, "--no-ext-diff", "--no-textconv", "--no-color")
		if err != nil {
			return ReviewDiff{}, err
		}
		return finishReview("Changes since "+base, out), nil
	default:
		return ReviewDiff{}, fmt.Errorf("unknown review target %q", kind)
	}
}

// untrackedPatches renders new files as diffs. git diff --no-index exits 1
// whenever the files differ, so the exit code is ignored on purpose.
func untrackedPatches(ctx context.Context, dir string) (string, bool) {
	out, err := run(ctx, dir, "ls-files", "--others", "--exclude-standard", "-z")
	if err != nil {
		return "", false
	}
	var buf strings.Builder
	count := 0
	truncated := false
	for _, path := range strings.Split(out, "\x00") {
		if path == "" {
			continue
		}
		if count >= 50 || buf.Len() >= maxReviewBytes {
			truncated = true
			break
		}
		cmd := exec.CommandContext(ctx, "git", "-C", dir, "diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", "--", "/dev/null", path)
		configureProcessGroup(cmd)
		stdout := &capbuf.Buffer{Limit: maxReviewBytes - buf.Len()}
		cmd.Stdout = stdout
		cmd.Stderr = nil
		_ = cmd.Run()
		if stdout.Truncated() {
			truncated = true
		}
		if stdout.Len() == 0 {
			continue
		}
		buf.WriteString(stdout.String())
		if !strings.HasSuffix(buf.String(), "\n") {
			buf.WriteString("\n")
		}
		count++
	}
	return buf.String(), truncated
}

func finishReview(label, diff string) ReviewDiff {
	out := ReviewDiff{Label: label, Diff: diff}
	for _, line := range strings.Split(diff, "\n") {
		if strings.HasPrefix(line, "diff --git ") {
			out.Files++
		}
	}
	if len(diff) > maxReviewBytes {
		cut := diff[:maxReviewBytes]
		if index := strings.LastIndex(cut, "\n"); index > 0 {
			cut = cut[:index+1]
		}
		out.Diff = cut + "\n[diff truncated]\n"
		out.Truncated = true
	}
	return out
}

// UnstagedDiff returns the worktree diff against the index for one path. It
// is the patch that StagePatch and DiscardPatch consume; an untracked file
// has no diff and returns "".
func (s *Service) UnstagedDiff(ctx context.Context, workspace, path string) (string, error) {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return "", err
	}
	dir = repoRoot(ctx, dir)
	if !safeRel(path) {
		return "", errors.New("invalid path")
	}
	return run(ctx, dir, "--literal-pathspecs", "diff", "--no-ext-diff", "--no-color", "--", path)
}
