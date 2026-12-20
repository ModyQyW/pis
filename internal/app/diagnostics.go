package app

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/egoist/mygo"

	"pis/internal/agent"
	"pis/internal/settings"
)

type diagnosticsReport struct {
	Diagnostics Diagnostics `json:"diagnostics"`
	AppName     string      `json:"appName"`
	GeneratedAt string      `json:"generatedAt"`
	LogFiles    []string    `json:"logFiles"`
	SessionLogs int         `json:"sessionLogs"`
}

var (
	secretShape  = regexp.MustCompile(`sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[A-Za-z0-9-]{10,}|glpat-[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}`)
	secretAuth   = regexp.MustCompile(`(?i)(authorization\\?["']?\s*:\s*\\?["']?(?:bearer|basic|token)\s+)[A-Za-z0-9._~+/=-]{8,}`)
	secretBearer = regexp.MustCompile(`(?i)(\bbearer\s+)[A-Za-z0-9._~+/=-]{12,}`)
	secretAssign = regexp.MustCompile(`(?i)\b((?:api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|secret|password|passwd|token|private[_-]?key|authorization|cookie|set-cookie)\\?["']?\s*[=:]\s*\\?["']?)[^\s"'\\&,;]+`)
	secretURL    = regexp.MustCompile(`(https?://)[^/\s:@]+:[^/\s@]+@`)
)

// CollectDiagnostics saves a zip bundle with versions, configuration, and
// operational logs. It asks for a destination with a save dialog.
func (s *Service) CollectDiagnostics() (string, error) {
	stamp := time.Now().UTC().Format("20060102-150405")
	dest, err := mygo.Dialog.Save(mygo.SaveDialogOptions{
		Title:       "Save diagnostics bundle",
		DefaultPath: "pis-diagnostics-" + stamp + ".zip",
		Filters:     []mygo.FileFilter{{Name: "Diagnostics bundle", Extensions: []string{"zip"}}},
	})
	if err != nil || dest == "" {
		return "", err
	}
	if err := s.writeDiagnosticsBundle(dest); err != nil {
		return "", err
	}
	return dest, nil
}

func (s *Service) writeDiagnosticsBundle(dest string) error {
	if strings.TrimSpace(dest) == "" {
		return errors.New("empty destination")
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(dest), ".diagnostics-*.zip")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	zw := zip.NewWriter(tmp)
	writeFile := func(path string, data []byte) error {
		w, err := zw.Create(path)
		if err != nil {
			return err
		}
		_, err = w.Write(data)
		return err
	}
	diag := s.Diagnostics()
	diag.LogDir = filepath.Join(s.dir, "logs")
	logFiles := []string{}
	logDir := diag.LogDir
	if entries, err := os.ReadDir(logDir); err == nil {
		names := []string{}
		for _, entry := range entries {
			if !entry.Type().IsRegular() || !strings.HasSuffix(entry.Name(), ".log") {
				continue
			}
			names = append(names, entry.Name())
		}
		sort.Strings(names)
		if len(names) > 10 {
			names = names[len(names)-10:]
		}
		for _, entryName := range names {
			path := filepath.Join(logDir, entryName)
			data, err := readLogFile(path, 512<<10)
			if err != nil {
				continue
			}
			logFiles = append(logFiles, entryName)
			if err := writeFile("logs/"+entryName, []byte(redactLog(string(data)))); err != nil {
				zw.Close()
				tmp.Close()
				return err
			}
		}
	}
	sessionLogs := map[string]string{}
	if s.agent != nil {
		sessionLogs = agent.SessionLogs(s.agent)
	}
	if len(sessionLogs) > 0 {
		var b strings.Builder
		ids := make([]string, 0, len(sessionLogs))
		for id := range sessionLogs {
			ids = append(ids, id)
		}
		sort.Strings(ids)
		for _, id := range ids {
			fmt.Fprintf(&b, "== session %s ==\n%s\n", id, redactLog(sessionLogs[id]))
		}
		if err := writeFile("logs/agent-stderr.txt", []byte(b.String())); err != nil {
			zw.Close()
			tmp.Close()
			return err
		}
	}
	report := diagnosticsReport{
		Diagnostics: diag,
		AppName:     mygo.App.Name(),
		GeneratedAt: time.Now().UTC().Format(time.RFC3339),
		LogFiles:    logFiles,
		SessionLogs: len(sessionLogs),
	}
	reportJSON, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		zw.Close()
		tmp.Close()
		return err
	}
	if err := writeFile("diagnostics.json", append(reportJSON, '\n')); err != nil {
		zw.Close()
		tmp.Close()
		return err
	}
	cfg := s.store.Snapshot()
	if cfg.Advisor.Watch != "" {
		cfg.Advisor.Watch = "[REDACTED]"
	}
	if len(cfg.StreamRules) > 0 {
		rules := append([]settings.StreamRule(nil), cfg.StreamRules...)
		for i := range rules {
			if rules[i].Message != "" {
				rules[i].Message = "[REDACTED]"
			}
		}
		cfg.StreamRules = rules
	}
	cfgJSON, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		zw.Close()
		tmp.Close()
		return err
	}
	if err := writeFile("settings.json", append(cfgJSON, '\n')); err != nil {
		zw.Close()
		tmp.Close()
		return err
	}
	if err := writeFile("report.txt", []byte(reportText(report))); err != nil {
		zw.Close()
		tmp.Close()
		return err
	}
	if err := zw.Close(); err != nil {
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
	return os.Rename(name, dest)
}

func readLogFile(path string, limit int64) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return nil, errors.New("log is not a regular file")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if info.Size() > limit {
		if _, err := f.Seek(-limit, io.SeekEnd); err != nil {
			return nil, err
		}
	}
	return io.ReadAll(io.LimitReader(f, limit))
}

func redactLog(text string) string {
	text = secretAuth.ReplaceAllString(text, "${1}[REDACTED]")
	text = secretBearer.ReplaceAllString(text, "${1}[REDACTED]")
	text = secretURL.ReplaceAllString(text, "${1}[REDACTED]@")
	text = secretAssign.ReplaceAllString(text, "${1}[REDACTED]")
	return secretShape.ReplaceAllString(text, "[REDACTED]")
}

func reportText(report diagnosticsReport) string {
	d := report.Diagnostics
	var b strings.Builder
	fmt.Fprintf(&b, "PiS %s\n", d.AppVersion)
	fmt.Fprintf(&b, "%s %s\n", d.Platform, d.Arch)
	fmt.Fprintf(&b, "data: %s\n", d.DataDir)
	fmt.Fprintf(&b, "settings: %s\n", d.Settings)
	if d.LogDir != "" {
		fmt.Fprintf(&b, "logs: %s\n", d.LogDir)
	}
	if d.Pi.Found {
		fmt.Fprintf(&b, "pi: %s %s (%s)\n", d.Pi.Path, d.Pi.Version, d.Pi.Source)
	} else {
		fmt.Fprintf(&b, "pi: not found (%s)\n", d.Pi.Error)
	}
	if d.SettingsErr != "" {
		fmt.Fprintf(&b, "settings error: %s\n", d.SettingsErr)
	}
	for _, note := range d.Notes {
		fmt.Fprintf(&b, "note: %s\n", note)
	}
	return b.String()
}
