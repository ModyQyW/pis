// Package vibe runs a team of parallel persistent pi workers from one prompt,
// then starts a reviewer session that compares their outputs. Worker sessions
// stay open for follow-up messages until the run is stopped.
package vibe

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"pis/internal/agent"
)

const (
	StatusRunning = "running"
	StatusReview  = "review"
	StatusSettled = "settled"
	StatusError   = "error"
	StatusStopped = "stopped"

	WorkerStarting = "starting"
	WorkerRunning  = "running"
	WorkerSettled  = "settled"
	WorkerError    = "error"
	WorkerStopped  = "stopped"

	minWorkers = 2
	maxWorkers = 8
	maxRuns    = 20
)

// Worker is one parallel session in a vibe run.
type Worker struct {
	ID        string `json:"id"`
	Index     int    `json:"index"`
	SessionID string `json:"sessionId"`
	File      string `json:"file,omitempty"`
	Status    string `json:"status"`
	Output    string `json:"output"`
	Error     string `json:"error,omitempty"`
}

// Run is one prompt dispatched to a worker team and its review.
type Run struct {
	ID        string    `json:"id"`
	Workspace string    `json:"workspace"`
	Prompt    string    `json:"prompt"`
	Status    string    `json:"status"`
	StartedAt time.Time `json:"startedAt"`
	EndedAt   time.Time `json:"endedAt,omitempty"`
	Workers   []Worker  `json:"workers"`
	Review    string    `json:"review"`
	// ReviewerSession is the internal pi session that wrote Review.
	ReviewerSession string `json:"reviewerSession,omitempty"`
	Error           string `json:"error,omitempty"`

	// reviewSeq invalidates a reviewer start after a follow-up resets the run.
	reviewSeq uint64
}

type runner interface {
	Start(ctx context.Context, req agent.StartRequest) (agent.SessionInfo, error)
	Prompt(ctx context.Context, req agent.PromptRequest) (agent.PromptResult, error)
	Close(id string)
}

type managerRunner struct{ mgr *agent.Manager }

func (r managerRunner) Start(ctx context.Context, req agent.StartRequest) (agent.SessionInfo, error) {
	return r.mgr.Start(ctx, req)
}

func (r managerRunner) Prompt(ctx context.Context, req agent.PromptRequest) (agent.PromptResult, error) {
	return r.mgr.Prompt(ctx, req)
}

func (r managerRunner) Close(id string) { r.mgr.Close(id) }

type sessionRef struct {
	runID   string
	worker  int
	review  bool
	stopped bool
}

// Service owns active and recent vibe runs.
type Service struct {
	runner  runner
	trusted func(string) bool

	mu       sync.Mutex
	runs     map[string]*Run
	order    []string
	sessions map[string]sessionRef
}

// SetTrusted sets the project trust check for new sessions. A trusted
// workspace lets pi load project resources and repository settings.
func (s *Service) SetTrusted(fn func(string) bool) { s.trusted = fn }

// New creates a vibe service backed by the manager. mgr may be nil in tests
// that only validate input.
func New(mgr *agent.Manager) *Service {
	if mgr == nil {
		return &Service{runner: nil, runs: map[string]*Run{}, sessions: map[string]sessionRef{}}
	}
	return newWithRunner(managerRunner{mgr: mgr})
}

func newWithRunner(r runner) *Service {
	return &Service{runner: r, runs: map[string]*Run{}, sessions: map[string]sessionRef{}}
}

func newID() string {
	return fmt.Sprintf("vibe-%d", time.Now().UnixNano())
}

