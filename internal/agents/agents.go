// Package agents defines named child agents and runs them through the same
// agent manager as chat sessions. Definitions live in one JSON file; a run is
// an internal pi session whose work the Agents view can watch, steer, and
// stop. The package also serves a loopback endpoint so a pi session can start
// another agent through the bridge tool.
package agents

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"pis/internal/agent"
	"pis/internal/gitx"
	"pis/internal/settings"
)

// Definition is one named agent.
type Definition struct {
	ID           string            `json:"id"`
	Name         string            `json:"name"`
	Instructions string            `json:"instructions"`
	Tools        []string          `json:"tools"`
	Model        agent.ModelChoice `json:"model"`
	Enabled      bool              `json:"enabled"`
	// MaxCost stops the run when its reported cost reaches this USD amount.
	// Zero disables the limit.
	MaxCost float64 `json:"maxCost,omitempty"`
	// Worktree runs the agent in a new linked worktree and branch.
	Worktree bool `json:"worktree,omitempty"`
}

// Run is one started agent.
type Run struct {
	ID           string    `json:"id"`
	DefinitionID string    `json:"definitionId"`
	Name         string    `json:"name"`
	Task         string    `json:"task"`
	Workspace    string    `json:"workspace"`
	SessionID    string    `json:"sessionId"`
	File         string    `json:"file,omitempty"`
	Status       string    `json:"status"`
	StartedAt    time.Time `json:"startedAt"`
	EndedAt      time.Time `json:"endedAt,omitempty"`
	Cost         float64   `json:"cost"`
	Tokens       int       `json:"tokens"`
	Error        string    `json:"error,omitempty"`
	Output       string    `json:"output,omitempty"`
	// Depth is 0 for an agent the user started and grows for nested agents.
	Depth int `json:"depth"`
	// MaxCost is the run cost limit in USD. Zero means no limit.
	MaxCost float64 `json:"maxCost,omitempty"`
	// Worktree and Branch identify the isolated checkout when enabled.
	Worktree string `json:"worktree,omitempty"`
	Branch   string `json:"branch,omitempty"`
	// ownerSession is the live session that requested this run through the
	// bridge endpoint. User-started runs have no owner.
	ownerSession string
}

const (
	StatusStarting = "starting"
	StatusRunning  = "running"
	StatusSettled  = "settled"
	StatusStopped  = "stopped"
	StatusError    = "error"
)

// maxDepth bounds nested agent starts.
const maxDepth = 2

const (
	maxDefinitions  = 50
	maxName         = 60
	maxInstructions = 20_000
	maxTools        = 30
	maxRuns         = 100
)

var toolName = regexp.MustCompile(`^[A-Za-z0-9_.:-]+$`)

// Store owns the agent definition file.
type Store struct {
	path string
	mu   sync.Mutex
}

// OpenStore opens or creates the definition file at path.
func OpenStore(path string) *Store { return &Store{path: path} }

func (s *Store) load() ([]Definition, bool, error) {
	data, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return builtins(), false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("read agents: %w", err)
	}
	var defs []Definition
	if err := json.Unmarshal(data, &defs); err != nil {
		return nil, true, fmt.Errorf("parse agents: %w", err)
	}
	return defs, true, nil
}

// List returns the definitions. A fresh install receives three examples so
// the Agents view is usable before the user writes anything.
func (s *Store) List() ([]Definition, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	defs, exists, err := s.load()
	if err != nil {
		return nil, err
	}
	if !exists {
		if err := s.write(defs); err != nil {
			return nil, err
		}
	}
	return defs, nil
}

