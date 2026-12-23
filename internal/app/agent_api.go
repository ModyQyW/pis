package app

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"pis/internal/agent"
)

// AgentAPI is the page-facing facade over agent.Manager. Internal mutators
// (SetGuardPolicy, SetSandbox, SetExecutable, SetBridgePath, etc.) stay off
// the renderer IPC surface.
type AgentAPI struct {
	mgr      *agent.Manager
	app      *Service
	sessions *SessionsService
}

// NewAgentAPI wraps an agent manager for BindAs.
func NewAgentAPI(mgr *agent.Manager, appSvc *Service, sessionsSvc *SessionsService) *AgentAPI {
	return &AgentAPI{mgr: mgr, app: appSvc, sessions: sessionsSvc}
}

// Start opens a new session or resumes an existing session file. Trust is
// derived server-side from the app's trust store, and resume paths are
// validated against allowed session directories.
func (a *AgentAPI) Start(ctx context.Context, req agent.StartRequest) (agent.SessionInfo, error) {
	if a.mgr == nil {
		return agent.SessionInfo{}, errors.New("agent is not available")
	}
	clean := agent.StartRequest{
		ID:   req.ID,
		Cwd:  req.Cwd,
		Path: req.Path,
		Name: req.Name,
		Role: req.Role,
	}
	if req.Model != nil {
		m := *req.Model
		clean.Model = &m
	}
	if path := strings.TrimSpace(clean.Path); path != "" {
		if a.sessions != nil && !a.sessions.allowedPath(path) {
			return agent.SessionInfo{}, errors.New("not a pi session file")
		}
		info, err := os.Lstat(path)
		if err != nil || !info.Mode().IsRegular() {
			return agent.SessionInfo{}, errors.New("not a regular session file")
		}
		abs, err := filepath.Abs(path)
		if err != nil {
			return agent.SessionInfo{}, err
		}
		clean.Path = abs
	}
	if strings.TrimSpace(clean.Cwd) == "" && clean.Path != "" {
		clean.Cwd = strings.TrimSpace(agent.SessionCwd(clean.Path))
	}
	if cwd := strings.TrimSpace(clean.Cwd); cwd != "" && a.app != nil {
		info, err := a.app.WorkspaceTrust(cwd)
		if err != nil {
			return agent.SessionInfo{}, fmt.Errorf("check workspace trust: %w", err)
		}
		clean.Trusted = info.Effective
	}
	return a.mgr.Start(ctx, clean)
}

// Close stops one session.
func (a *AgentAPI) Close(id string) { a.mgr.Close(id) }

// Prompt sends a message to a session.
func (a *AgentAPI) Prompt(ctx context.Context, req agent.PromptRequest) (agent.PromptResult, error) {
	return a.mgr.Prompt(ctx, req)
}

// Abort stops the current operation in a session.
func (a *AgentAPI) Abort(ctx context.Context, id string) error { return a.mgr.Abort(ctx, id) }

// RespondUI answers an extension dialog.
func (a *AgentAPI) RespondUI(ctx context.Context, sessionID string, resp agent.UIResponse) error {
	return a.mgr.RespondUI(ctx, sessionID, resp)
}

// Compact compacts the context manually.
func (a *AgentAPI) Compact(ctx context.Context, id string) (agent.RawJSON, error) {
	return a.mgr.Compact(ctx, id)
}

// CompactWithFocus compacts the context with focus instructions.
func (a *AgentAPI) CompactWithFocus(ctx context.Context, id, focus string) (agent.RawJSON, error) {
	return a.mgr.CompactWithFocus(ctx, id, focus)
}

// GetModels returns the models pi can currently use.
func (a *AgentAPI) GetModels(ctx context.Context, id string) ([]agent.Model, error) {
	return a.mgr.GetModels(ctx, id)
}

// GetThinkingLevels returns the thinking levels the current model supports.
func (a *AgentAPI) GetThinkingLevels(ctx context.Context, id string) ([]string, error) {
	return a.mgr.GetThinkingLevels(ctx, id)
}

// SetModel switches the session model.
func (a *AgentAPI) SetModel(ctx context.Context, id, provider, model string) (agent.Model, error) {
	return a.mgr.SetModel(ctx, id, provider, model)
}

// SetThinking switches the reasoning level.
func (a *AgentAPI) SetThinking(ctx context.Context, id, level string) error {
	return a.mgr.SetThinking(ctx, id, level)
}

// SetAutoCompaction turns automatic context compaction on or off.
func (a *AgentAPI) SetAutoCompaction(ctx context.Context, id string, enabled bool) error {
	return a.mgr.SetAutoCompaction(ctx, id, enabled)
}

// ApplyRole switches the session to a configured role.
func (a *AgentAPI) ApplyRole(ctx context.Context, id, role string) (agent.Model, error) {
	return a.mgr.ApplyRole(ctx, id, role)
}

// GetCommands returns pi's extension commands, prompt templates, and skills.
func (a *AgentAPI) GetCommands(ctx context.Context, id string) (agent.RawJSON, error) {
	return a.mgr.GetCommands(ctx, id)
}

// GetStats returns token, cost, and context usage.
func (a *AgentAPI) GetStats(ctx context.Context, id string) (agent.RawJSON, error) {
	return a.mgr.GetStats(ctx, id)
}

// GetTree returns the session tree.
func (a *AgentAPI) GetTree(ctx context.Context, id string) (agent.RawJSON, error) {
	return a.mgr.GetTree(ctx, id)
}

// GetEntries returns the append-only entries and the active leaf.
func (a *AgentAPI) GetEntries(ctx context.Context, id string) (agent.RawJSON, error) {
	return a.mgr.GetEntries(ctx, id)
}

// NewSession clears the conversation context in the same process.
func (a *AgentAPI) NewSession(ctx context.Context, id string) (agent.SessionInfo, error) {
	return a.mgr.NewSession(ctx, id)
}

// Fork creates a new independent session from an earlier user message.
func (a *AgentAPI) Fork(ctx context.Context, id, entryID string) (agent.SessionInfo, error) {
	return a.mgr.Fork(ctx, id, entryID)
}

// Clone duplicates the active branch into a new session.
func (a *AgentAPI) Clone(ctx context.Context, id string) (agent.SessionInfo, error) {
	return a.mgr.Clone(ctx, id)
}

// NavigateTree moves the active leaf through the bridge extension.
func (a *AgentAPI) NavigateTree(ctx context.Context, id, entryID string, summarize bool) error {
	return a.mgr.NavigateTree(ctx, id, entryID, summarize)
}

// SetName renames the current pi session.
func (a *AgentAPI) SetName(ctx context.Context, id, name string) error {
	return a.mgr.SetName(ctx, id, name)
}

// TodayUsage sums the ledger entries recorded since local midnight.
func (a *AgentAPI) TodayUsage() agent.UsageToday { return a.mgr.TodayUsage() }

// UsageHistory returns daily totals for the last days that have records.
func (a *AgentAPI) UsageHistory(days int) []agent.UsageDay { return a.mgr.UsageHistory(days) }
