package vibe

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"pis/internal/agent"
)

type fakeRunner struct {
	mu        sync.Mutex
	next      int
	started   []agent.StartRequest
	prompts   []agent.PromptRequest
	closed    []string
	startHook func(agent.StartRequest)
	startErr  func(agent.StartRequest) error
	promptErr func(agent.PromptRequest) error
}

func (f *fakeRunner) Start(_ context.Context, req agent.StartRequest) (agent.SessionInfo, error) {
	f.mu.Lock()
	hook := f.startHook
	errFn := f.startErr
	f.mu.Unlock()
	if hook != nil {
		hook(req)
	}
	if errFn != nil {
		if err := errFn(req); err != nil {
			return agent.SessionInfo{}, err
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.next++
	f.started = append(f.started, req)
	return agent.SessionInfo{ID: fmt.Sprintf("s-%d", f.next), File: fmt.Sprintf("s-%d.jsonl", f.next)}, nil
}

func (f *fakeRunner) Prompt(_ context.Context, req agent.PromptRequest) (agent.PromptResult, error) {
	f.mu.Lock()
	f.prompts = append(f.prompts, req)
	hook := f.promptErr
	f.mu.Unlock()
	if hook != nil {
		if err := hook(req); err != nil {
			return agent.PromptResult{}, err
		}
	}
	return agent.PromptResult{Disposition: "prompted"}, nil
}

func (f *fakeRunner) Close(id string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.closed = append(f.closed, id)
}

func (f *fakeRunner) closedList() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.closed...)
}

func (f *fakeRunner) sessions() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]string, 0, f.next)
	for i := 1; i <= f.next; i++ {
		out = append(out, fmt.Sprintf("s-%d", i))
	}
	return out
}

func raw(t *testing.T, value any) agent.RawJSON {
	t.Helper()
	data, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return agent.RawJSON(data)
}

func assistantEvent(t *testing.T, session, text string) agent.Event {
	return agent.Event{
		SessionID: session,
		Kind:      "event",
		Raw: raw(t, map[string]any{
			"type": "message_end",
			"message": map[string]any{
				"role":    "assistant",
				"content": []any{map[string]any{"type": "text", "text": text}},
			},
		}),
	}
}

func settledEvent(session string) agent.Event {
	return agent.Event{
		SessionID: session,
		Kind:      "event",
		Raw:       agent.RawJSON(`{"type":"agent_settled"}`),
	}
}

func waitFor(t *testing.T, check func() bool) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if check() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("condition did not become true")
}

