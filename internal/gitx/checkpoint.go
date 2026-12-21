package gitx

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"
)

var checkpointIDRe = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

// Checkpoint is a saved Git snapshot of a workspace at a turn boundary.
type Checkpoint struct {
	ID        string    `json:"id"`
	SessionID string    `json:"sessionId,omitempty"`
	Workspace string    `json:"workspace"`
	Commit    string    `json:"commit"`
	Label     string    `json:"label,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
}

func checkpointRefPrefix(sessionID string) string {
	if sessionID == "" {
		return "refs/pis/checkpoints/"
	}
	return "refs/pis/checkpoints/" + sessionID + "/"
}

func sanitizeCheckpointSegment(value string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "default", nil
	}
	if !checkpointIDRe.MatchString(value) {
		return "", errors.New("invalid checkpoint identifier")
	}
	return value, nil
}

// CreateCheckpoint saves the current tracked working tree state as a ref under
// refs/pis/checkpoints/<sessionID>/<id> without modifying the working tree or index.
// If the working tree is clean, it records HEAD.
func (s *Service) CreateCheckpoint(ctx context.Context, workspace, sessionID, label string) (Checkpoint, error) {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return Checkpoint{}, err
	}
	sessSeg, err := sanitizeCheckpointSegment(sessionID)
	if err != nil {
		return Checkpoint{}, err
	}
	now := time.Now().UTC()
	id := fmt.Sprintf("%d", now.UnixNano())

	commit, err := run(ctx, dir, "stash", "create")
	if err != nil {
		return Checkpoint{}, fmt.Errorf("create checkpoint: %w", err)
	}
	commit = strings.TrimSpace(commit)
	if commit == "" {
		// Working tree is clean; point the checkpoint at HEAD.
		head, err := run(ctx, dir, "rev-parse", "HEAD")
		if err != nil {
			return Checkpoint{}, fmt.Errorf("resolve HEAD for checkpoint: %w", err)
		}
		commit = strings.TrimSpace(head)
	}
	if commit == "" {
		return Checkpoint{}, errors.New("repository has no HEAD commit")
	}

	ref := checkpointRefPrefix(sessSeg) + id
	if _, err := run(ctx, dir, "update-ref", ref, commit); err != nil {
		return Checkpoint{}, fmt.Errorf("store checkpoint ref: %w", err)
	}

	return Checkpoint{
		ID:        id,
		SessionID: sessSeg,
		Workspace: dir,
		Commit:    commit,
		Label:     strings.TrimSpace(label),
		CreatedAt: now,
	}, nil
}

// ListCheckpoints returns saved checkpoints for workspace and optional sessionID,
// sorted newest first.
func (s *Service) ListCheckpoints(ctx context.Context, workspace, sessionID string) ([]Checkpoint, error) {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return nil, err
	}
	prefix := checkpointRefPrefix("")
	if strings.TrimSpace(sessionID) != "" {
		sessSeg, err := sanitizeCheckpointSegment(sessionID)
		if err != nil {
			return nil, err
		}
		prefix = checkpointRefPrefix(sessSeg)
	}
	out, err := run(ctx, dir, "for-each-ref", "--format=%(refname) %(objectname) %(creatordate:iso8601-strict)", prefix)
	if err != nil {
		return nil, fmt.Errorf("list checkpoints: %w", err)
	}
	var list []Checkpoint
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		ref := fields[0]
		commit := fields[1]
		var createdAt time.Time
		if len(fields) >= 3 {
			createdAt, _ = time.Parse(time.RFC3339, fields[2])
		}
		trimmed := strings.TrimPrefix(ref, "refs/pis/checkpoints/")
		parts := strings.SplitN(trimmed, "/", 2)
		sess, id := "default", trimmed
		if len(parts) == 2 {
			sess, id = parts[0], parts[1]
		}
		list = append(list, Checkpoint{
			ID:        id,
			SessionID: sess,
			Workspace: dir,
			Commit:    commit,
			CreatedAt: createdAt,
		})
	}
	sort.Slice(list, func(i, j int) bool {
		if list[i].CreatedAt.Equal(list[j].CreatedAt) {
			return list[i].ID > list[j].ID
		}
		return list[i].CreatedAt.After(list[j].CreatedAt)
	})
	return list, nil
}

// DiffCheckpoint returns the unified diff between a saved checkpoint commit and
// the current working tree.
func (s *Service) DiffCheckpoint(ctx context.Context, workspace, commit string) (string, error) {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return "", err
	}
	commit = strings.TrimSpace(commit)
	if !checkpointIDRe.MatchString(commit) {
		return "", errors.New("invalid checkpoint commit")
	}
	out, err := run(ctx, dir, "diff", "--no-ext-diff", "--no-textconv", commit)
	if err != nil {
		return "", fmt.Errorf("diff checkpoint: %w", err)
	}
	return out, nil
}

// RestoreCheckpoint restores tracked files in the working tree to the state
// recorded in commit.
func (s *Service) RestoreCheckpoint(ctx context.Context, workspace, commit string) error {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return err
	}
	commit = strings.TrimSpace(commit)
	if !checkpointIDRe.MatchString(commit) {
		return errors.New("invalid checkpoint commit")
	}
	if _, err := run(ctx, dir, "restore", "--source="+commit, "--worktree", "--"); err != nil {
		if _, err := run(ctx, dir, "restore", "--source="+commit, "--worktree", "."); err != nil {
			return fmt.Errorf("restore checkpoint: %w", err)
		}
	}
	return nil
}