// Start begins a run with workers parallel sessions. The workers stay open
// after they settle so FollowUp can continue any of them.
func (s *Service) Start(ctx context.Context, workspace, prompt string, workers int) (Run, error) {
	if s.runner == nil {
		return Run{}, errors.New("vibe runs are unavailable")
	}
	prompt = strings.TrimSpace(prompt)
	if prompt == "" {
		return Run{}, errors.New("a prompt is required")
	}
	if len(prompt) > 20_000 {
		return Run{}, errors.New("the prompt exceeds 20000 characters")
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
	if workers == 0 {
		workers = 3
	}
	if workers < minWorkers || workers > maxWorkers {
		return Run{}, fmt.Errorf("worker count must be between %d and %d", minWorkers, maxWorkers)
	}
	trusted := s.trusted != nil && s.trusted(abs)
	run := &Run{
		ID:        newID(),
		Workspace: abs,
		Prompt:    prompt,
		Status:    StatusRunning,
		StartedAt: time.Now().UTC(),
		Workers:   make([]Worker, workers),
	}
	startedSessions := []string{}
	fail := func(err error) (Run, error) {
		for _, id := range startedSessions {
			s.runner.Close(id)
		}
		return Run{}, err
	}
	for i := range workers {
		sys := fmt.Sprintf(
			"You are worker %d of %d in a PiS vibe team. Work on the task independently. Other workers do the same task in parallel. Do not assume access to their work. Report what you changed and how you checked it.",
			i+1, workers,
		)
		started, err := s.runner.Start(ctx, agent.StartRequest{
			Cwd:          abs,
			Name:         fmt.Sprintf("Vibe worker %d", i+1),
			SystemPrompt: sys,
			GuardPolicy:  "off",
			EnforceRules: true,
			Trusted:      trusted,
			Internal:     true,
			Agent:        "vibe",
		})
		if err != nil {
			return fail(err)
		}
		startedSessions = append(startedSessions, started.ID)
		run.Workers[i] = Worker{
			ID:        fmt.Sprintf("worker-%d", i+1),
			Index:     i,
			SessionID: started.ID,
			File:      started.File,
			Status:    WorkerStarting,
		}
	}
	s.mu.Lock()
	s.runs[run.ID] = run
	s.order = append([]string{run.ID}, s.order...)
	for i := range run.Workers {
		s.sessions[run.Workers[i].SessionID] = sessionRef{runID: run.ID, worker: i}
	}
	evicted := s.trimLocked()
	s.mu.Unlock()
	for _, id := range evicted {
		if id != "" {
			s.runner.Close(id)
		}
	}
	for i := range run.Workers {
		id := run.Workers[i].SessionID
		if _, err := s.runner.Prompt(ctx, agent.PromptRequest{SessionID: id, Message: prompt}); err != nil {
			s.mu.Lock()
			if r := s.runs[run.ID]; r != nil {
				r.Workers[i].Status = WorkerError
				r.Workers[i].Error = err.Error()
			}
			s.mu.Unlock()
		} else {
			s.mu.Lock()
			if r := s.runs[run.ID]; r != nil && r.Workers[i].Status == WorkerStarting {
				r.Workers[i].Status = WorkerRunning
			}
			s.mu.Unlock()
		}
	}
	s.mu.Lock()
	if cur := s.runs[run.ID]; cur != nil && cur.Status == StatusRunning && allWorkersTerminal(cur) {
		go s.startReview(run.ID)
	}
	s.mu.Unlock()
	runCopy, err := s.Get(run.ID)
	if err != nil {
		return Run{}, err
	}
	return runCopy, nil
}

func (s *Service) trimLocked() []string {
	var evicted []string
	for len(s.order) > maxRuns {
		id := s.order[len(s.order)-1]
		s.order = s.order[:len(s.order)-1]
		if run := s.runs[id]; run != nil {
			for _, w := range run.Workers {
				delete(s.sessions, w.SessionID)
				if w.SessionID != "" {
					evicted = append(evicted, w.SessionID)
				}
			}
			if run.ReviewerSession != "" {
				delete(s.sessions, run.ReviewerSession)
				evicted = append(evicted, run.ReviewerSession)
			}
			delete(s.runs, id)
		}
	}
	return evicted
}

func (s *Service) closeRun(runID string) []string {
	s.mu.Lock()
	run := s.runs[runID]
	if run == nil {
		s.mu.Unlock()
		return nil
	}
	ids := []string{}
	for _, w := range run.Workers {
		ids = append(ids, w.SessionID)
		delete(s.sessions, w.SessionID)
	}
	if run.ReviewerSession != "" {
		ids = append(ids, run.ReviewerSession)
		delete(s.sessions, run.ReviewerSession)
	}
	s.mu.Unlock()
	for _, id := range ids {
		if id != "" {
			s.runner.Close(id)
		}
	}
	return ids
}

// Clone copies a run and its workers for safe return to callers.
func cloneRun(run *Run) Run {
	out := *run
	out.Workers = append([]Worker(nil), run.Workers...)
	return out
}

// Runs returns runs newest first.
func (s *Service) Runs() []Run {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Run, 0, len(s.order))
	for _, id := range s.order {
		if run := s.runs[id]; run != nil {
			out = append(out, cloneRun(run))
		}
	}
	return out
}

