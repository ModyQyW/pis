package agent

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// usageRecord is one settled run in the local usage ledger.
type usageRecord struct {
	At        time.Time `json:"at"`
	SessionID string    `json:"sessionId"`
	File      string    `json:"file,omitempty"`
	Cost      float64   `json:"cost"`
	Tokens    int       `json:"tokens"`
}

// UsageToday is the local spend summary for the current day.
type UsageToday struct {
	Date   string  `json:"date"`
	Cost   float64 `json:"cost"`
	Tokens int     `json:"tokens"`
	Runs   int     `json:"runs"`
}

// UsageDay is the sum of settled runs on one local date.
type UsageDay struct {
	Date   string  `json:"date"`
	Cost   float64 `json:"cost"`
	Tokens int     `json:"tokens"`
	Runs   int     `json:"runs"`
}

// UsageHistory returns daily totals for the last days that have records.
func (m *Manager) UsageHistory(days int) []UsageDay {
	m.mu.Lock()
	path := m.usagePath
	m.mu.Unlock()
	if days <= 0 || days > 365 {
		days = 30
	}
	cutoff := time.Now().AddDate(0, 0, -(days - 1)).Format("2006-01-02")
	out := []UsageDay{}
	if path == "" {
		return out
	}
	m.usageMu.Lock()
	defer m.usageMu.Unlock()
	f, err := os.Open(path)
	if err != nil {
		return out
	}
	defer f.Close()
	byDate := map[string]*UsageDay{}
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 64*1024), 1024*1024)
	for scanner.Scan() {
		var rec usageRecord
		if json.Unmarshal(scanner.Bytes(), &rec) != nil {
			continue
		}
		date := rec.At.Local().Format("2006-01-02")
		if date < cutoff {
			continue
		}
		day := byDate[date]
		if day == nil {
			day = &UsageDay{Date: date}
			byDate[date] = day
		}
		day.Cost += rec.Cost
		day.Tokens += rec.Tokens
		day.Runs++
	}
	for _, day := range byDate {
		out = append(out, *day)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Date > out[j].Date })
	return out
}

// TodayUsage sums the ledger entries recorded since local midnight.
func (m *Manager) TodayUsage() UsageToday {
	m.mu.Lock()
	path := m.usagePath
	m.mu.Unlock()
	now := time.Now()
	out := UsageToday{Date: now.Format("2006-01-02")}
	if path == "" {
		return out
	}
	m.usageMu.Lock()
	defer m.usageMu.Unlock()
	f, err := os.Open(path)
	if err != nil {
		return out
	}
	defer f.Close()
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 64*1024), 1024*1024)
	for scanner.Scan() {
		var rec usageRecord
		if json.Unmarshal(scanner.Bytes(), &rec) != nil {
			continue
		}
		if rec.At.Local().Format("2006-01-02") != out.Date {
			continue
		}
		out.Cost += rec.Cost
		out.Tokens += rec.Tokens
		out.Runs++
	}
	return out
}

// AssistantUsage reads the cost and total tokens from a message_end record.
// A non-assistant message or a missing usage block returns zeros.
func AssistantUsage(raw []byte) (float64, int) {
	var ev struct {
		Message struct {
			Role  string `json:"role"`
			Usage struct {
				TotalTokens int `json:"totalTokens"`
				Cost        struct {
					Total float64 `json:"total"`
				} `json:"cost"`
			} `json:"usage"`
		} `json:"message"`
	}
	if json.Unmarshal(raw, &ev) != nil || ev.Message.Role != "assistant" {
		return 0, 0
	}
	return ev.Message.Usage.Cost.Total, ev.Message.Usage.TotalTokens
}

// appendUsage adds one record to the ledger and keeps the file bounded.
func appendUsage(path string, rec usageRecord) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.Marshal(rec)
	if err != nil {
		return err
	}
	data = append(data, '\n')
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return trimUsage(path)
}

// trimUsage keeps the ledger small. Usage is a local summary, not an
// accounting record.
func trimUsage(path string) error {
	info, err := os.Stat(path)
	if err != nil || info.Size() < 2<<20 {
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	lines := strings.Split(strings.TrimRight(string(data), "\n"), "\n")
	if len(lines) > 2000 {
		lines = lines[len(lines)-2000:]
	}
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".usage-*.jsonl")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.WriteString(strings.Join(lines, "\n") + "\n"); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(name, path)
}
