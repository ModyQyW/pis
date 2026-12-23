package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"pis/internal/settings"
)

// ErrRoleUnset reports that no model is assigned to the requested role.
var ErrRoleUnset = errors.New("no model is assigned to this role")

// applyStartModel applies an explicit model, a requested role, or the default role to a new session.
// If no role is configured, the default pi model stays unchanged.
func (m *Manager) applyStartModel(ctx context.Context, id string, req StartRequest) error {
	if req.Model != nil && req.Model.Provider != "" && req.Model.Model != "" {
		model, err := m.SetModel(ctx, id, req.Model.Provider, req.Model.Model)
		if err != nil {
			return err
		}
		if req.Model.Thinking != "" {
			if err := m.SetThinking(ctx, id, req.Model.Thinking); err != nil {
				return fmt.Errorf("%s %s, thinking %s: %w", model.Provider, model.ID, req.Model.Thinking, err)
			}
		}
		return nil
	}
	role := req.Role
	if role == "" {
		role = "default"
	}
	_, configured := m.rolesFor(id)[role]
	if !configured {
		return nil
	}
	_, err := m.ApplyRole(ctx, id, role)
	return err
}

func (m *Manager) fetchState(ctx context.Context, id string, timeout time.Duration) (SessionState, error) {
	m.mu.Lock()
	s := m.sessions[id]
	m.mu.Unlock()
	if s == nil || s.proc == nil {
		return SessionState{}, ErrNoSession
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	resp, err := s.proc.call(cctx, map[string]any{"type": "get_state", "_timeout": timeout})
	if err != nil {
		return SessionState{}, err
	}
	return decodeData[SessionState](resp)
}

func (m *Manager) applyState(id string, state SessionState) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.sessions[id]
	if s == nil {
		return
	}
	if state.Model != nil {
		model := *state.Model
		s.info.Model = &model
	}
	s.info.Thinking = state.ThinkingLevel
	s.info.Streaming = state.IsStreaming
	s.info.Compacting = state.IsCompacting
	s.info.AutoCompaction = state.AutoCompaction
	s.info.MessageCount = state.MessageCount
	if state.SessionFile != "" {
		s.info.File = state.SessionFile
	}
	if state.SessionID != "" {
		s.info.PiSessionID = state.SessionID
	}
	if state.SessionName != "" {
		s.info.Name = state.SessionName
	}
}

// rolesFor returns the session repository role overrides or the manager user roles.
func (m *Manager) rolesFor(id string) map[string]settings.Role {
	m.mu.Lock()
	defer m.mu.Unlock()
	if s := m.sessions[id]; s != nil && s.roles != nil {
		return s.roles
	}
	return m.roles
}

func cloneRoles(in map[string]settings.Role) map[string]settings.Role {
	out := make(map[string]settings.Role, len(in))
	for id, role := range in {
		role.Fallbacks = append([]settings.ModelChoice(nil), role.Fallbacks...)
		out[id] = role
	}
	return out
}

func resolveRoleModel(roles map[string]settings.Role, ref string) (settings.ModelChoice, bool) {
	if role, ok := roles[ref]; ok && !role.Model.Empty() {
		return role.Model, true
	}
	if ref == "" || strings.Contains(ref, " ") {
		return settings.ModelChoice{}, false
	}
	thinking := ""
	if idx := strings.LastIndex(ref, ":"); idx > 0 {
		if settings.ValidThinking(ref[idx+1:]) {
			thinking = ref[idx+1:]
			ref = ref[:idx]
		}
	}
	provider, model, ok := strings.Cut(ref, "/")
	if !ok || provider == "" || model == "" {
		return settings.ModelChoice{}, false
	}
	return settings.ModelChoice{Provider: provider, Model: model, Thinking: thinking}, true
}

func encodeRoleModel(choice settings.ModelChoice) string {
	payload, _ := json.Marshal(choice)
	return string(payload)
}

