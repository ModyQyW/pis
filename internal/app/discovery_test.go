package app

import (
	"testing"
	"time"

	"pis/internal/piinfo"
)

func TestRetryPiDiscovery(t *testing.T) {
	cases := []struct {
		name     string
		st       piinfo.Status
		attempt  int
		explicit string
		want     bool
	}{
		{"missing retries", piinfo.Status{}, 0, "", true},
		{"missing retries last time", piinfo.Status{}, len(piRetry) - 1, "", true},
		{"missing stops after schedule", piinfo.Status{}, len(piRetry), "", false},
		{"usable stops", piinfo.Status{Found: true, Compatible: true, Version: "1.9.0"}, 0, "", false},
		{"found but unrunnable retries", piinfo.Status{Found: true, Error: "exit status 127"}, 0, "", true},
		{"unsupported retries", piinfo.Status{Found: true}, 0, "", true},
		{"unrunnable stops after schedule", piinfo.Status{Found: true, Error: "exit status 127"}, len(piRetry), "", false},
		{"pinned path stops", piinfo.Status{}, 0, "/opt/homebrew/bin/pi", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := retryPiDiscovery(tc.st, tc.attempt, tc.explicit); got != tc.want {
				t.Fatalf("retryPiDiscovery = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestRetryPauseStaysInBounds(t *testing.T) {
	cases := []struct {
		attempt int
		want    time.Duration
	}{
		{0, 0},
		{1, piRetry[0]},
		{len(piRetry), piRetry[len(piRetry)-1]},
		{len(piRetry) + 5, piRetry[len(piRetry)-1]},
	}
	for _, tc := range cases {
		if got := retryPause(tc.attempt); got != tc.want {
			t.Fatalf("retryPause(%d) = %v, want %v", tc.attempt, got, tc.want)
		}
	}
}
