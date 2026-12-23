package agent

import (
	"encoding/json"
	"fmt"
	"log"
	"time"
)

// observe updates session state, spend cap tracking, and usage logging from pi events.
// It never logs event contents.
func (m *Manager) observe(id string, raw []byte) {
	var head struct {
		Type string `json:"type"`
		Name string `json:"name"`
	}
	if json.Unmarshal(raw, &head) != nil {
		return
	}
	var abort *process
	var capCost float64
	var settled *usageRecord
	m.mu.Lock()
	s := m.sessions[id]
	if s == nil {
		m.mu.Unlock()
		return
	}
	switch head.Type {
	case "agent_start":
		// A steer can start another turn before the run settles.
		// Keep the usage that earlier turns already reported.
		if !s.info.Streaming {
			s.runCost = 0
			s.runTokens = 0
			s.capHit = false
		}
		s.info.Streaming = true
	case "turn_start":
		s.info.Streaming = true
	case "agent_settled":
		s.settledSeq++
		s.info.Streaming = false
		if s.runCost > 0 || s.runTokens > 0 {
			settled = &usageRecord{
				At:        time.Now(),
				SessionID: id,
				File:      s.info.File,
				Cost:      s.runCost,
				Tokens:    s.runTokens,
			}
		}
		s.runCost = 0
		s.runTokens = 0
		s.capHit = false
	case "compaction_start":
		s.info.Compacting = true
	case "compaction_end":
		s.info.Compacting = false
	case "session_info_changed":
		s.info.Name = head.Name
	case "model_select":
		// The next get_state fills the full model.
		// A quick update stops the UI from showing a stale name after a switch.
		var ev struct {
			Model *Model `json:"model"`
		}
		if json.Unmarshal(raw, &ev) == nil && ev.Model != nil {
			model := *ev.Model
			s.info.Model = &model
		}
	case "thinking_level_changed":
		var ev struct {
			Level string `json:"level"`
		}
		if json.Unmarshal(raw, &ev) == nil {
			s.info.Thinking = ev.Level
		}
	case "message_end":
		cost, tokens := AssistantUsage(raw)
		if cost > 0 || tokens > 0 {
			s.runCost += cost
			s.runTokens += tokens
		}
		if m.spendCap > 0 && !s.capHit && s.runCost >= m.spendCap {
			s.capHit = true
			abort = s.proc
			capCost = s.runCost
		}
	}
	usagePath := m.usagePath
	m.mu.Unlock()
	if abort != nil {
		go func() {
			msg := fmt.Sprintf("Spend cap reached at $%.4f. The run was stopped.", capCost)
			if err := abort.write(map[string]any{"type": "abort"}); err != nil {
				msg = fmt.Sprintf("Spend cap reached at $%.4f, but abort failed: %v", capCost, err)
			}
			m.emit(Event{
				SessionID: id,
				Kind:      "status",
				Status:    "spend-cap",
				Error:     msg,
			})
		}()
	}
	if settled != nil && usagePath != "" {
		m.usageMu.Lock()
		if err := appendUsage(usagePath, *settled); err != nil {
			log.Printf("pis: append usage: %v", err)
		}
		m.usageMu.Unlock()
	}
}