// ApplyRole switches the session to a role model and thinking level.
// It tries each fallback in order when set_model fails and returns the last error.
func (m *Manager) ApplyRole(ctx context.Context, id, role string) (Model, error) {
	configured, ok := m.rolesFor(id)[role]
	if !ok || configured.Model.Empty() {
		return Model{}, fmt.Errorf("%w: %s", ErrRoleUnset, role)
	}
	chain := append([]settings.ModelChoice{configured.Model}, configured.Fallbacks...)
	var last error
	for _, choice := range chain {
		model, err := m.SetModel(ctx, id, choice.Provider, choice.Model)
		if err != nil {
			last = err
			continue
		}
		if choice.Thinking != "" {
			if err := m.SetThinking(ctx, id, choice.Thinking); err != nil {
				last = fmt.Errorf("%s %s: thinking %s: %w", model.Provider, model.ID, choice.Thinking, err)
				continue
			}
		}
		return model, nil
	}
	if last == nil {
		last = ErrRoleUnset
	}
	return Model{}, last
}

// GetCommands returns extension commands, prompt templates, and skills from pi.
func (m *Manager) GetCommands(ctx context.Context, id string) (RawJSON, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "get_commands"}, 20*time.Second)
	if err != nil {
		return nil, err
	}
	return RawJSON(resp.Data), nil
}

// GetStats returns token, cost, and context usage for the session.
func (m *Manager) GetStats(ctx context.Context, id string) (RawJSON, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "get_session_stats"}, 20*time.Second)
	if err != nil {
		return nil, err
	}
	return RawJSON(resp.Data), nil
}

// GetTree returns the session tree.
func (m *Manager) GetTree(ctx context.Context, id string) (RawJSON, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "get_tree"}, 30*time.Second)
	if err != nil {
		return nil, err
	}
	return RawJSON(resp.Data), nil
}

// GetEntries returns the append-only entries and the active leaf.
func (m *Manager) GetEntries(ctx context.Context, id string) (RawJSON, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "get_entries"}, 30*time.Second)
	if err != nil {
		return nil, err
	}
	return RawJSON(resp.Data), nil
}

// NewSession starts a fresh pi session in the same process and workspace.
func (m *Manager) NewSession(ctx context.Context, id string) (SessionInfo, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "new_session"}, 60*time.Second)
	if err != nil {
		return SessionInfo{}, err
	}
	if cancelled(resp) {
		return SessionInfo{}, errors.New("the new session was cancelled by an extension")
	}
	return m.refreshInfo(ctx, id)
}

// Fork creates a new independent session from an earlier user message.
func (m *Manager) Fork(ctx context.Context, id, entryID string) (SessionInfo, error) {
	if entryID == "" {
		return SessionInfo{}, errors.New("empty entry id")
	}
	resp, err := m.call(ctx, id, map[string]any{"type": "fork", "entryId": entryID}, 60*time.Second)
	if err != nil {
		return SessionInfo{}, err
	}
	if cancelled(resp) {
		return SessionInfo{}, errors.New("the fork was cancelled by an extension")
	}
	return m.refreshInfo(ctx, id)
}

// Clone copies the active branch into a new session.
func (m *Manager) Clone(ctx context.Context, id string) (SessionInfo, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "clone"}, 60*time.Second)
	if err != nil {
		return SessionInfo{}, err
	}
	if cancelled(resp) {
		return SessionInfo{}, errors.New("the clone was cancelled by an extension")
	}
	return m.refreshInfo(ctx, id)
}

// cancelled reports whether an extension cancelled a fork, clone, or new_session command.
func cancelled(resp Response) bool {
	var data struct {
		Cancelled bool `json:"cancelled"`
	}
	return json.Unmarshal(resp.Data, &data) == nil && data.Cancelled
}

