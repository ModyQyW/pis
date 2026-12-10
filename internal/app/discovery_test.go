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
		explicit string
		want     bool
	}{
		{"missing retries", piinfo.Status{}, "", true},
		// Discover reports a pi that exists but cannot run as an error with no
		// version: its node may be missing from the login-shell PATH.
		{"unrunnable retries", piinfo.Status{Error: "/opt/homebrew/bin/pi --version: exit status 127 (env: node: No such file or directory)"}, "", true},
		{"usable stops", piinfo.Status{Found: true, Compatible: true, Version: "1.9.0"}, "", false},
		// A version came from the binary itself; another PATH read cannot change it.
		{"answered version stops", piinfo.Status{Found: true, Version: "2.0.0", Error: "pi 2.0.0 is outside the supported range"}, "", false},
		{"pinned path stops", piinfo.Status{}, "/opt/homebrew/bin/pi", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := retryPiDiscovery(tc.st, tc.explicit); got != tc.want {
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