// Get returns one run.
func (s *Service) Get(id string) (Run, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	run := s.runs[id]
	if run == nil {
		return Run{}, errors.New("vibe run not found")
	}
	return cloneRun(run), nil
}

// FollowUp sends a message to one settled or running worker. The worker
// output clears for the new turn and a new review starts after it settles.
func (s *Service) FollowUp(ctx context.Context, runID, workerID, message string) (Run, error) {
	if s.runner == nil {
		return Run{}, errors.New("vibe runs are unavailable")
	}
	message = strings.TrimSpace(message)
	if message == "" {
		return Run{}, errors.New("a message is required")
	}
	if len(message) > 20_000 {
		return Run{}, errors.New("the message exceeds 20000 characters")
	}
	s.mu.Lock()
	run := s.runs[runID]
	if run == nil {
		s.mu.Unlock()
		return Run{}, errors.New("vibe run not found")
	}
	idx := -1
	for i := range run.Workers {
		if run.Workers[i].ID == workerID || run.Workers[i].SessionID == workerID {
			idx = i
			break
		}
	}
	if idx < 0 {
		s.mu.Unlock()
		return Run{}, errors.New("worker not found")
	}
	if run.Status == StatusStopped {
		s.mu.Unlock()
		return Run{}, errors.New("vibe run is stopped")
	}
	if run.Status == StatusError {
		s.mu.Unlock()
		return Run{}, errors.New("vibe run failed; start a new run")
	}
	worker := &run.Workers[idx]
	if worker.Status == WorkerStopped || worker.Status == WorkerError {
		s.mu.Unlock()
		return Run{}, errors.New("worker is stopped or failed")
	}
	behavior := ""
	if worker.Status == WorkerStarting || worker.Status == WorkerRunning {
		behavior = "steer"
	}
	oldReviewer := run.ReviewerSession
	if oldReviewer != "" {
		delete(s.sessions, oldReviewer)
	}
	run.ReviewerSession = ""
	run.Review = ""
	run.Status = StatusRunning
	run.EndedAt = time.Time{}
	run.Error = ""
	worker.Output = ""
	worker.Error = ""
	worker.Status = WorkerRunning
	sessionID := worker.SessionID
	s.mu.Unlock()
	if oldReviewer != "" {
		s.runner.Close(oldReviewer)
	}
	if _, err := s.runner.Prompt(ctx, agent.PromptRequest{SessionID: sessionID, Message: message, Behavior: behavior}); err != nil {
		s.mu.Lock()
		if cur := s.runs[runID]; cur != nil && idx < len(cur.Workers) {
			cur.Workers[idx].Status = WorkerError
			cur.Workers[idx].Error = err.Error()
			if cur.Status == StatusRunning && allWorkersTerminal(cur) {
				cur.Status = StatusError
				cur.Error = err.Error()
				cur.EndedAt = time.Now().UTC()
			}
		}
		s.mu.Unlock()
		return Run{}, err
	}
	return s.Get(runID)
}

// Stop closes every worker and reviewer session in a run.
func (s *Service) Stop(ctx context.Context, runID string) error {
	_ = ctx
	s.mu.Lock()
	run := s.runs[runID]
	if run == nil {
		s.mu.Unlock()
		return errors.New("vibe run not found")
	}
	for i := range run.Workers {
		if run.Workers[i].Status != WorkerError {
			run.Workers[i].Status = WorkerStopped
		}
	}
	if run.Status != StatusSettled && run.Status != StatusError {
		run.Status = StatusStopped
		run.EndedAt = time.Now().UTC()
	}
	s.mu.Unlock()
	s.closeRun(runID)
	return nil
}

