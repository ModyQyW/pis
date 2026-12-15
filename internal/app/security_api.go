package app

import "pis/internal/security"

// SecurityAPI is the page-facing security scan service. ExportTo is left off
// the renderer surface; the page uses the native save dialog in Export.
type SecurityAPI struct {
	svc *security.Service
}

// NewSecurityAPI wraps a security scan service for BindAs.
func NewSecurityAPI(svc *security.Service) *SecurityAPI { return &SecurityAPI{svc: svc} }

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

// Export saves a JSON, SARIF, or Markdown report through a save dialog.
func (a *SecurityAPI) Export(workspace, format string) (string, error) {
	return a.svc.Export(workspace, format)
}