// Save adds or replaces one definition and returns the stored value.
func (s *Store) Save(def Definition) (Definition, error) {
	def.Name = strings.TrimSpace(def.Name)
	def.Instructions = strings.TrimSpace(def.Instructions)
	def.Model.Provider = strings.TrimSpace(def.Model.Provider)
	def.Model.Model = strings.TrimSpace(def.Model.Model)
	def.Tools = cleanTools(def.Tools)
	if def.Name == "" || len(def.Name) > maxName {
		return Definition{}, fmt.Errorf("an agent name is required and must be at most %d characters", maxName)
	}
	if len(def.Instructions) > maxInstructions {
		return Definition{}, fmt.Errorf("agent instructions exceed %d characters", maxInstructions)
	}
	if len(def.Tools) > maxTools {
		return Definition{}, fmt.Errorf("an agent can have at most %d tools", maxTools)
	}
	if (def.Model.Provider == "") != (def.Model.Model == "") {
		return Definition{}, errors.New("a model needs both a provider and a model id")
	}
	if !settings.ValidThinking(def.Model.Thinking) {
		return Definition{}, errors.New("unknown thinking level")
	}
	if def.MaxCost < 0 || def.MaxCost > 10000 {
		return Definition{}, errors.New("the cost limit must be between 0 and 10000")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	defs, _, err := s.load()
	if err != nil {
		return Definition{}, err
	}
	if def.ID == "" {
		def.ID = newID()
		seen := map[string]bool{}
		for _, existing := range defs {
			seen[existing.ID] = true
		}
		for seen[def.ID] {
			def.ID = newID()
		}
	}
	replaced := false
	for i := range defs {
		if defs[i].ID == def.ID {
			defs[i] = def
			replaced = true
			break
		}
	}
	if !replaced {
		if len(defs) >= maxDefinitions {
			return Definition{}, fmt.Errorf("at most %d agents are supported", maxDefinitions)
		}
		defs = append(defs, def)
	}
	if err := s.write(defs); err != nil {
		return Definition{}, err
	}
	return def, nil
}

// Remove deletes one definition. Unknown ids are not an error.
func (s *Store) Remove(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	defs, _, err := s.load()
	if err != nil {
		return err
	}
	out := defs[:0]
	for _, def := range defs {
		if def.ID != id {
			out = append(out, def)
		}
	}
	return s.write(out)
}

func (s *Store) write(defs []Definition) error {
	if defs == nil {
		defs = []Definition{}
	}
	data, err := json.MarshalIndent(defs, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.path), ".agents-*.json")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(name, 0o600); err != nil {
		return err
	}
	return os.Rename(name, s.path)
}

func cleanTools(in []string) []string {
	out := make([]string, 0, len(in))
	seen := map[string]bool{}
	for _, name := range in {
		name = strings.TrimSpace(name)
		if name == "" || seen[name] || !toolName.MatchString(name) {
			continue
		}
		seen[name] = true
		out = append(out, name)
	}
	return out
}

func builtins() []Definition {
	return []Definition{
		{
			ID:    "scout",
			Name:  "Scout",
			Tools: []string{"read", "grep", "find", "ls"},
			Instructions: "Explore the workspace and return a compact map: relevant files, entry points, data flow, and risks. " +
				"Read only. Do not edit files or run commands that change the repository.",
			Enabled: true,
		},
		{
			ID:    "reviewer",
			Name:  "Reviewer",
			Tools: []string{"read", "grep", "find", "ls"},
			Instructions: "Review the task result and the working tree for bugs, risks, and missing tests. " +
				"Read only. Report each finding with a file and line. Do not edit files.",
			Enabled: true,
		},
		{
			ID:    "worker",
			Name:  "Worker",
			Tools: []string{"read", "grep", "find", "ls", "edit", "write", "multi_edit", "bash"},
			Instructions: "Implement the task in the workspace. Run the project's checks. " +
				"Report changed files and the checks you ran. Ask instead of guessing when a decision is unclear.",
			Enabled: true,
		},
	}
}

type runner interface {
	Start(ctx context.Context, req agent.StartRequest) (agent.SessionInfo, error)
	Prompt(ctx context.Context, req agent.PromptRequest) (agent.PromptResult, error)
	Abort(ctx context.Context, id string) error
	Close(id string)
}

// Service starts and tracks agent runs.
type Service struct {
	runner    runner
	store     *Store
	trusted   func(string) bool
	webSearch func() bool

	mu   sync.Mutex
	runs map[string]*Run
	// order keeps run ids newest first.
	order []string
}

// New creates the service. mgr may be nil in tests; StartRun then fails.
func New(mgr *agent.Manager, store *Store) *Service {
	var r runner
	if mgr != nil {
		r = mgr
	}
	return &Service{runner: r, store: store, runs: map[string]*Run{}}
}