func TestStartDispatchesParallelWorkersAndReviews(t *testing.T) {
	workspace := t.TempDir()
	runner := &fakeRunner{}
	svc := newWithRunner(runner)
	defer svc.Shutdown()
	run, err := svc.Start(context.Background(), workspace, "fix the bug", 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(run.Workers) != 2 || run.Status != StatusRunning {
		t.Fatalf("run = %+v", run)
	}
	if len(runner.started) != 2 || len(runner.prompts) != 2 {
		t.Fatalf("started=%d prompts=%d", len(runner.started), len(runner.prompts))
	}
	for _, prompt := range runner.prompts {
		if prompt.Message != "fix the bug" {
			t.Fatalf("worker prompt = %q", prompt.Message)
		}
	}
	if !runner.started[0].Internal || runner.started[0].Agent != "vibe" {
		t.Fatalf("worker request = %+v", runner.started[0])
	}
	svc.Observe(assistantEvent(t, "s-1", "worker one result"))
	svc.Observe(settledEvent("s-1"))
	svc.Observe(assistantEvent(t, "s-2", "worker two result"))
	svc.Observe(settledEvent("s-2"))
	waitFor(t, func() bool {
		runner.mu.Lock()
		prompted := len(runner.prompts)
		runner.mu.Unlock()
		r, err := svc.Get(run.ID)
		return err == nil && prompted >= 3 && r.ReviewerSession != "" && r.Status == StatusReview
	})
	got, _ := svc.Get(run.ID)
	if got.Workers[0].Output != "worker one result" || got.Workers[1].Output != "worker two result" {
		t.Fatalf("worker outputs = %+v", got.Workers)
	}
	if len(runner.started) != 3 || runner.started[2].Agent != "vibe-review" {
		t.Fatalf("reviewer request missing: %+v", runner.started)
	}
	reviewPrompt := runner.prompts[len(runner.prompts)-1].Message
	if !strings.Contains(reviewPrompt, "fix the bug") || !strings.Contains(reviewPrompt, "worker one result") || !strings.Contains(reviewPrompt, "worker two result") {
		t.Fatalf("review prompt = %q", reviewPrompt)
	}
	reviewerID := got.ReviewerSession
	svc.Observe(assistantEvent(t, reviewerID, "Both agree on the fix."))
	svc.Observe(settledEvent(reviewerID))
	got, _ = svc.Get(run.ID)
	if got.Status != StatusSettled || got.Review != "Both agree on the fix." {
		t.Fatalf("settled run = %+v", got)
	}
	// Reviewer closes once settled while workers stay alive for follow-up.
	waitFor(t, func() bool {
		for _, id := range runner.closedList() {
			if id == reviewerID {
				return true
			}
		}
		return false
	})
	for _, id := range runner.closedList() {
		if id == "s-1" || id == "s-2" {
			t.Fatalf("worker %s closed before stop: %v", id, runner.closedList())
		}
	}
	followed, err := svc.FollowUp(context.Background(), run.ID, "worker-2", "check edge cases")
	if err != nil {
		t.Fatal(err)
	}
	if followed.Status != StatusRunning || followed.Review != "" || followed.Workers[1].Output != "" {
		t.Fatalf("follow-up run = %+v", followed)
	}
	if last := runner.prompts[len(runner.prompts)-1]; last.SessionID != "s-2" || last.Message != "check edge cases" || last.Behavior != "" {
		t.Fatalf("follow-up prompt = %+v", last)
	}
	if err := svc.Stop(context.Background(), run.ID); err != nil {
		t.Fatal(err)
	}
	stopped, _ := svc.Get(run.ID)
	if stopped.Status != StatusStopped {
		t.Fatalf("status after stop = %q", stopped.Status)
	}
	if len(runner.closedList()) < 3 {
		t.Fatalf("closed sessions = %v", runner.closedList())
	}
}

func TestReviewerErrorClosesSession(t *testing.T) {
	workspace := t.TempDir()
	runner := &fakeRunner{}
	svc := newWithRunner(runner)
	defer svc.Shutdown()
	run, err := svc.Start(context.Background(), workspace, "fix the bug", 2)
	if err != nil {
		t.Fatal(err)
	}
	svc.Observe(settledEvent("s-1"))
	svc.Observe(settledEvent("s-2"))
	waitFor(t, func() bool {
		r, err := svc.Get(run.ID)
		return err == nil && r.ReviewerSession != "" && r.Status == StatusReview
	})
	got, _ := svc.Get(run.ID)
	reviewerID := got.ReviewerSession
	svc.Observe(agent.Event{SessionID: reviewerID, Kind: "error", Error: "provider overloaded"})
	waitFor(t, func() bool {
		for _, id := range runner.closedList() {
			if id == reviewerID {
				return true
			}
		}
		return false
	})
	got, _ = svc.Get(run.ID)
	if got.ReviewerSession != "" || got.Status != StatusSettled || got.Error != "provider overloaded" {
		t.Fatalf("unexpected run state after reviewer error: %+v", got)
	}
}

func TestStaleReviewFailureDoesNotFailFollowUp(t *testing.T) {
	runner := &fakeRunner{}
	started := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	runner.promptErr = func(req agent.PromptRequest) error {
		if req.SessionID != "s-3" {
			return nil
		}
		blocked := false
		once.Do(func() { blocked = true })
		if blocked {
			close(started)
			<-release
			return errors.New("review failed")
		}
		return nil
	}
	svc := newWithRunner(runner)
	defer svc.Shutdown()
	run, err := svc.Start(context.Background(), t.TempDir(), "task", 2)
	if err != nil {
		t.Fatal(err)
	}
	svc.Observe(settledEvent("s-1"))
	svc.Observe(settledEvent("s-2"))
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("review prompt did not start")
	}
	waitFor(t, func() bool {
		got, err := svc.Get(run.ID)
		return err == nil && got.ReviewerSession == "s-3"
	})
	if _, err := svc.FollowUp(context.Background(), run.ID, "worker-1", "again"); err != nil {
		t.Fatal(err)
	}
	close(release)
	time.Sleep(50 * time.Millisecond)
	got, err := svc.Get(run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != StatusRunning || got.ReviewerSession != "" {
		t.Fatalf("stale review failure changed the follow-up run: %+v", got)
	}
}

func TestFollowUpDuringReviewStartClosesStaleReviewer(t *testing.T) {
	runner := &fakeRunner{}
	entered := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	runner.startHook = func(req agent.StartRequest) {
		if req.Agent == "vibe-review" {
			once.Do(func() { close(entered) })
			<-release
		}
	}
	svc := newWithRunner(runner)
	defer svc.Shutdown()
	run, err := svc.Start(context.Background(), t.TempDir(), "task", 2)
	if err != nil {
		t.Fatal(err)
	}
	svc.Observe(settledEvent("s-1"))
	svc.Observe(settledEvent("s-2"))
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("review start did not begin")
	}
	if _, err := svc.FollowUp(context.Background(), run.ID, "worker-1", "again"); err != nil {
		t.Fatal(err)
	}
	close(release)
	waitFor(t, func() bool {
		for _, id := range runner.closedList() {
			if id == "s-3" {
				return true
			}
		}
		return false
	})
	got, err := svc.Get(run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != StatusRunning || got.ReviewerSession != "" {
		t.Fatalf("stale reviewer attach changed the run: %+v", got)
	}
	runner.mu.Lock()
	defer runner.mu.Unlock()
	for _, prompt := range runner.prompts {
		if prompt.SessionID == "s-3" {
			t.Fatalf("stale reviewer was prompted: %+v", prompt)
		}
	}
}

func TestStaleReviewStartFailureDoesNotFailFollowUp(t *testing.T) {
	runner := &fakeRunner{}
	entered := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	runner.startHook = func(req agent.StartRequest) {
		if req.Agent == "vibe-review" {
			once.Do(func() { close(entered) })
			<-release
		}
	}
	runner.startErr = func(req agent.StartRequest) error {
		if req.Agent == "vibe-review" {
			return errors.New("review start failed")
		}
		return nil
	}
	svc := newWithRunner(runner)
	defer svc.Shutdown()
	run, err := svc.Start(context.Background(), t.TempDir(), "task", 2)
	if err != nil {
		t.Fatal(err)
	}
	svc.Observe(settledEvent("s-1"))
	svc.Observe(settledEvent("s-2"))
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("review start did not begin")
	}
	if _, err := svc.FollowUp(context.Background(), run.ID, "worker-1", "again"); err != nil {
		t.Fatal(err)
	}
	close(release)
	time.Sleep(50 * time.Millisecond)
	got, err := svc.Get(run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != StatusRunning || got.ReviewerSession != "" || got.Error != "" {
		t.Fatalf("stale review start failure changed the follow-up run: %+v", got)
	}
}

func TestConcurrentReviewStartsKeepNewestReviewer(t *testing.T) {
	runner := &fakeRunner{}
	var hookMu sync.Mutex
	reviewStarts := 0
	enteredFirst := make(chan struct{})
	enteredSecond := make(chan struct{})
	releaseFirst := make(chan struct{})
	releaseSecond := make(chan struct{})
	var releaseFirstOnce sync.Once
	var releaseSecondOnce sync.Once
	t.Cleanup(func() {
		releaseFirstOnce.Do(func() { close(releaseFirst) })
		releaseSecondOnce.Do(func() { close(releaseSecond) })
	})
	runner.startHook = func(req agent.StartRequest) {
		if req.Agent != "vibe-review" {
			return
		}
		hookMu.Lock()
		reviewStarts++
		attempt := reviewStarts
		hookMu.Unlock()
		switch attempt {
		case 1:
			close(enteredFirst)
			<-releaseFirst
		case 2:
			close(enteredSecond)
			<-releaseSecond
		}
	}
	svc := newWithRunner(runner)
	defer svc.Shutdown()
	run, err := svc.Start(context.Background(), t.TempDir(), "task", 2)
	if err != nil {
		t.Fatal(err)
	}
	workerOne := run.Workers[0].SessionID
	svc.Observe(settledEvent("s-1"))
	svc.Observe(settledEvent("s-2"))
	select {
	case <-enteredFirst:
	case <-time.After(2 * time.Second):
		t.Fatal("first review start did not begin")
	}
	if _, err := svc.FollowUp(context.Background(), run.ID, workerOne, "again"); err != nil {
		t.Fatal(err)
	}
	svc.Observe(settledEvent(workerOne))
	select {
	case <-enteredSecond:
	case <-time.After(2 * time.Second):
		t.Fatal("second review start did not begin")
	}
	releaseFirstOnce.Do(func() { close(releaseFirst) })
	waitFor(t, func() bool {
		for _, id := range runner.closedList() {
			if id == "s-3" {
				return true
			}
		}
		return false
	})
	got, err := svc.Get(run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.ReviewerSession != "" || got.Status != StatusReview {
		t.Fatalf("stale reviewer attached while the new start was pending: %+v", got)
	}
	releaseSecondOnce.Do(func() { close(releaseSecond) })
	waitFor(t, func() bool {
		cur, err := svc.Get(run.ID)
		return err == nil && cur.ReviewerSession == "s-4"
	})
	got, err = svc.Get(run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.ReviewerSession != "s-4" {
		t.Fatalf("newest reviewer was not attached: %+v", got)
	}
	runner.mu.Lock()
	defer runner.mu.Unlock()
	for _, prompt := range runner.prompts {
		if prompt.SessionID == "s-3" {
			t.Fatalf("stale reviewer was prompted: %+v", prompt)
		}
	}
}

func TestFollowUpSteersRunningWorker(t *testing.T) {
	runner := &fakeRunner{}
	svc := newWithRunner(runner)
	defer svc.Shutdown()
	run, err := svc.Start(context.Background(), t.TempDir(), "task", 2)
	if err != nil {
		t.Fatal(err)
	}
	svc.Observe(agent.Event{
		SessionID: "s-1",
		Kind:      "event",
		Raw:       agent.RawJSON(`{"type":"agent_start"}`),
	})
	if _, err := svc.FollowUp(context.Background(), run.ID, "worker-1", "change direction"); err != nil {
		t.Fatal(err)
	}
	runner.mu.Lock()
	last := runner.prompts[len(runner.prompts)-1]
	runner.mu.Unlock()
	if last.SessionID != "s-1" || last.Behavior != "steer" {
		t.Fatalf("running follow-up prompt = %+v", last)
	}
}

func TestStartCarriesWorkspaceTrust(t *testing.T) {
	workspace := t.TempDir()
	runner := &fakeRunner{}
	svc := newWithRunner(runner)
	svc.SetTrusted(func(path string) bool { return path == workspace })
	defer svc.Shutdown()
	run, err := svc.Start(context.Background(), workspace, "fix the bug", 2)
	if err != nil {
		t.Fatal(err)
	}
	svc.Observe(assistantEvent(t, "s-1", "one"))
	svc.Observe(settledEvent("s-1"))
	svc.Observe(assistantEvent(t, "s-2", "two"))
	svc.Observe(settledEvent("s-2"))
	waitFor(t, func() bool {
		runner.mu.Lock()
		defer runner.mu.Unlock()
		return len(runner.started) >= 3 && len(runner.prompts) >= 3
	})
	for _, req := range runner.started {
		if !req.Trusted {
			t.Fatalf("trusted workspace request = %+v", req)
		}
	}
	if run.ID == "" {
		t.Fatal("empty run id")
	}

	plainRunner := &fakeRunner{}
	plain := newWithRunner(plainRunner)
	defer plain.Shutdown()
	if _, err := plain.Start(context.Background(), workspace, "fix the bug", 2); err != nil {
		t.Fatal(err)
	}
	for _, req := range plainRunner.started {
		if req.Trusted {
			t.Fatalf("untrusted workspace request = %+v", req)
		}
	}
}

func TestEvictionClosesOldSessions(t *testing.T) {
	runner := &fakeRunner{}
	svc := newWithRunner(runner)
	defer svc.Shutdown()
	workspace := t.TempDir()
	var first Run
	for i := range maxRuns + 1 {
		run, err := svc.Start(context.Background(), workspace, fmt.Sprintf("task %d", i), 2)
		if err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			first = run
		}
	}
	if _, err := svc.Get(first.ID); err == nil {
		t.Fatal("oldest run remained after eviction")
	}
	runner.mu.Lock()
	closed := append([]string(nil), runner.closed...)
	runner.mu.Unlock()
	closedSet := map[string]bool{}
	for _, id := range closed {
		closedSet[id] = true
	}
	for _, worker := range first.Workers {
		if !closedSet[worker.SessionID] {
			t.Fatalf("evicted worker %s was not closed: %v", worker.SessionID, closed)
		}
	}
}

func TestFollowUpPromptFailureMarksRunError(t *testing.T) {
	runner := &fakeRunner{}
	svc := newWithRunner(runner)
	defer svc.Shutdown()
	workspace := t.TempDir()
	run, err := svc.Start(context.Background(), workspace, "task", 2)
	if err != nil {
		t.Fatal(err)
	}
	svc.Observe(settledEvent("s-1"))
	svc.Observe(settledEvent("s-2"))
	waitFor(t, func() bool {
		got, err := svc.Get(run.ID)
		return err == nil && got.Status == StatusReview && got.ReviewerSession != ""
	})
	got, _ := svc.Get(run.ID)
	svc.Observe(settledEvent(got.ReviewerSession))
	waitFor(t, func() bool {
		got, err := svc.Get(run.ID)
		return err == nil && got.Status == StatusSettled
	})
	runner.mu.Lock()
	runner.promptErr = func(req agent.PromptRequest) error {
		if req.SessionID == "s-1" {
			return errors.New("worker process exited")
		}
		return nil
	}
	runner.mu.Unlock()
	if _, err := svc.FollowUp(context.Background(), run.ID, "worker-1", "check more"); err == nil {
		t.Fatal("failed prompt was accepted")
	}
	got, err = svc.Get(run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != StatusError || got.EndedAt.IsZero() || got.Workers[0].Status != WorkerError {
		t.Fatalf("failed follow-up run = %+v", got)
	}
	if _, err := svc.FollowUp(context.Background(), run.ID, "worker-1", "retry"); err == nil {
		t.Fatal("follow-up on failed run was accepted")
	}
}

func TestStartValidatesInput(t *testing.T) {
	workspace := t.TempDir()
	if _, err := New(nil).Start(context.Background(), workspace, "x", 2); err == nil {
		t.Fatal("nil manager accepted a run")
	}
	svc := newWithRunner(&fakeRunner{})
	if _, err := svc.Start(context.Background(), workspace, "", 2); err == nil {
		t.Fatal("empty prompt accepted")
	}
	if _, err := svc.Start(context.Background(), workspace, "x", 1); err == nil {
		t.Fatal("one worker accepted")
	}
	if _, err := svc.Start(context.Background(), filepath.Join(workspace, "missing"), "x", 2); err == nil {
		t.Fatal("missing workspace accepted")
	}
}