type rawMessage struct {
	Type    string `json:"type"`
	Message struct {
		Role    string          `json:"role"`
		Content json.RawMessage `json:"content"`
	} `json:"message"`
}

func assistantText(raw agent.RawJSON) string {
	if len(raw) == 0 {
		return ""
	}
	var msg rawMessage
	if json.Unmarshal(raw, &msg) != nil || msg.Type != "message_end" || msg.Message.Role != "assistant" {
		return ""
	}
	var text string
	if json.Unmarshal(msg.Message.Content, &text) == nil {
		return text
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(msg.Message.Content, &blocks) != nil {
		return ""
	}
	parts := []string{}
	for _, block := range blocks {
		if block.Type == "text" && block.Text != "" {
			parts = append(parts, block.Text)
		}
	}
	return strings.Join(parts, "\n")
}

func eventType(raw agent.RawJSON) string {
	if len(raw) == 0 {
		return ""
	}
	var head struct {
		Type string `json:"type"`
	}
	if json.Unmarshal(raw, &head) != nil {
		return ""
	}
	return head.Type
}

// Observe applies live session events to the matching worker or reviewer.
func (s *Service) Observe(ev agent.Event) {
	if ev.SessionID == "" {
		return
	}
	s.mu.Lock()
	ref, ok := s.sessions[ev.SessionID]
	if !ok {
		s.mu.Unlock()
		return
	}
	run := s.runs[ref.runID]
	if run == nil {
		s.mu.Unlock()
		return
	}
	startReview := false
	closeReviewer := ""
	switch ev.Kind {
	case "event":
		switch eventType(ev.Raw) {
		case "message_end":
			if text := assistantText(ev.Raw); text != "" {
				if ref.review {
					run.Review = text
				} else if ref.worker >= 0 && ref.worker < len(run.Workers) {
					run.Workers[ref.worker].Output = text
				}
			}
		case "agent_start":
			if ref.review {
				run.Status = StatusReview
			} else if ref.worker >= 0 && ref.worker < len(run.Workers) {
				if run.Workers[ref.worker].Status == WorkerStarting {
					run.Workers[ref.worker].Status = WorkerRunning
				}
			}
		case "agent_settled":
			if ref.review {
				if run.ReviewerSession == ev.SessionID {
					closeReviewer = ev.SessionID
					run.ReviewerSession = ""
					delete(s.sessions, ev.SessionID)
					run.Status = StatusSettled
					run.EndedAt = time.Now().UTC()
				}
			} else if ref.worker >= 0 && ref.worker < len(run.Workers) {
				if run.Workers[ref.worker].Status != WorkerStopped {
					run.Workers[ref.worker].Status = WorkerSettled
				}
				startReview = run.Status == StatusRunning && allWorkersTerminal(run)
			}
		}
	case "status":
		if ev.Status == "exited" {
			msg := ev.Error
			if msg == "" {
				msg = "session exited"
			}
			if ref.review {
				if run.ReviewerSession == ev.SessionID && run.Status == StatusReview {
					if msg != "" && msg != "session exited" {
						run.Error = msg
					}
					closeReviewer = ev.SessionID
					run.ReviewerSession = ""
					delete(s.sessions, ev.SessionID)
					run.Status = StatusSettled
					run.EndedAt = time.Now().UTC()
				}
			} else if ref.worker >= 0 && ref.worker < len(run.Workers) {
				if run.Workers[ref.worker].Status != WorkerStopped {
					run.Workers[ref.worker].Status = WorkerError
					run.Workers[ref.worker].Error = msg
				}
				startReview = run.Status == StatusRunning && allWorkersTerminal(run)
			}
		}
	case "error":
		if ref.review {
			if run.ReviewerSession == ev.SessionID {
				closeReviewer = ev.SessionID
				run.ReviewerSession = ""
				delete(s.sessions, ev.SessionID)
				run.Error = ev.Error
				run.Status = StatusSettled
				run.EndedAt = time.Now().UTC()
			}
		} else if ref.worker >= 0 && ref.worker < len(run.Workers) {
			run.Workers[ref.worker].Status = WorkerError
			run.Workers[ref.worker].Error = ev.Error
			startReview = run.Status == StatusRunning && allWorkersTerminal(run)
		}
	}
	runID := run.ID
	s.mu.Unlock()
	if closeReviewer != "" && s.runner != nil {
		// Follow-ups recreate the reviewer, so close the finished process off the observer goroutine.
		go s.runner.Close(closeReviewer)
	}
	if startReview {
		go s.startReview(runID)
	}
}

func allWorkersTerminal(run *Run) bool {
	for _, w := range run.Workers {
		if w.Status != WorkerSettled && w.Status != WorkerError && w.Status != WorkerStopped {
			return false
		}
	}
	return true
}

func (s *Service) startReview(runID string) {
	s.mu.Lock()
	run := s.runs[runID]
	if run == nil || run.Status != StatusRunning || run.ReviewerSession != "" {
		s.mu.Unlock()
		return
	}
	if s.runner == nil {
		s.mu.Unlock()
		return
	}
	prompt := run.Prompt
	workspace := run.Workspace
	sections := make([]string, 0, len(run.Workers))
	for _, w := range run.Workers {
		text := w.Output
		if text == "" {
			text = "(no output)"
		}
		if w.Error != "" {
			text += "\nError: " + w.Error
		}
		sections = append(sections, fmt.Sprintf("## Worker %d (%s)\n\n%s", w.Index+1, w.Status, text))
	}
	run.reviewSeq++
	seq := run.reviewSeq
	run.Status = StatusReview
	s.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	trusted := s.trusted != nil && s.trusted(workspace)
	started, err := s.runner.Start(ctx, agent.StartRequest{
		Cwd:          workspace,
		Name:         "Vibe review",
		SystemPrompt: "You review the outputs of parallel workers that worked on the same task. Compare their results. Report agreements, conflicts, missing work, and the next step. Read the workspace when needed. Do not edit files.",
		Tools:        []string{"read", "grep", "find", "ls"},
		GuardPolicy:  "off",
		EnforceRules: true,
		Trusted:      trusted,
		Internal:     true,
		Agent:        "vibe-review",
	})
	if err != nil {
		s.mu.Lock()
		if cur := s.runs[runID]; cur != nil && cur.Status == StatusReview && cur.reviewSeq == seq && cur.ReviewerSession == "" {
			cur.Status = StatusError
			cur.Error = err.Error()
			cur.EndedAt = time.Now().UTC()
		}
		s.mu.Unlock()
		return
	}
	s.mu.Lock()
	cur := s.runs[runID]
	if cur == nil || cur.Status != StatusReview || cur.reviewSeq != seq || cur.ReviewerSession != "" {
		s.mu.Unlock()
		s.runner.Close(started.ID)
		return
	}
	cur.ReviewerSession = started.ID
	s.sessions[started.ID] = sessionRef{runID: runID, review: true, worker: -1}
	s.mu.Unlock()
	message := "Task:\n\n" + prompt + "\n\nWorker outputs:\n\n" + strings.Join(sections, "\n\n")
	if _, err := s.runner.Prompt(ctx, agent.PromptRequest{SessionID: started.ID, Message: message}); err != nil {
		owned := false
		s.mu.Lock()
		if cur := s.runs[runID]; cur != nil && cur.Status == StatusReview && cur.ReviewerSession == started.ID {
			cur.Status = StatusError
			cur.Error = err.Error()
			cur.EndedAt = time.Now().UTC()
			delete(s.sessions, started.ID)
			owned = true
		}
		s.mu.Unlock()
		if owned {
			s.runner.Close(started.ID)
		}
	}
}

// Shutdown stops every live run session.
func (s *Service) Shutdown() {
	s.mu.Lock()
	ids := append([]string(nil), s.order...)
	s.mu.Unlock()
	for _, id := range ids {
		_ = s.Stop(context.Background(), id)
	}
}