// SetTrusted sets the project trust check for new runs. A trusted workspace
// lets pi load project resources and repository settings for the child.
func (s *Service) SetTrusted(fn func(string) bool) { s.trusted = fn }

// SetWebSearch sets the opt-in web search check for new runs.
func (s *Service) SetWebSearch(fn func() bool) { s.webSearch = fn }

// Definitions returns the saved agent definitions.
func (s *Service) Definitions() ([]Definition, error) { return s.store.List() }

// SaveDefinition validates and stores one definition.
func (s *Service) SaveDefinition(def Definition) (Definition, error) {
	return s.store.Save(def)
}

// RemoveDefinition deletes one definition.
func (s *Service) RemoveDefinition(id string) error { return s.store.Remove(id) }

// StartRun starts a named agent on task in workspace. parent is the app
// session id that asked for it, or empty for a direct start.
func (s *Service) StartRun(ctx context.Context, defID, task, workspace, parent string) (Run, error) {
	if s.runner == nil {
		return Run{}, errors.New("agent runs are unavailable")
	}
	task = strings.TrimSpace(task)
	if task == "" {
		return Run{}, errors.New("a task is required")
	}
	if len(task) > 20_000 {
		return Run{}, errors.New("the task exceeds 20000 characters")
	}
	workspace = strings.TrimSpace(workspace)
	if workspace == "" {
		return Run{}, errors.New("a workspace is required")
	}
	abs, err := filepath.Abs(workspace)
	if err != nil {
		return Run{}, err
	}
	info, err := os.Stat(abs)
	if err != nil || !info.IsDir() {
		return Run{}, errors.New("the workspace is not a directory")
	}
	defs, err := s.store.List()
	if err != nil {
		return Run{}, err
	}
	var def *Definition
	for i := range defs {
		if defs[i].ID == defID || strings.EqualFold(defs[i].Name, defID) {
			def = &defs[i]
			break
		}
	}
	if def == nil {
		return Run{}, errors.New("agent not found")
	}
	if !def.Enabled {
		return Run{}, errors.New("this agent is disabled")
	}
	depth := 0
	if parent != "" {
		s.mu.Lock()
		for _, run := range s.runs {
			if run.SessionID == parent {
				depth = run.Depth + 1
				break
			}
		}
		s.mu.Unlock()
	}
	if depth > maxDepth {
		return Run{}, fmt.Errorf("nested agents stop at depth %d", maxDepth)
	}
	tools := append([]string(nil), def.Tools...)
	if len(tools) > 0 {
		for _, name := range []string{"pis_agent", "pis_web_fetch", "pis_read_document"} {
			if !contains(tools, name) {
				tools = append(tools, name)
			}
		}
		if s.webSearch != nil && s.webSearch() && !contains(tools, "pis_web_search") {
			tools = append(tools, "pis_web_search")
		}
	}
	runID := newID()
	runWorkspace := abs
	worktreePath := ""
	branch := ""
	if def.Worktree {
		worktreePath = filepath.Join(filepath.Dir(s.store.path), "agent-worktrees", runID)
		branch = "pis-agent/" + runID
		if err := gitx.New().AddWorktree(ctx, abs, worktreePath, branch, true); err != nil {
			return Run{}, fmt.Errorf("create agent worktree: %w", err)
		}
		runWorkspace = worktreePath
	}
	// A worktree is a new path with its own HEAD resources. Check trust for
	// the run workspace, not the source workspace.
	trusted := s.trusted != nil && s.trusted(runWorkspace)
	cleanupWorktree := func() {
		if worktreePath != "" {
			_ = gitx.New().RemoveWorktree(context.Background(), abs, worktreePath, true)
		}
		if branch != "" {
			_ = gitx.DeleteBranch(context.Background(), abs, branch)
		}
	}
	req := agent.StartRequest{
		Cwd:          runWorkspace,
		Name:         def.Name,
		SystemPrompt: def.Instructions,
		Tools:        tools,
		Role:         "task",
		GuardPolicy:  "off",
		EnforceRules: true,
		Trusted:      trusted,
		Parent:       parent,
		Internal:     true,
		Agent:        def.ID,
	}
	if def.Model.Provider != "" && def.Model.Model != "" {
		model := def.Model
		req.Model = &model
	}
	started, err := s.runner.Start(ctx, req)
	if err != nil {
		cleanupWorktree()
		return Run{}, err
	}
	run := Run{
		ID:           runID,
		DefinitionID: def.ID,
		Name:         def.Name,
		Task:         task,
		Workspace:    runWorkspace,
		SessionID:    started.ID,
		File:         started.File,
		Status:       StatusStarting,
		StartedAt:    time.Now(),
		Depth:        depth,
		MaxCost:      def.MaxCost,
		Worktree:     worktreePath,
		Branch:       branch,
		ownerSession: parent,
	}
	s.mu.Lock()
	s.runs[run.ID] = &run
	s.order = append([]string{run.ID}, s.order...)
	evicted := s.trimLocked()
	s.mu.Unlock()
	for _, id := range evicted {
		s.runner.Close(id)
	}
	if _, err := s.runner.Prompt(ctx, agent.PromptRequest{SessionID: started.ID, Message: task}); err != nil {
		s.mu.Lock()
		delete(s.runs, run.ID)
		order := s.order[:0]
		for _, id := range s.order {
			if id != run.ID {
				order = append(order, id)
			}
		}
		s.order = order
		s.mu.Unlock()
		s.runner.Close(started.ID)
		cleanupWorktree()
		return Run{}, err
	}
	s.mu.Lock()
	if current := s.runs[run.ID]; current != nil {
		if current.Status == StatusStarting {
			current.Status = StatusRunning
		}
		run = *current
	}
	s.mu.Unlock()
	return run, nil
}

