package app

import (
	"context"

	"pis/internal/vibe"
)

// VibeAPI is the page-facing vibe service. Observe stays on the service and
// is not bound to the renderer.
type VibeAPI struct {
	svc *vibe.Service
}

// NewVibeAPI wraps a vibe service for BindAs.
func NewVibeAPI(svc *vibe.Service) *VibeAPI { return &VibeAPI{svc: svc} }

// Start begins a run with parallel persistent workers.
func (v *VibeAPI) Start(ctx context.Context, workspace, prompt string, workers int) (vibe.Run, error) {
	return v.svc.Start(ctx, workspace, prompt, workers)
}

// Runs returns recent vibe runs, newest first.
func (v *VibeAPI) Runs() []vibe.Run { return v.svc.Runs() }

// Get returns one vibe run.
func (v *VibeAPI) Get(id string) (vibe.Run, error) { return v.svc.Get(id) }

// FollowUp sends a follow-up message to one worker.
func (v *VibeAPI) FollowUp(ctx context.Context, runID, workerID, message string) (vibe.Run, error) {
	return v.svc.FollowUp(ctx, runID, workerID, message)
}

// Stop closes a run's worker and reviewer sessions.
func (v *VibeAPI) Stop(ctx context.Context, runID string) error {
	return v.svc.Stop(ctx, runID)
}
