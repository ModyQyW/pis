package guard

import "strings"

// GoalMode names one goal implementation. PiS has a built-in standing goal;
// an installed package can replace the Goal button. One runs at a time, and
// "off" hides the Goal button.
const (
	GoalModePis   = "pis"
	GoalModeGoalX = "pi-goal-x"
	GoalModeCodex = "pi-codex-goal"
	GoalModeOff   = "off"
)

// GoalPackage is a detected goal extension. Source is the pi package source
// string, so the settings dialog can name it exactly.
type GoalPackage struct {
	Mode   string   `json:"mode"`
	Source string   `json:"source"`
	Tools  []string `json:"tools,omitempty"`
}

func isGoalTool(name string) bool {
	return strings.Contains(strings.ToLower(name), "goal")
}

// goalSlug maps a package source to the mode it provides. Matching is on the
// package name, so a pinned version and a plain entry both resolve.
func goalSlug(source string) string {
	low := strings.ToLower(strings.TrimSpace(source))
	if low == "" {
		return ""
	}
	if strings.Contains(low, "pi-codex-goal") {
		return GoalModeCodex
	}
	if strings.Contains(low, "pi-goal-x") {
		return GoalModeGoalX
	}
	return ""
}

var goalPackageRels = []string{"pi-goal-x", "pi-codex-goal"}

// GoalPackages returns active goal extensions. A package is classified by the
// tools it declares when its files are available; a missing package keeps the
// legacy source-name match. User packages come first; a project-local package
// counts only when the project is trusted. Detection is advisory.
func GoalPackages(agentDir, workspace string, trusted bool) []GoalPackage {
	return goalPackagesFrom(
		activePackageInfos(agentDir, workspace, trusted),
		installedSources(agentDir, workspace, trusted, goalPackageRels),
	)
}

func goalPackagesFrom(infos []packageInfo, installed []string) []GoalPackage {
	out := []GoalPackage{}
	seen := map[string]bool{}
	add := func(mode, source string, tools []string) {
		if mode == "" || seen[mode] {
			return
		}
		seen[mode] = true
		out = append(out, GoalPackage{Mode: mode, Source: source, Tools: tools})
	}
	for _, info := range infos {
		mode := goalSlug(info.Source)
		if info.Dir != "" && len(info.Tools) > 0 {
			matched := false
			for _, tool := range info.Tools {
				if isGoalTool(tool) {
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
		add(goalSlug(source), source, nil)
	}
	return out
}
