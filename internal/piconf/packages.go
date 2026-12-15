package piconf

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"

	"pis/internal/piinfo"
)

func validPackageSource(source string) error {
	source = strings.TrimSpace(source)
	if source == "" || len(source) > 1024 || strings.ContainsAny(source, "\r\n") {
		return errors.New("invalid package source")
	}
	if strings.HasPrefix(source, "-") {
		return errors.New("invalid package source")
	}
	return nil
}

func packageArgs(action, source string) ([]string, error) {
	switch action {
	case "install":
		if err := validPackageSource(source); err != nil {
			return nil, err
		}
		return []string{"install", strings.TrimSpace(source)}, nil
	case "remove":
		if err := validPackageSource(source); err != nil {
			return nil, err
		}
		return []string{"remove", strings.TrimSpace(source)}, nil
	case "update":
		return []string{"update", "--extensions"}, nil
	default:
		return nil, fmt.Errorf("unknown package action %q", action)
	}
}

func (s *Service) runPiPackage(action, source string, timeout time.Duration) error {
	args, err := packageArgs(action, source)
	if err != nil {
		return err
	}
	cfg := s.store.Snapshot()
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	status := piinfo.Discover(ctx, cfg.PiPath, cfg.PiBundled)
	if !status.Usable() || status.Path == "" {
		if status.Error != "" {
			return fmt.Errorf("pi is not usable: %s", status.Error)
		}
		return errors.New("pi was not found")
	}
	cmd := exec.CommandContext(ctx, status.Path, args...)
	cmd.Env = os.Environ()
	// Run from a neutral directory so a project .pi in the launch folder
	// cannot inject extensions or package settings into the package command.
	if dir, err := os.MkdirTemp("", "pis-pi-package-"); err == nil {
		defer os.RemoveAll(dir)
		cmd.Dir = dir
	} else {
		cmd.Dir = os.TempDir()
	}
	out, err := cmd.CombinedOutput()
	if err != nil {
		text := strings.TrimSpace(string(out))
		if text == "" {
			text = err.Error()
		}
		if len(text) > 4000 {
			text = text[:4000]
		}
		return fmt.Errorf("pi %s failed: %s", action, text)
	}
	return nil
}

// InstallPackage installs a pi package and its dependencies through pi, which
// fetches the files and updates settings.json.
func (s *Service) InstallPackage(source string) error {
	return s.runPiPackage("install", source, 180*time.Second)
}

// UninstallPackage removes a package and its installed files through pi.
func (s *Service) UninstallPackage(source string) error {
	return s.runPiPackage("remove", source, 120*time.Second)
}

// UpdatePackages updates every installed pi package through pi.
func (s *Service) UpdatePackages() error {
	return s.runPiPackage("update", "", 180*time.Second)
}
