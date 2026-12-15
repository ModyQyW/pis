package app

import (
	"context"
	"errors"

	"pis/internal/security"
)

// SecurityAPI is the page-facing security scan service. ExportTo is left off
// the renderer surface; the page uses the native save dialog in Export.
type SecurityAPI struct {
	svc   *security.Service
	model func(context.Context, string, string) ([]security.Finding, error)
}

// NewSecurityAPI wraps a security scan service for BindAs.
func NewSecurityAPI(svc *security.Service, app *Service) *SecurityAPI {
	api := &SecurityAPI{svc: svc}
	if app != nil {
		api.model = app.modelSecurityFindings
	}
	return api
}

// Scan checks a workspace folder or one file in it.
func (a *SecurityAPI) Scan(workspace, scope string) (security.ScanResult, error) {
	return a.svc.Scan(workspace, scope)
}

// Findings returns the saved findings for a workspace.
func (a *SecurityAPI) Findings(workspace string) (security.ScanResult, error) {
	return a.svc.Findings(workspace)
}

// Dismiss marks one finding as dismissed.
func (a *SecurityAPI) Dismiss(workspace, id string) (security.ScanResult, error) {
	return a.svc.Dismiss(workspace, id)
}

// ModelScan reviews the working diff with the review model and stores the
// findings with the local pattern findings.
func (a *SecurityAPI) ModelScan(ctx context.Context, workspace, scope string) (security.ScanResult, error) {
	if a.model == nil {
		return security.ScanResult{}, errors.New("the model scan is not available")
	}
	found, err := a.model(ctx, workspace, scope)
	if err != nil {
		return security.ScanResult{}, err
	}
	return a.svc.IngestModelFindings(workspace, scope, found)
}

// Export saves a JSON, SARIF, or Markdown report through a save dialog.
func (a *SecurityAPI) Export(workspace, format string) (string, error) {
	return a.svc.Export(workspace, format)
}