// NavigateTree moves the active leaf through the bridge extension.
func (m *Manager) NavigateTree(ctx context.Context, id, entryID string, summarize bool) error {
	if entryID == "" {
		return errors.New("empty entry id")
	}
	message := "/pis-navigate " + entryID
	if summarize {
		message += " summarize"
	}
	resp, err := m.call(ctx, id, map[string]any{"type": "prompt", "message": message}, 120*time.Second)
	if err != nil {
		return err
	}
	var data struct {
		Disposition string `json:"disposition"`
	}
	_ = json.Unmarshal(resp.Data, &data)
	if data.Disposition != "handled" {
		return errors.New("tree navigation was not handled; restart the session to load the bridge")
	}
	return nil
}

func (m *Manager) refreshInfo(ctx context.Context, id string) (SessionInfo, error) {
	state, err := m.fetchState(ctx, id, 20*time.Second)
	if err != nil {
		return SessionInfo{}, err
	}
	m.applyState(id, state)
	return m.Info(id), nil
}

// Prompt sends a user message and returns the pi disposition.
func (m *Manager) Prompt(ctx context.Context, req PromptRequest) (PromptResult, error) {
	if strings.TrimSpace(req.Message) == "" && len(req.Images) == 0 {
		return PromptResult{}, errors.New("empty prompt")
	}
	command := map[string]any{"type": "prompt", "message": req.Message}
	if len(req.Images) > 0 {
		command["images"] = req.Images
	}
	if req.Behavior != "" {
		command["streamingBehavior"] = req.Behavior
	}
	// Record the settled counter before sending the prompt so a fast agent_settled
	// event cannot be overwritten with Streaming = true.
	m.mu.Lock()
	var settledBefore uint64
	if s := m.sessions[req.SessionID]; s != nil {
		settledBefore = s.settledSeq
	}
	m.mu.Unlock()
	resp, err := m.call(ctx, req.SessionID, command, 30*time.Second)
	if err != nil {
		return PromptResult{}, err
	}
	var data struct {
		Disposition string `json:"disposition"`
	}
	_ = json.Unmarshal(resp.Data, &data)
	if data.Disposition == "started" {
		m.mu.Lock()
		if s := m.sessions[req.SessionID]; s != nil && s.settledSeq == settledBefore {
			s.info.Streaming = true
		}
		m.mu.Unlock()
	}
	return PromptResult{Disposition: data.Disposition}, nil
}

// Abort stops the current operation in the session.
func (m *Manager) Abort(ctx context.Context, id string) error {
	_, err := m.call(ctx, id, map[string]any{"type": "abort"}, 60*time.Second)
	return err
}

// GetModels returns the models available to the session.
func (m *Manager) GetModels(ctx context.Context, id string) ([]Model, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "get_available_models"}, 30*time.Second)
	if err != nil {
		return nil, err
	}
	var data struct {
		Models []Model `json:"models"`
	}
	if err := json.Unmarshal(resp.Data, &data); err != nil {
		return nil, err
	}
	return data.Models, nil
}

// GetThinkingLevels returns the thinking levels supported by the current model.
func (m *Manager) GetThinkingLevels(ctx context.Context, id string) ([]string, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "get_available_thinking_levels"}, 15*time.Second)
	if err != nil {
		return nil, err
	}
	var data struct {
		Levels []string `json:"levels"`
	}
	if err := json.Unmarshal(resp.Data, &data); err != nil {
		return nil, err
	}
	return data.Levels, nil
}

// SetAutoCompaction enables or disables automatic context compaction.
func (m *Manager) SetAutoCompaction(ctx context.Context, id string, enabled bool) error {
	_, err := m.call(ctx, id, map[string]any{"type": "set_auto_compaction", "enabled": enabled}, 15*time.Second)
	return err
}

// SetModel switches the active model for the session.
func (m *Manager) SetModel(ctx context.Context, id, provider, model string) (Model, error) {
	resp, err := m.call(ctx, id, map[string]any{
		"type": "set_model", "provider": provider, "modelId": model,
	}, 20*time.Second)
	if err != nil {
		return Model{}, err
	}
	var out Model
	if err := json.Unmarshal(resp.Data, &out); err != nil {
		return Model{}, err
	}
	m.mu.Lock()
	if s := m.sessions[id]; s != nil {
		mcopy := out
		s.info.Model = &mcopy
	}
	m.mu.Unlock()
	return out, nil
}

