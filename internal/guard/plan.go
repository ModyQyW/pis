package guard

import "strings"

// PlanMode names one way to plan. PiS has a built-in plan mode; an installed
// package can replace it. Only one runs at a time.
const (
	PlanModePis         = "pis"
	PlanModePlannotator = "plannotator"
	PlanModePiPlan      = "pi-plan-mode"
	PlanModeOff         = "off"
)

// PlanPackage is a detected planning extension. Source is the pi package
// source string, so the settings dialog can name it exactly.
type PlanPackage struct {
	Mode   string   `json:"mode"`
	Source string   `json:"source"`
	Tools  []string `json:"tools,omitempty"`
}

func isPlanTool(name string) bool {
	return strings.Contains(strings.ToLower(name), "plan")
}

// planSlug maps a package source to the mode it provides. Matching is on the
// package name, so a pinned version and a plain entry both resolve.
func planSlug(source string) string {
	low := strings.ToLower(strings.TrimSpace(source))
	if low == "" {
		return ""
	}
	// npm:name@1.2.3 and git URLs both end in the package name.
	if strings.Contains(low, "pi-plan-mode") {
		return PlanModePiPlan
	}
	if strings.Contains(low, "plannotator") {
		return PlanModePlannotator
	}
	return ""
}

var planPackageRels = []string{"pi-plan-mode", "@narumitw/pi-plan-mode", "@plannotator/pi-extension"}

// PlanPackages returns active planning extensions. Declared tools decide the
// match when package files are available; a missing package keeps the legacy
// source-name match. User packages come first; a project-local package counts
// only when the project is trusted. Detection is advisory.
func PlanPackages(agentDir, workspace string, trusted bool) []PlanPackage {
	return planPackagesFrom(
		activePackageInfos(agentDir, workspace, trusted),
		installedSources(agentDir, workspace, trusted, planPackageRels),
	)
}

func planPackagesFrom(infos []packageInfo, installed []string) []PlanPackage {
	out := []PlanPackage{}
	seen := map[string]bool{}
	add := func(mode, source string, tools []string) {
		if mode == "" || seen[mode] {
			return
		}
		seen[mode] = true
		out = append(out, PlanPackage{Mode: mode, Source: source, Tools: tools})
	}
	for _, info := range infos {
		mode := planSlug(info.Source)
		if info.Dir != "" && len(info.Tools) > 0 {
			matched := false
			for _, tool := range info.Tools {
				if isPlanTool(tool) {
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
		add(planSlug(source), source, nil)
	}
	return out
}
