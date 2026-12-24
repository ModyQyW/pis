package gitx

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func initWorktreeRepo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if resolved, err := filepath.EvalSymlinks(dir); err == nil {
		dir = resolved
	}
	runGit := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	runGit("init")
	runGit("config", "user.name", "Test")
	runGit("config", "user.email", "test@example.com")
	if err := os.WriteFile(filepath.Join(dir, "README.md"), []byte("init\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	runGit("add", "README.md")
	runGit("commit", "-m", "init")
	return dir
}

func TestCopyWorkingChangesScopesToWorkspaceSubdirectory(t *testing.T) {
	ctx := context.Background()
	root := initWorktreeRepo(t)
	for _, dir := range []string{filepath.Join(root, "pkg"), filepath.Join(root, "other")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(root, "pkg", "tracked.txt"), []byte("base\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "other", "tracked.txt"), []byte("base\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("git", "-C", root, "add", "-A")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("add: %v\n%s", err, out)
	}
	cmd = exec.Command("git", "-C", root, "commit", "-qm", "files")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("commit: %v\n%s", err, out)
	}
	wtPath := filepath.Join(t.TempDir(), "wt-sub")
	if resolved, err := filepath.EvalSymlinks(filepath.Dir(wtPath)); err == nil {
		wtPath = filepath.Join(resolved, "wt-sub")
	}
	if err := New().AddWorktree(ctx, root, wtPath, "feat/sub", true); err != nil {
		t.Fatalf("AddWorktree: %v", err)
	}
	if err := os.WriteFile(filepath.Join(root, "pkg", "tracked.txt"), []byte("changed\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "other", "tracked.txt"), []byte("changed\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "pkg", "new.txt"), []byte("new\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "other", "new.txt"), []byte("new\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := CopyWorkingChanges(ctx, filepath.Join(root, "pkg"), wtPath); err != nil {
		t.Fatalf("CopyWorkingChanges: %v", err)
	}
	got, err := os.ReadFile(filepath.Join(wtPath, "pkg", "tracked.txt"))
	if err != nil || string(got) != "changed\n" {
		t.Fatalf("pkg tracked = %q, err = %v", got, err)
	}
	if _, err := os.Stat(filepath.Join(wtPath, "pkg", "new.txt")); err != nil {
		t.Fatalf("pkg new missing: %v", err)
	}
	got, err = os.ReadFile(filepath.Join(wtPath, "other", "tracked.txt"))
	if err != nil || string(got) != "base\n" {
		t.Fatalf("other tracked changed outside workspace scope: %q, err = %v", got, err)
	}
	if _, err := os.Stat(filepath.Join(wtPath, "other", "new.txt")); !os.IsNotExist(err) {
		t.Fatalf("other untracked copied outside workspace scope: %v", err)
	}
}

func TestWorktreeAddListCopyAndRemove(t *testing.T) {
	ctx := context.Background()
	dir := initWorktreeRepo(t)
	svc := New()

	list, err := svc.Worktrees(ctx, dir)
	if err != nil {
		t.Fatalf("Worktrees: %v", err)
	}
	if len(list) != 1 || list[0].Path != dir || !list[0].Main {
		t.Fatalf("initial worktrees = %#v", list)
	}

	wtPath := filepath.Join(t.TempDir(), "wt-feat")
	if resolved, err := filepath.EvalSymlinks(filepath.Dir(wtPath)); err == nil {
		wtPath = filepath.Join(resolved, "wt-feat")
	}
	if err := svc.AddWorktree(ctx, dir, wtPath, "feat/wt", true); err != nil {
		t.Fatalf("AddWorktree: %v", err)
	}

	list, err = svc.Worktrees(ctx, dir)
	if err != nil {
		t.Fatalf("Worktrees after add: %v", err)
	}
	if len(list) != 2 || !list[0].Main || list[1].Main {
		t.Fatalf("expected main and linked worktrees, got %#v", list)
	}

	// Modify a tracked file and add an untracked file in the main worktree.
	if err := os.WriteFile(filepath.Join(dir, "README.md"), []byte("edited\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("hello\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := CopyWorkingChanges(ctx, dir, wtPath); err != nil {
		t.Fatalf("CopyWorkingChanges: %v", err)
	}
	if err := CopyWorkingChanges(ctx, dir, t.TempDir()); err == nil {
		t.Fatal("CopyWorkingChanges accepted a directory that is not a linked worktree")
	}

	gotTracked, err := os.ReadFile(filepath.Join(wtPath, "README.md"))
	if err != nil || string(gotTracked) != "edited\n" {
		t.Fatalf("copied tracked file = %q, err=%v", gotTracked, err)
	}
	gotUntracked, err := os.ReadFile(filepath.Join(wtPath, "notes.txt"))
	if err != nil || string(gotUntracked) != "hello\n" {
		t.Fatalf("copied untracked file = %q, err=%v", gotUntracked, err)
	}

	if err := svc.RemoveWorktree(ctx, dir, wtPath, true); err != nil {
		t.Fatalf("RemoveWorktree: %v", err)
	}
	if err := DeleteBranch(ctx, dir, "feat/wt"); err != nil {
		t.Fatalf("DeleteBranch: %v", err)
	}
}