// Runs returns runs newest first.
func (s *Service) Runs() []Run {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Run, 0, len(s.order))
	for _, id := range s.order {
		if run := s.runs[id]; run != nil {
			out = append(out, *run)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].StartedAt.After(out[j].StartedAt) })
	return out
}

// Steer sends a message to a running agent.
func (s *Service) Steer(ctx context.Context, runID, message string) error {
	if s.runner == nil {
		return errors.New("agent runs are unavailable")
	}
	if strings.TrimSpace(message) == "" {
		return errors.New("an empty steering message")
	}
	s.mu.Lock()
	run := s.runs[runID]
	if run == nil {
		s.mu.Unlock()
		return errors.New("run not found")
	}
	status := run.Status
	sessionID := run.SessionID
	s.mu.Unlock()
	if status != StatusRunning && status != StatusStarting {
		return errors.New("the run is not active")
	}
	_, err := s.runner.Prompt(ctx, agent.PromptRequest{
		SessionID: sessionID,
		Message:   message,
		Behavior:  "steer",
	})
	return err
}

// Stop aborts and closes a run.
func (s *Service) Stop(ctx context.Context, runID string) error {
	if s.runner == nil {
		return errors.New("agent runs are unavailable")
	}
	s.mu.Lock()
	run := s.runs[runID]
	if run == nil {
		s.mu.Unlock()
		return errors.New("run not found")
	}
	sessionID := run.SessionID
	active := run.Status == StatusRunning || run.Status == StatusStarting
	if active {
		run.Status = StatusStopped
		run.EndedAt = time.Now()
	}
	output := run.Output
	file := run.File
	s.mu.Unlock()
	if active {
		_ = s.runner.Abort(ctx, sessionID)
	}
	s.runner.Close(sessionID)
	if active && output == "" && file != "" {
		if text, err := lastAssistantText(file); err == nil {
			s.mu.Lock()
			if run := s.runs[runID]; run != nil && run.Output == "" {
				run.Output = text
			}
			s.mu.Unlock()
		}
	}
	return nil
}

// Output returns the last assistant text of a run.
func (s *Service) Output(runID string) (string, error) {
	s.mu.Lock()
	run := s.runs[runID]
	if run == nil {
		s.mu.Unlock()
		return "", errors.New("run not found")
	}
	output := run.Output
	file := run.File
	s.mu.Unlock()
	if output != "" || file == "" {
		return output, nil
	}
	return lastAssistantText(file)
}

