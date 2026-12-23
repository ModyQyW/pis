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

var (
	checkpointSegmentRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)
	checkpointCommitRe  = regexp.MustCompile(`^[0-9a-fA-F]{7,64}$`)
)

const maxCheckpointLabel = 200

// Checkpoint is a saved Git snapshot of tracked workspace files.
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
	if !checkpointSegmentRe.MatchString(value) || strings.Contains(value, "..") || strings.HasSuffix(value, ".") || strings.HasSuffix(value, ".lock") {
		return "", errors.New("invalid checkpoint identifier")
	}
	return value, nil
}

func cleanCheckpointLabel(label string) string {
	replacer := strings.NewReplacer("\r", " ", "\n", " ", "\t", " ")
	clean := strings.TrimSpace(replacer.Replace(label))
	runes := []rune(clean)
	if len(runes) > maxCheckpointLabel {
		clean = strings.TrimSpace(string(runes[:maxCheckpointLabel]))
	}
	return clean
}

// CreateCheckpoint saves the tracked working tree state as an annotated Git tag
// under refs/pis/checkpoints/<sessionID>/<id>. It does not change HEAD, the
// working tree, or the index. When the working tree is clean, it records HEAD.
func (s *Service) CreateCheckpoint(ctx context.Context, workspace, sessionID, label string) (Checkpoint, error) {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return Checkpoint{}, err
	}
	dir = repoRoot(ctx, dir)
	sessSeg, err := sanitizeCheckpointSegment(sessionID)
	if err != nil {
		return Checkpoint{}, err
	}
	now := time.Now().UTC()
	id := fmt.Sprintf("%d", now.UnixNano())
	cleanLabel := cleanCheckpointLabel(label)

	commit, err := run(ctx, dir, "stash", "create")
	if err != nil {
		return Checkpoint{}, fmt.Errorf("create checkpoint: %w", err)
	}
	commit = strings.TrimSpace(commit)
	if commit == "" {
		// Record HEAD when the working tree has no tracked changes.
		head, err := run(ctx, dir, "rev-parse", "HEAD")
		if err != nil {
			return Checkpoint{}, fmt.Errorf("resolve HEAD for checkpoint: %w", err)
		}
		commit = strings.TrimSpace(head)
	}
	if commit == "" {
		return Checkpoint{}, errors.New("repository has no HEAD commit")
	}

	// Store an annotated tag object so the ref keeps the checkpoint label and
	// creation time without a separate database.
	var tagBody strings.Builder
	fmt.Fprintf(&tagBody, "object %s\ntype commit\ntag %s\ntagger PiS <pis@local> %d +0000\n\n", commit, id, now.Unix())
	if cleanLabel != "" {
		tagBody.WriteString(cleanLabel)
		tagBody.WriteByte('\n')
	}
	tagObj, err := gitInput(ctx, dir, tagBody.String(), nil, "mktag")
	if err != nil {
		return Checkpoint{}, fmt.Errorf("create checkpoint tag: %w", err)
	}
	tagObj = strings.TrimSpace(tagObj)

	ref := checkpointRefPrefix(sessSeg) + id
	if _, err := run(ctx, dir, "update-ref", ref, tagObj); err != nil {
		return Checkpoint{}, fmt.Errorf("store checkpoint ref: %w", err)
	}

	return Checkpoint{
		ID:        id,
		SessionID: sessSeg,
		Workspace: dir,
		Commit:    commit,
		Label:     cleanLabel,
		CreatedAt: now,
	}, nil
}

// ListCheckpoints returns saved checkpoints for workspace and optional sessionID,
// sorted newest first. It reads annotated checkpoint tags and older commit refs.
func (s *Service) ListCheckpoints(ctx context.Context, workspace, sessionID string) ([]Checkpoint, error) {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return nil, err
	}
	dir = repoRoot(ctx, dir)
	prefix := checkpointRefPrefix("")
	if strings.TrimSpace(sessionID) != "" {
		sessSeg, err := sanitizeCheckpointSegment(sessionID)
		if err != nil {
			return nil, err
		}
		prefix = checkpointRefPrefix(sessSeg)
	}
	format := "--format=%(refname)%09%(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)%09%(creatordate:iso8601-strict)%09%(if)%(*objectname)%(then)%(contents:subject)%(end)"
	out, err := run(ctx, dir, "for-each-ref", format, prefix)
	if err != nil {
		return nil, fmt.Errorf("list checkpoints: %w", err)
	}
	var list []Checkpoint
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimRight(line, "\r")
		if strings.TrimSpace(line) == "" {
			continue
		}
		fields := strings.Split(line, "\t")
		if len(fields) < 2 {
			continue
		}
		ref := strings.TrimSpace(fields[0])
		commit := strings.TrimSpace(fields[1])
		var createdAt time.Time
		if len(fields) >= 3 {
			createdAt, _ = time.Parse(time.RFC3339, strings.TrimSpace(fields[2]))
		}
		label := ""
		if len(fields) >= 4 {
			label = strings.TrimSpace(fields[3])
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
			Label:     label,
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

// DiffCheckpoint returns the unified diff between commit and the working tree.
func (s *Service) DiffCheckpoint(ctx context.Context, workspace, commit string) (string, error) {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return "", err
	}
	dir = repoRoot(ctx, dir)
	commit = strings.TrimSpace(commit)
	if !checkpointCommitRe.MatchString(commit) {
		return "", errors.New("invalid checkpoint commit")
	}
	out, err := run(ctx, dir, "diff", "--no-ext-diff", "--no-textconv", commit, "--")
	if err != nil {
		return "", fmt.Errorf("diff checkpoint: %w", err)
	}
	return out, nil
}

// RestoreCheckpoint restores tracked working tree files to the state in commit.
func (s *Service) RestoreCheckpoint(ctx context.Context, workspace, commit string) error {
	dir, err := workspaceDir(workspace)
	if err != nil {
		return err
	}
	dir = repoRoot(ctx, dir)
	commit = strings.TrimSpace(commit)
	if !checkpointCommitRe.MatchString(commit) {
		return errors.New("invalid checkpoint commit")
	}
	if _, err := run(ctx, dir, "restore", "--source="+commit, "--worktree", "--", "."); err != nil {
		return fmt.Errorf("restore checkpoint: %w", err)
	}
	return nil
}
