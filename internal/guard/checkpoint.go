package guard

import "strings"

// CheckpointMode names one checkpoint implementation. PiS has built-in Git
// tag checkpoints; an installed pi-rewind package can replace them. "off"
// disables the Checkpoints entry point.
const (
	CheckpointModePis    = "pis"
	CheckpointModeRewind = "pi-rewind"
	CheckpointModeOff    = "off"
)

// CheckpointPackage is a detected checkpoint extension. Source is the pi
// package source string, so the settings dialog can name it exactly.
type CheckpointPackage struct {
	Mode   string   `json:"mode"`
	Source string   `json:"source"`
	Tools  []string `json:"tools,omitempty"`
}

func isCheckpointTool(name string) bool {
	low := strings.ToLower(name)
	return strings.Contains(low, "rewind") || strings.Contains(low, "checkpoint")
}

// checkpointSlug maps a package source to the mode it provides. Matching is
// on the package name, so a pinned version and a plain entry both resolve.
func checkpointSlug(source string) string {
	low := strings.ToLower(strings.TrimSpace(source))
	if low == "" {
		return ""
	}
	if strings.Contains(low, "pi-rewind") {
		return CheckpointModeRewind
	}
	return ""
}

var checkpointPackageRels = []string{"pi-rewind"}

// CheckpointPackages returns active checkpoint extensions. A package is
// classified by the tools it declares when its files are available; a missing
// package keeps the legacy source-name match. User packages come first; a
// project-local package counts only when the project is trusted.
func CheckpointPackages(agentDir, workspace string, trusted bool) []CheckpointPackage {
	return checkpointPackagesFrom(
		activePackageInfos(agentDir, workspace, trusted),
		installedSources(agentDir, workspace, trusted, checkpointPackageRels),
	)
}

func checkpointPackagesFrom(infos []packageInfo, installed []string) []CheckpointPackage {
	out := []CheckpointPackage{}
	seen := map[string]bool{}
	add := func(mode, source string, tools []string) {
		if mode == "" || seen[mode] {
			return
		}
		seen[mode] = true
		out = append(out, CheckpointPackage{Mode: mode, Source: source, Tools: tools})
	}
	for _, info := range infos {
		mode := checkpointSlug(info.Source)
		if info.Dir != "" && len(info.Tools) > 0 {
			matched := false
			for _, tool := range info.Tools {
				if isCheckpointTool(tool) {
					matched = true
					break
				}
			}
			if !matched {
				continue
			}
			if mode == "" {
				mode = "declared:" + info.Source
			}
			add(mode, info.Source, info.Tools)
			continue
		}
		if mode != "" {
			add(mode, info.Source, info.Tools)
		}
	}
	for _, source := range installed {
		add(checkpointSlug(source), source, nil)
	}
	return out
}