// Observe folds one manager event into the run table.
func (s *Service) Observe(ev agent.Event) {
	var head struct {
		Type string `json:"type"`
	}
	if ev.Kind == "event" && len(ev.Raw) > 0 {
		_ = json.Unmarshal(ev.Raw, &head)
	}
	var settledFile string
	var settledID string
	var settledSession string
	var stopSession string
	s.mu.Lock()
	run := s.runForSessionLocked(ev.SessionID)
	if run == nil {
		s.mu.Unlock()
		return
	}
	switch {
	case ev.Kind == "status" && ev.Status == "exited":
		if run.Status == StatusRunning || run.Status == StatusStarting {
			run.Status = StatusError
			run.Error = ev.Error
			run.EndedAt = time.Now()
		}
	case ev.Kind == "status" && ev.Status == "spend-cap":
		run.Status = StatusError
		run.Error = ev.Error
		run.EndedAt = time.Now()
	case ev.Kind == "event" && head.Type == "agent_start":
		run.Status = StatusRunning
	case ev.Kind == "event" && head.Type == "message_end":
		if cost, tokens := agent.AssistantUsage(ev.Raw); cost > 0 || tokens > 0 {
			run.Cost += cost
			run.Tokens += tokens
		}
		if run.MaxCost > 0 && run.Cost >= run.MaxCost &&
			(run.Status == StatusRunning || run.Status == StatusStarting) {
			run.Status = StatusError
			run.Error = fmt.Sprintf("cost limit reached ($%.4f); the run stopped", run.MaxCost)
			run.EndedAt = time.Now()
			stopSession = run.SessionID
		}
	case ev.Kind == "event" && head.Type == "agent_settled":
		if run.Status == StatusRunning || run.Status == StatusStarting {
			run.Status = StatusSettled
			run.EndedAt = time.Now()
			settledFile = run.File
			settledID = run.ID
			settledSession = run.SessionID
		}
	}
	s.mu.Unlock()
	if stopSession != "" && s.runner != nil {
		// Close off the observer goroutine so the global event coalescer never stalls.
		go s.runner.Close(stopSession)
	}
	if settledSession != "" && s.runner != nil {
		// A settled run does not need its pi process. Output is read from the
		// session file, so close the process and free its memory.
		go s.runner.Close(settledSession)
	}
	if settledID != "" {
		go func() {
			text, err := lastAssistantText(settledFile)
			if err != nil {
				return
			}
			s.mu.Lock()
			if run := s.runs[settledID]; run != nil && run.Output == "" {
				run.Output = text
			}
			s.mu.Unlock()
		}()
	}
}

func (s *Service) runForSessionLocked(sessionID string) *Run {
	for _, run := range s.runs {
		if run.SessionID == sessionID {
			return run
		}
	}
	return nil
}

// trimLocked drops the oldest run records and returns the session ids of the
// dropped runs so the caller can close them after it releases the lock.
func (s *Service) trimLocked() []string {
	if len(s.order) <= maxRuns {
		return nil
	}
	keep := s.order[:maxRuns]
	var evicted []string
	for _, id := range s.order[maxRuns:] {
		if run := s.runs[id]; run != nil {
			evicted = append(evicted, run.SessionID)
		}
		delete(s.runs, id)
	}
	s.order = keep
	return evicted
}

