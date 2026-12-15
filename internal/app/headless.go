package app

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"

	"pis/internal/capbuf"
	"pis/internal/gitx"
	"pis/internal/settings"
)

const (
	headlessMaxOutput = 1 << 20
	headlessTimeout   = 2 * time.Minute
)

// headlessChoices returns the model chain for one role. Trusted repository
// role overrides apply. An empty chain runs pi with its default model.
func (s *Service) headlessChoices(role, workspace string) []settings.ModelChoice {
	trusted := false
	if strings.TrimSpace(workspace) != "" {
		if info, err := s.WorkspaceTrust(workspace); err == nil {
			trusted = info.Effective
		}
	}
	cfg := s.resolvedSettings(workspace, trusted).Settings
	var out []settings.ModelChoice
	appendRole := func(id string) {
		role, ok := cfg.Roles[id]
		if !ok || role.Model.Empty() {
			return
		}
		out = append(out, role.Model)
		out = append(out, role.Fallbacks...)
	}
	appendRole(role)
	if role != "default" {
		appendRole("default")
	}
	if len(out) == 0 {
		return []settings.ModelChoice{{}}
	}
	return out
}

func (s *Service) headlessArgs(systemPrompt string, choice settings.ModelChoice) []string {
	args := []string{
		"--print",
		"--no-session",
		"--no-tools",
		"--no-extensions",
		"--no-skills",
		"--no-prompt-templates",
		"--no-themes",
		"--no-mcp",
		"--no-context-files",
		"--system-prompt",
		systemPrompt,
	}
	if choice.Provider != "" && choice.Model != "" {
		args = append(args, "--model", choice.Provider+"/"+choice.Model)
		if choice.Thinking != "" {
			args = append(args, "--thinking", choice.Thinking)
		}
	}
	return args
}

func workspaceReviewDiff(ctx context.Context, workspace string) (gitx.ReviewDiff, error) {
	return gitx.New().ReviewDiff(ctx, workspace, "working", "", "")
}

// runHeadless runs one private one-shot pi request with no tools, no session,
// and no project resources. stdin is prepended to the prompt by pi.
func (s *Service) runHeadless(
	ctx context.Context,
	workspace, role, systemPrompt, prompt, stdin string,
) (string, error) {
	if s.agent == nil {
		return "", errors.New("pi is not available")
	}
	exe := s.agent.Executable()
	if exe == "" {
		return "", errors.New("pi was not found")
	}
	var last error
	for _, choice := range s.headlessChoices(role, workspace) {
		cctx, cancel := context.WithTimeout(ctx, headlessTimeout)
		args := append(s.headlessArgs(systemPrompt, choice), prompt)
		cmd := exec.CommandContext(cctx, exe, args...)
		cmd.Dir = workspace
		cmd.Env = append(os.Environ(), "PIS=1")
		cmd.Stdin = strings.NewReader(stdin)
		var stdout, stderr capbuf.Buffer
		stdout.Limit = headlessMaxOutput
		stderr.Limit = 8 << 10
		cmd.Stdout = &stdout
		cmd.Stderr = &stderr
		runErr := cmd.Run()
		cancel()
		if runErr == nil {
			out := strings.TrimSpace(stdout.String())
			if out != "" {
				return out, nil
			}
			last = errors.New("pi returned no text")
			continue
		}
		detail := strings.TrimSpace(stderr.String())
		if detail != "" {
			last = fmt.Errorf("pi request failed: %s", detail)
		} else {
			last = fmt.Errorf("pi request failed: %w", runErr)
		}
	}
	return "", last
}

// GenerateCommitMessage writes one Conventional Commit message from the
// working diff with the configured commit role.
func (s *Service) GenerateCommitMessage(ctx context.Context, workspace string) (string, error) {
	diff, err := workspaceReviewDiff(ctx, workspace)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(diff.Diff) == "" {
		return "", errors.New("there are no changes to describe")
	}
	body := diff.Diff
	cut := false
	if len(body) > 120_000 {
		body = body[:120_000]
		cut = true
	}
	prompt := "Write one Conventional Commit message for the diff from standard input. " +
		"The subject is imperative and lowercase. Put a reason in the body only when it adds information. " +
		"Reply with the commit message only. Do not use code fences."
	if cut {
		prompt += " The diff was truncated."
	}
	out, err := s.runHeadless(
		ctx,
		workspace,
		"commit",
		"You write concise Git commit messages. Reply with only the message.",
		prompt,
		body,
	)
	if err != nil {
		return "", err
	}
	message := cleanCommitMessage(out)
	if message == "" {
		return "", errors.New("pi returned an empty commit message")
	}
	return message, nil
}

var commitFence = regexp.MustCompile("(?s)^```[a-zA-Z0-9_-]*\\n?|\\n?```$")

func cleanCommitMessage(raw string) string {
	text := strings.TrimSpace(raw)
	text = commitFence.ReplaceAllString(text, "")
	text = strings.TrimSpace(text)
	lines := strings.Split(text, "\n")
	for len(lines) > 0 && strings.TrimSpace(lines[0]) == "" {
		lines = lines[1:]
	}
	text = strings.Join(lines, "\n")
	if len(text) > 4000 {
		text = text[:4000]
	}
	return strings.TrimSpace(text)
}
