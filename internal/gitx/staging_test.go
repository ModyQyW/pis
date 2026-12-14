package gitx

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// initRepo creates a repository with a local identity so commits never depend
// on the machine's Git configuration.
func initRepo(t *testing.T, dir string) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	git(t, dir, "init", "-q")
	git(t, dir, "config", "user.name", "staging test")
	git(t, dir, "config", "user.email", "staging@example.com")
	git(t, dir, "config", "commit.gpgsign", "false")
	git(t, dir, "config", "diff.noprefix", "false")
}

func stagingRepo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	initRepo(t, dir)
	return dir
}

func writeText(t *testing.T, dir, name, content string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func readText(t *testing.T, dir, name string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

// gitOut returns stdout of a git call for deriving expected values.
func gitOut(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("git %v: %v", args, err)
	}
	return string(out)
}

// splitHunks separates a unified diff into its pre-hunk header and one slice
// of lines per hunk.
func splitHunks(diff string) ([]string, [][]string) {
	lines := strings.Split(strings.TrimSuffix(diff, "\n"), "\n")
	var header []string
	var hunks [][]string
	for _, line := range lines {
		if strings.HasPrefix(line, "@@ -") {
			hunks = append(hunks, []string{line})
			continue
		}
		if len(hunks) == 0 {
			header = append(header, line)
			continue
		}
		hunks[len(hunks)-1] = append(hunks[len(hunks)-1], line)
	}
	return header, hunks
}

// patchForHunk rebuilds a one-hunk patch from diff.
func patchForHunk(t *testing.T, diff string, index int) string {
	t.Helper()
	header, hunks := splitHunks(diff)
	if index >= len(hunks) {
		t.Fatalf("diff has %d hunks, want index %d", len(hunks), index)
	}
	lines := append(append([]string{}, header...), hunks[index]...)
	return strings.Join(lines, "\n") + "\n"
}

// twoHunkRepo commits a file whose first and last lines change independently.
func twoHunkRepo(t *testing.T) string {
	t.Helper()
	dir := stagingRepo(t)
	base := "first line\n" + strings.Repeat("filler\n", 12) + "last line\n"
	writeText(t, dir, "notes.txt", base)
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-qm", "base")
	changed := "first line changed\n" + strings.Repeat("filler\n", 12) + "last line changed\n"
	writeText(t, dir, "notes.txt", changed)
	return dir
}

func TestStageAndUnstageModifiedFile(t *testing.T) {
	dir := stagingRepo(t)
	writeText(t, dir, "a.txt", "one\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-qm", "base")
	writeText(t, dir, "a.txt", "two\n")

	svc := New()
	if err := svc.Stage(context.Background(), dir, []string{"a.txt"}); err != nil {
		t.Fatalf("stage: %v", err)
	}
	if got := strings.TrimSpace(gitOut(t, dir, "diff", "--cached", "--name-only")); got != "a.txt" {
		t.Fatalf("staged files = %q, want a.txt", got)
	}
	if got := gitOut(t, dir, "diff", "--cached"); !strings.Contains(got, "+two") {
		t.Fatalf("staged diff missing the edit: %q", got)
	}

	if err := svc.Unstage(context.Background(), dir, []string{"a.txt"}); err != nil {
		t.Fatalf("unstage: %v", err)
	}
	if got := strings.TrimSpace(gitOut(t, dir, "diff", "--cached", "--name-only")); got != "" {
		t.Fatalf("index still staged after unstage: %q", got)
	}
	if got := strings.TrimSpace(gitOut(t, dir, "diff", "--name-only")); got != "a.txt" {
		t.Fatalf("worktree change lost: %q", got)
	}
	if got := readText(t, dir, "a.txt"); got != "two\n" {
		t.Fatalf("worktree content = %q, want two", got)
	}
}

func TestUnstageOnUnbornBranch(t *testing.T) {
	dir := stagingRepo(t)
	writeText(t, dir, "new.txt", "new\n")
	svc := New()
	if err := svc.Stage(context.Background(), dir, []string{"new.txt"}); err != nil {
		t.Fatalf("stage: %v", err)
	}
	if got := strings.TrimSpace(gitOut(t, dir, "diff", "--cached", "--name-only")); got != "new.txt" {
		t.Fatalf("staged files = %q, want new.txt", got)
	}
	if err := svc.Unstage(context.Background(), dir, []string{"new.txt"}); err != nil {
		t.Fatalf("unstage on unborn branch: %v", err)
	}
	status := strings.TrimSpace(gitOut(t, dir, "status", "--porcelain"))
	if status != "?? new.txt" {
		t.Fatalf("status = %q, want untracked new.txt", status)
	}
	if got := readText(t, dir, "new.txt"); got != "new\n" {
		t.Fatalf("file lost during unstage: %q", got)
	}
}

func TestStagePatchStagesSingleHunk(t *testing.T) {
	dir := twoHunkRepo(t)
	diff := gitOut(t, dir, "diff", "--", "notes.txt")
	header, hunks := splitHunks(diff)
	if len(hunks) != 2 {
		t.Fatalf("fixture produced %d hunks, want 2", len(hunks))
	}
	if len(header) == 0 || !strings.HasPrefix(header[0], "diff --git ") {
		t.Fatalf("unexpected diff header: %v", header)
	}
	first := patchForHunk(t, diff, 0)

	if err := New().StagePatch(context.Background(), dir, first); err != nil {
		t.Fatalf("stage patch: %v", err)
	}
	staged := gitOut(t, dir, "diff", "--cached", "--", "notes.txt")
	if !strings.Contains(staged, "+first line changed") {
		t.Fatalf("staged hunk missing: %q", staged)
	}
	if strings.Contains(staged, "+last line changed") {
		t.Fatalf("second hunk was staged too: %q", staged)
	}
	worktree := gitOut(t, dir, "diff", "--", "notes.txt")
	if !strings.Contains(worktree, "+last line changed") {
		t.Fatalf("second hunk should stay in the worktree: %q", worktree)
	}
	if strings.Contains(worktree, "+first line changed") {
		t.Fatalf("first hunk should no longer be in the worktree diff: %q", worktree)
	}
}

func TestDiscardPatchRevertsIndexAndWorktree(t *testing.T) {
	dir := twoHunkRepo(t)
	diff := gitOut(t, dir, "diff", "--", "notes.txt")
	first := patchForHunk(t, diff, 0)
	svc := New()
	if err := svc.StagePatch(context.Background(), dir, first); err != nil {
		t.Fatalf("stage patch: %v", err)
	}

	if err := svc.DiscardPatch(context.Background(), dir, first); err != nil {
		t.Fatalf("discard patch: %v", err)
	}
	if got := strings.TrimSpace(gitOut(t, dir, "diff", "--cached", "--name-only")); got != "" {
		t.Fatalf("index still holds the discarded hunk: %q", got)
	}
	worktree := gitOut(t, dir, "diff", "--", "notes.txt")
	if strings.Contains(worktree, "+first line changed") {
		t.Fatalf("discarded hunk remains in the worktree: %q", worktree)
	}
	if !strings.Contains(worktree, "+last line changed") {
		t.Fatalf("unrelated hunk was discarded: %q", worktree)
	}
	content := readText(t, dir, "notes.txt")
	if strings.Contains(content, "first line changed") {
		t.Fatalf("file kept the discarded edit: %q", content)
	}
	if !strings.Contains(content, "last line changed") {
		t.Fatalf("file lost the other edit: %q", content)
	}
}

func TestCommitWithTempIndexKeepsRealIndex(t *testing.T) {
	dir := stagingRepo(t)
	writeText(t, dir, "a.txt", "a\n")
	writeText(t, dir, "b.txt", "b\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-qm", "base")
	writeText(t, dir, "a.txt", "a changed\n")
	git(t, dir, "add", "a.txt")
	writeText(t, dir, "b.txt", "b changed\n")

	result, err := New().Commit(context.Background(), dir, CommitRequest{Message: "commit b", Paths: []string{"b.txt"}})
	if err != nil {
		t.Fatalf("commit: %v", err)
	}
	if head := strings.TrimSpace(gitOut(t, dir, "rev-parse", "HEAD")); !strings.HasPrefix(head, result.Hash) {
		t.Fatalf("hash %q does not prefix HEAD %q", result.Hash, head)
	}
	if subject := strings.TrimSpace(gitOut(t, dir, "log", "-1", "--format=%s")); subject != "commit b" {
		t.Fatalf("subject = %q, want commit b", subject)
	}
	committed := strings.Fields(gitOut(t, dir, "show", "--name-only", "--format=", "HEAD"))
	if len(committed) != 1 || committed[0] != "b.txt" {
		t.Fatalf("commit touched %v, want only b.txt", committed)
	}
	// The real index must still be the one from before the call: a.txt staged
	// with its edit, b.txt still at the base blob.
	if got := strings.TrimSpace(gitOut(t, dir, "show", ":a.txt")); got != "a changed" {
		t.Fatalf("real index a.txt = %q, want the staged edit", got)
	}
	if got := strings.TrimSpace(gitOut(t, dir, "show", ":b.txt")); got != "b" {
		t.Fatalf("real index b.txt = %q, want the base blob", got)
	}
	if got := readText(t, dir, "a.txt"); got != "a changed\n" {
		t.Fatalf("a.txt content = %q", got)
	}
	if got := readText(t, dir, "b.txt"); got != "b changed\n" {
		t.Fatalf("b.txt content = %q", got)
	}
	if !strings.Contains(result.Summary, "commit b") || !strings.Contains(result.Summary, "b.txt") {
		t.Fatalf("summary = %q, want subject and b.txt", result.Summary)
	}
}

func TestRejectEscapingInputs(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "repo")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	initRepo(t, dir)
	writeText(t, dir, "a.txt", "one\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-qm", "base")
	svc := New()
	ctx := context.Background()

	cases := []struct {
		name string
		call func() error
	}{
		{"stage parent path", func() error { return svc.Stage(ctx, dir, []string{"../evil.txt"}) }},
		{"stage absolute path", func() error { return svc.Stage(ctx, dir, []string{"/etc/passwd"}) }},
		{"stage no paths", func() error { return svc.Stage(ctx, dir, nil) }},
		{"stage empty workspace", func() error { return svc.Stage(ctx, "", []string{"a.txt"}) }},
		{"unstage parent path", func() error { return svc.Unstage(ctx, dir, []string{"../evil.txt"}) }},
		{"commit parent path", func() error {
			_, err := svc.Commit(ctx, dir, CommitRequest{Message: "x", Paths: []string{"../evil.txt"}})
			return err
		}},
		{"discard patch", func() error {
			return svc.DiscardPatch(ctx, dir, escapingPatch())
		}},
		{"stage patch", func() error { return svc.StagePatch(ctx, dir, escapingPatch()) }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if err := tc.call(); err == nil {
				t.Fatal("call accepted an invalid input")
			}
		})
	}

	if _, err := os.Stat(filepath.Join(root, "evil.txt")); !os.IsNotExist(err) {
		t.Fatalf("patch escaped the repository: %v", err)
	}
	if got := strings.TrimSpace(gitOut(t, dir, "diff", "--cached", "--name-only")); got != "" {
		t.Fatalf("rejected patch changed the index: %q", got)
	}

	if err := svc.StagePatch(ctx, dir, "@@ -1 +1 @@\n-one\n+two\n"); err == nil {
		t.Fatal("stage patch accepted a patch without a diff --git header")
	}
	if _, err := svc.Commit(ctx, dir, CommitRequest{}); err == nil {
		t.Fatal("commit accepted an empty message")
	}
}

func escapingPatch() string {
	return "diff --git a/../evil.txt b/../evil.txt\n" +
		"--- a/../evil.txt\n" +
		"+++ b/../evil.txt\n" +
		"@@ -0,0 +1 @@\n" +
		"+owned\n"
}