// Handler authenticates and routes the loopback requests used by the bridge.
// sessionByToken resolves a per-session bearer token to the caller's session ID
// and workspace. Every run request stays inside that session's workspace and
// can only reach runs that session started.
func (s *Service) Handler(sessionByToken func(string) (string, string, bool)) http.Handler {
	type requestScope struct {
		sessionID string
		workspace string
	}
	type scopeKey struct{}
	mux := http.NewServeMux()
	mux.HandleFunc("/definitions", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeError(w, http.StatusMethodNotAllowed, "use GET")
			return
		}
		defs, err := s.Definitions()
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, defs)
	})
	mux.HandleFunc("/spawn", func(w http.ResponseWriter, r *http.Request) {
		if s.runner == nil {
			writeError(w, http.StatusServiceUnavailable, "agent runs are unavailable")
			return
		}
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "use POST")
			return
		}
		var body struct {
			Agent string `json:"agent"`
			Task  string `json:"task"`
		}
		if !decodeBody(w, r, &body) {
			return
		}
		scope := r.Context().Value(scopeKey{}).(requestScope)
		ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
		defer cancel()
		run, err := s.StartRun(ctx, body.Agent, body.Task, scope.workspace, scope.sessionID)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, run)
	})
	mux.HandleFunc("/run", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeError(w, http.StatusMethodNotAllowed, "use GET")
			return
		}
		scope := r.Context().Value(scopeKey{}).(requestScope)
		id := r.URL.Query().Get("id")
		s.mu.Lock()
		run := s.runs[id]
		var out Run
		owned := run != nil && run.ownerSession == scope.sessionID
		if owned {
			out = *run
		}
		s.mu.Unlock()
		if !owned {
			writeError(w, http.StatusNotFound, "run not found")
			return
		}
		writeJSON(w, http.StatusOK, out)
	})
	mux.HandleFunc("/steer", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "use POST")
			return
		}
		var body struct {
			ID      string `json:"id"`
			Message string `json:"message"`
		}
		if !decodeBody(w, r, &body) {
			return
		}
		scope := r.Context().Value(scopeKey{}).(requestScope)
		if !s.ownsRun(body.ID, scope.sessionID) {
			writeError(w, http.StatusNotFound, "run not found")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		if err := s.Steer(ctx, body.ID, body.Message); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})
	mux.HandleFunc("/stop", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "use POST")
			return
		}
		var body struct {
			ID string `json:"id"`
		}
		if !decodeBody(w, r, &body) {
			return
		}
		scope := r.Context().Value(scopeKey{}).(requestScope)
		if !s.ownsRun(body.ID, scope.sessionID) {
			writeError(w, http.StatusNotFound, "run not found")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		if err := s.Stop(ctx, body.ID); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})
	mux.HandleFunc("/output", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeError(w, http.StatusMethodNotAllowed, "use GET")
			return
		}
		scope := r.Context().Value(scopeKey{}).(requestScope)
		id := r.URL.Query().Get("id")
		if !s.ownsRun(id, scope.sessionID) {
			writeError(w, http.StatusNotFound, "run not found")
			return
		}
		text, err := s.Output(id)
		if err != nil {
			writeError(w, http.StatusNotFound, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"output": text})
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token := r.Header.Get("X-Pis-Token")
		if token == "" || sessionByToken == nil {
			writeError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		sessionID, workspace, ok := sessionByToken(token)
		if !ok || sessionID == "" || workspace == "" {
			writeError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		ctx := context.WithValue(r.Context(), scopeKey{}, requestScope{sessionID: sessionID, workspace: workspace})
		mux.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (s *Service) ownsRun(runID, ownerSession string) bool {
	if ownerSession == "" {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	run := s.runs[runID]
	return run != nil && run.ownerSession == ownerSession
}

func decodeBody(w http.ResponseWriter, r *http.Request, out any) bool {
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(out); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

// lastAssistantText reads the last assistant text from a session file. It
// scans the file tail only; a complete transcript is not needed here.
func lastAssistantText(path string) (string, error) {
	if path == "" {
		return "", nil
	}
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return "", err
	}
	const window = 512 * 1024
	start := int64(0)
	if info.Size() > window {
		start = info.Size() - window
	}
	if _, err := f.Seek(start, io.SeekStart); err != nil {
		return "", err
	}
	data, err := io.ReadAll(f)
	if err != nil {
		return "", err
	}
	text := ""
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		var entry struct {
			Type    string `json:"type"`
			Message struct {
				Role    string          `json:"role"`
				Content json.RawMessage `json:"content"`
			} `json:"message"`
		}
		if json.Unmarshal([]byte(line), &entry) != nil || entry.Message.Role != "assistant" {
			continue
		}
		if block := contentText(entry.Message.Content); block != "" {
			text = block
		}
	}
	return text, nil
}

func contentText(raw json.RawMessage) string {
	var parts []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &parts) != nil {
		return ""
	}
	var out []string
	for _, part := range parts {
		if part.Type == "text" && part.Text != "" {
			out = append(out, part.Text)
		}
	}
	return strings.Join(out, "\n")
}

func contains(list []string, value string) bool {
	for _, item := range list {
		if item == value {
			return true
		}
	}
	return false
}

func newID() string {
	var b [12]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("a%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b[:])
}
