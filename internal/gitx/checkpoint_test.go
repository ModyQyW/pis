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
	if len(list) != 1 || list[0].Commit != cp.Commit || list[0].Label != "before turn" {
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
	if _, err := svc.CreateCheckpoint(ctx, dir, "bad.lock", "label"); err == nil {
		t.Fatal("expected error for .lock sessionID")
	}
	if err := svc.RestoreCheckpoint(ctx, dir, "not-a-hex-commit"); err == nil {
		t.Fatal("expected error for non-hex commit")
	}
}

func TestCheckpointLabelNormalizationAndLegacyCommitRef(t *testing.T) {
	ctx := context.Background()
	dir := initCheckpointRepo(t)
	svc := New()

	cp, err := svc.CreateCheckpoint(ctx, dir, "sess-2", "  before\nrefactor\tstep  ")
	if err != nil {
		t.Fatalf("CreateCheckpoint: %v", err)
	}
	if cp.Label != "before refactor step" {
		t.Fatalf("label = %q, want %q", cp.Label, "before refactor step")
	}

	// Simulate an older direct commit ref written before annotated tags.
	head, err := run(ctx, dir, "rev-parse", "HEAD")
	if err != nil {
		t.Fatalf("rev-parse HEAD: %v", err)
	}
	head = strings.TrimSpace(head)
	if _, err := run(ctx, dir, "update-ref", "refs/pis/checkpoints/sess-2/100", head); err != nil {
		t.Fatalf("update-ref legacy: %v", err)
	}

	list, err := svc.ListCheckpoints(ctx, dir, "sess-2")
	if err != nil {
		t.Fatalf("ListCheckpoints: %v", err)
	}
	if len(list) != 2 {
		t.Fatalf("expected 2 checkpoints, got %+v", list)
	}
	var foundTag, foundLegacy bool
	for _, item := range list {
		if item.ID == cp.ID {
			foundTag = true
			if item.Label != "before refactor step" || item.Commit != cp.Commit {
				t.Fatalf("tag checkpoint = %+v", item)
			}
		}
		if item.ID == "100" {
			foundLegacy = true
			if item.Commit != head || item.Label != "" {
				t.Fatalf("legacy checkpoint = %+v", item)
			}
		}
	}
	if !foundTag || !foundLegacy {
		t.Fatalf("missing expected checkpoints: %+v", list)
	}
}
