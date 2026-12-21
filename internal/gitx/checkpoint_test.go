package gitx

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func initCheckpointRepo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	runGit := func(args ...string) {
		cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
		cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=Test", "GIT_AUTHOR_EMAIL=test@example.com", "GIT_COMMITTER_NAME=Test", "GIT_COMMITTER_EMAIL=test@example.com")
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v failed: %v\n%s", args, err, out)
		}
	}
	runGit("init")
	runGit("config", "user.name", "Test")
	runGit("config", "user.email", "test@example.com")
	file := filepath.Join(dir, "hello.txt")
	if err := os.WriteFile(file, []byte("line1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit("add", "hello.txt")
	runGit("commit", "-m", "initial")
	return dir
}

func TestCheckpointCreateListDiffRestore(t *testing.T) {
	ctx := context.Background()
	dir := initCheckpointRepo(t)
	svc := New()
	file := filepath.Join(dir, "hello.txt")

	if err := os.WriteFile(file, []byte("line1\nline2\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	cp, err := svc.CreateCheckpoint(ctx, dir, "sess-1", "before turn")
	if err != nil {
		t.Fatalf("CreateCheckpoint: %v", err)
	}
	if cp.Commit == "" || cp.ID == "" {
		t.Fatalf("expected non-empty checkpoint, got %+v", cp)
	}

	list, err := svc.ListCheckpoints(ctx, dir, "sess-1")
	if err != nil {
		t.Fatalf("ListCheckpoints: %v", err)
	}
	if len(list) != 1 || list[0].Commit != cp.Commit {
		t.Fatalf("unexpected checkpoints: %+v", list)
	}

	// Modify file after checkpoint.
	if err := os.WriteFile(file, []byte("line1\nline2\nline3\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	diff, err := svc.DiffCheckpoint(ctx, dir, cp.Commit)
	if err != nil {
		t.Fatalf("DiffCheckpoint: %v", err)
	}
	if !strings.Contains(diff, "+line3") {
		t.Fatalf("expected diff to contain +line3, got %q", diff)
	}

	if err := svc.RestoreCheckpoint(ctx, dir, cp.Commit); err != nil {
		t.Fatalf("RestoreCheckpoint: %v", err)
	}
	got, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "line1\nline2\n" {
		t.Fatalf("restored content = %q, want %q", string(got), "line1\nline2\n")
	}
}

func TestCheckpointRejectsInvalidInputs(t *testing.T) {
	ctx := context.Background()
	dir := initCheckpointRepo(t)
	svc := New()

	if _, err := svc.CreateCheckpoint(ctx, dir, "../bad", "label"); err != nil {
		// expected
	} else {
		t.Fatal("expected error for invalid sessionID")
	}
	if _, err := svc.DiffCheckpoint(ctx, dir, "--output=/tmp/pwned"); err == nil {
		t.Fatal("expected error for invalid commit")
	}
	if err := svc.RestoreCheckpoint(ctx, dir, "--output=/tmp/pwned"); err == nil {
		t.Fatal("expected error for invalid commit")
	}
}
