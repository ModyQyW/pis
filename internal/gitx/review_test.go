package gitx

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func reviewRepo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	git := func(args ...string) string {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
		return string(out)
	}
	git("init", "-q")
	git("config", "user.name", "Test")
	git("config", "user.email", "test@example.com")
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	git("add", "a.txt")
	git("commit", "-qm", "initial")
	return dir
}

func TestReviewWorkingIncludesUntracked(t *testing.T) {
	dir := reviewRepo(t)
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("two\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "new.txt"), []byte("new\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := New().ReviewDiff(context.Background(), dir, "working", "", "")
	if err != nil {
		t.Fatal(err)
	}
	if got.Label != "Working tree" {
		t.Fatalf("label = %q", got.Label)
	}
	for _, want := range []string{"a.txt", "new.txt", "+new"} {
		if !strings.Contains(got.Diff, want) {
			t.Fatalf("diff missing %q:\n%s", want, got.Diff)
		}
	}
	if got.Files < 2 {
		t.Fatalf("files = %d", got.Files)
	}
}

func TestReviewIgnoresExternalDiff(t *testing.T) {
	dir := reviewRepo(t)
	cmd := exec.Command("git", "-C", dir, "config", "diff.external", "false")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("configure external diff: %v\n%s", err, out)
	}
	if err := os.WriteFile(filepath.Join(dir, "new.txt"), []byte("new\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := New().ReviewDiff(context.Background(), dir, "working", "", "")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got.Diff, "+new") {
		t.Fatalf("external diff changed the review patch:\n%s", got.Diff)
	}
}

func TestReviewCommitAndRange(t *testing.T) {
	dir := reviewRepo(t)
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("two\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("git", "-C", dir, "commit", "-qam", "second")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("commit: %v\n%s", err, out)
	}
	got, err := New().ReviewDiff(context.Background(), dir, "commit", "HEAD", "")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got.Diff, "+two") || !strings.Contains(got.Label, "Commit") {
		t.Fatalf("commit diff = %q", got.Diff)
	}
	rangeDiff, err := New().ReviewDiff(context.Background(), dir, "range", "HEAD~1", "HEAD")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(rangeDiff.Diff, "+two") {
		t.Fatalf("range diff = %q", rangeDiff.Diff)
	}
}

func TestReviewRejectsBadRefs(t *testing.T) {
	dir := reviewRepo(t)
	for _, ref := range []string{"--output=/tmp/x", "HEAD;rm -rf /", ""} {
		if _, err := New().ReviewDiff(context.Background(), dir, "commit", ref, ""); err == nil {
			t.Fatalf("accepted %q", ref)
		}
	}
	if _, err := New().ReviewDiff(context.Background(), dir, "unknown", "", ""); err == nil {
		t.Fatal("accepted unknown kind")
	}
}
