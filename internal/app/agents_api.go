// Package app exposes PiS's desktop services to the frontend.
package app

import (
	"context"

	"pis/internal/agents"
)

// AgentsAPI is the page-facing part of the agent service. The loopback
// handler and the event observer stay on agents.Service so they never appear
// on the renderer's IPC surface.
type AgentsAPI struct {
	svc *agents.Service
}

// NewAgentsAPI wraps an agent service for BindAs.
func NewAgentsAPI(svc *agents.Service) *AgentsAPI {
	return &AgentsAPI{svc: svc}
}

// Definitions returns the saved agent definitions.
func (a *AgentsAPI) Definitions() ([]agents.Definition, error) {
	return a.svc.Definitions()
}

// SaveDefinition validates and stores one definition.
func (a *AgentsAPI) SaveDefinition(def agents.Definition) (agents.Definition, error) {
	return a.svc.SaveDefinition(def)
}

// RemoveDefinition deletes one definition.
func (a *AgentsAPI) RemoveDefinition(id string) error {
	return a.svc.RemoveDefinition(id)
}

// StartRun starts a named agent on a task.
func (a *AgentsAPI) StartRun(ctx context.Context, defID, task, workspace, parent string) (agents.Run, error) {
	return a.svc.StartRun(ctx, defID, task, workspace, parent)
}

// Runs returns runs newest first.
func (a *AgentsAPI) Runs() []agents.Run {
	return a.svc.Runs()
}

// Steer sends a message to a running agent.
func (a *AgentsAPI) Steer(ctx context.Context, runID, message string) error {
	return a.svc.Steer(ctx, runID, message)
}

// Stop aborts and closes a run.
func (a *AgentsAPI) Stop(ctx context.Context, runID string) error {
	return a.svc.Stop(ctx, runID)
}

// Output returns the last assistant text of a run.
func (a *AgentsAPI) Output(runID string) (string, error) {
	return a.svc.Output(runID)
}