// SetThinking switches the reasoning level for the session.
func (m *Manager) SetThinking(ctx context.Context, id, level string) error {
	_, err := m.call(ctx, id, map[string]any{"type": "set_thinking_level", "level": level}, 15*time.Second)
	if err == nil {
		m.mu.Lock()
		if s := m.sessions[id]; s != nil {
			s.info.Thinking = level
		}
		m.mu.Unlock()
	}
	return err
}

// SetName renames the active pi session.
func (m *Manager) SetName(ctx context.Context, id, name string) error {
	if strings.TrimSpace(name) == "" {
		return errors.New("empty session name")
	}
	_, err := m.call(ctx, id, map[string]any{"type": "set_session_name", "name": strings.TrimSpace(name)}, 15*time.Second)
	if err == nil {
		m.mu.Lock()
		if s := m.sessions[id]; s != nil {
			s.info.Name = strings.TrimSpace(name)
		}
		m.mu.Unlock()
	}
	return err
}

// Compact compacts the session context manually.
func (m *Manager) Compact(ctx context.Context, id string) (RawJSON, error) {
	resp, err := m.call(ctx, id, map[string]any{"type": "compact"}, 180*time.Second)
	if err != nil {
		return nil, err
	}
	return RawJSON(resp.Data), nil
}

// CompactWithFocus compacts the session context with custom summary instructions.
func (m *Manager) CompactWithFocus(ctx context.Context, id, focus string) (RawJSON, error) {
	body := map[string]any{"type": "compact"}
	if focus = strings.TrimSpace(focus); focus != "" {
		if len(focus) > 4000 {
			focus = focus[:4000]
		}
		body["customInstructions"] = focus
	}
	resp, err := m.call(ctx, id, body, 180*time.Second)
	if err != nil {
		return nil, err
	}
	return RawJSON(resp.Data), nil
}

func (m *Manager) call(ctx context.Context, id string, command map[string]any, timeout time.Duration) (Response, error) {
	m.mu.Lock()
	s := m.sessions[id]
	m.mu.Unlock()
	if s == nil || s.proc == nil {
		return Response{}, ErrNoSession
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	command["_timeout"] = timeout
	return s.proc.call(cctx, command)
}

// RespondUI sends a response to an extension dialog.
// Fire-and-forget requests do not expect a response.
func (m *Manager) RespondUI(ctx context.Context, sessionID string, resp UIResponse) error {
	if resp.ID == "" {
		return errors.New("empty extension UI id")
	}
	m.mu.Lock()
	s := m.sessions[sessionID]
	m.mu.Unlock()
	if s == nil || s.proc == nil {
		return ErrNoSession
	}
	command := map[string]any{"type": "extension_ui_response", "id": resp.ID}
	if resp.Value != nil {
		command["value"] = *resp.Value
	}
	if resp.Confirmed != nil {
		command["confirmed"] = *resp.Confirmed
	}
	if resp.Cancelled != nil {
		command["cancelled"] = *resp.Cancelled
	}
	return s.proc.write(command)
}

// ExportHtml asks the live pi process to export HTML next to the session file.
func (m *Manager) ExportHtml(ctx context.Context, path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	m.mu.Lock()
	var target string
	for id, s := range m.sessions {
		if sameFile(s.info.File, abs) {
			target = id
			break
		}
	}
	m.mu.Unlock()
	if target == "" {
		return "", errors.New("open the session before exporting it")
	}
	resp, err := m.call(ctx, target, map[string]any{"type": "export_html"}, 60*time.Second)
	if err != nil {
		return "", err
	}
	var data struct {
		Path string `json:"path"`
	}
	if err := json.Unmarshal(resp.Data, &data); err != nil {
		return "", err
	}
	return data.Path, nil
}
