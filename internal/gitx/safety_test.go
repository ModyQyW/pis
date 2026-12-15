package gitx

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func needGit(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
}

// A path with pathspec characters must select only that file. Git applies
// pathspec syntax to arguments after --, so a[1].txt would also match a1.txt.
func TestStageAndRevertMatchLiteralPath(t *testing.T) {
	needGit(t)
	dir := t.TempDir()
	git(t, dir, "init", "-q")
	git(t, dir, "config", "user.name", "t")
	git(t, dir, "config", "user.email", "t@t")
	writeText(t, dir, "a[1].txt", "orig\n")
	writeText(t, dir, "a1.txt", "orig\n")
	git(t, dir, "add", "-A")
	git(t, dir, "commit", "-qm", "init")
	writeText(t, dir, "a[1].txt", "one\n")
	writeText(t, dir, "a1.txt", "two\n")

	svc := New()
	if err := svc.Stage(context.Background(), dir, []string{"a[1].txt"}); err != nil {
		t.Fatalf("stage: %v", err)
	}
	staged := strings.TrimSpace(gitOut(t, dir, "diff", "--cached", "--name-only"))
	if staged != "a[1].txt" {
		t.Fatalf("staged = %q, want only a[1].txt", staged)
	}
	if got := strings.TrimSpace(gitOut(t, dir, "diff", "--name-only")); got != "a1.txt" {
		t.Fatalf("unstaged = %q, want only a1.txt", got)
	}

	if err := svc.Revert(context.Background(), dir, "a1.txt"); err != nil {
		t.Fatalf("revert: %v", err)
	}
	if got := readText(t, dir, "a1.txt"); got != "orig\n" {
		t.Fatalf("a1.txt = %q, want restored", got)
	}
	if got := readText(t, dir, "a[1].txt"); got != "one\n" {
		t.Fatalf("a[1].txt = %q, want the staged change kept", got)
	}
}

func TestDiffUntrackedNoPhantomLine(t *testing.T) {
	needGit(t)
	dir := t.TempDir()
	git(t, dir, "init", "-q")
	git(t, dir, "config", "user.name", "t")
	git(t, dir, "config", "user.email", "t@t")
	writeText(t, dir, "hello.txt", "hello\n")

	diff, err := New().Diff(context.Background(), dir, "hello.txt")
	if err != nil {
		t.Fatalf("diff: %v", err)
	}
	want := "@@ -0,0 +1,1 @@\n+hello\n"
	if diff != want {
		t.Fatalf("diff = %q, want %q", diff, want)
	}
}

func TestReviewWorkingWithoutHead(t *testing.T) {
	needGit(t)
	dir := t.TempDir()
	git(t, dir, "init", "-q")
	writeText(t, dir, "new.txt", "hello\n")

	review, err := New().ReviewDiff(context.Background(), dir, "working", "", "")
	if err != nil {
		t.Fatalf("review: %v", err)
	}
	if !strings.Contains(review.Diff, "new.txt") || !strings.Contains(review.Diff, "+hello") {
		t.Fatalf("diff = %q, want the untracked file", review.Diff)
	}
}

func TestAddWorktreeRejectsOptionBranch(t *testing.T) {
	needGit(t)
	dir := t.TempDir()
	git(t, dir, "init", "-q")
	git(t, dir, "config", "user.name", "t")
	git(t, dir, "config", "user.email", "t@t")
	writeText(t, dir, "a.txt", "one\n")
	git(t, dir, "add", "-A")
	git(t, dir, "commit", "-qm", "init")

	wt := filepath.Join(t.TempDir(), "wt")
	if err := New().AddWorktree(context.Background(), dir, wt, "--detach", false); err == nil {
		t.Fatalf("AddWorktree accepted an option as the branch name")
	}
	if _, err := os.Stat(wt); !os.IsNotExist(err) {
		t.Fatalf("worktree exists after a rejected branch: %v", err)
	}
}

func TestCountLinesIgnoresSymlinkOutside(t *testing.T) {
	needGit(t)
	root := t.TempDir()
	outside := filepath.Join(t.TempDir(), "big.txt")
	writeText(t, filepath.Dir(outside), filepath.Base(outside), "a\nb\nc\n")
	if err := os.Symlink(outside, filepath.Join(root, "link.txt")); err != nil {
		t.Skip("symlinks not supported")
	}
	if got := countLines(filepath.Join(root, "link.txt"), root); got != 0 {
		t.Fatalf("countLines = %d, want 0 for a link outside the repository", got)
	}
}
