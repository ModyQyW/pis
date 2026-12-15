package app

import "pis/internal/collab"

// CollabAPI is the page-facing collaboration service. Observe and Shutdown
// stay on collab.Service and are not bound to the renderer.
type CollabAPI struct {
	svc *collab.Service
}

// NewCollabAPI wraps a collaboration service for BindAs.
func NewCollabAPI(svc *collab.Service) *CollabAPI { return &CollabAPI{svc: svc} }

// StartRecording starts recording one session's live events.
func (c *CollabAPI) StartRecording(sessionID, title, workspace string) (collab.Recording, error) {
	return c.svc.StartRecording(sessionID, title, workspace)
}

// StopRecording stops a session recording.
func (c *CollabAPI) StopRecording(sessionID string) (collab.Recording, error) {
	return c.svc.StopRecording(sessionID)
}

// Recordings lists saved recordings, newest first.
func (c *CollabAPI) Recordings() []collab.Recording { return c.svc.Recordings() }

// Replay returns readable entries for a recording.
func (c *CollabAPI) Replay(id string) ([]collab.ReplayEntry, error) {
	return c.svc.Replay(id)
}

// StartShare starts a token-protected read-only live viewer.
func (c *CollabAPI) StartShare(sessionID, title, workspace string, network bool) (collab.Share, error) {
	return c.svc.StartShare(sessionID, title, workspace, network)
}

// StopShare stops a live viewer.
func (c *CollabAPI) StopShare(sessionID string) error { return c.svc.StopShare(sessionID) }

// Shares lists active live viewers.
func (c *CollabAPI) Shares() []collab.Share { return c.svc.Shares() }
