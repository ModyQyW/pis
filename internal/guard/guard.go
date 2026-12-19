// Package guard detects existing pi packages that overlap PiS's own
// approvals, planning, and goals, so Settings can offer a choice.
package guard

import (
	"strings"
)

// Kinds separate two jobs that both react to a tool call.
const (
	// KindApproval is a package that decides per tool call whether it may run.
	// It owns the prompt, so PiS approvals stay off while one is present.
	KindApproval = "approval"
	// KindSandbox is a package that contains commands instead of approving
	// them. It does not cover destructive work inside the project, so PiS
	// approvals stay on.
	KindSandbox = "sandbox"
)

// GuardPackage is a detected package.
type GuardPackage struct {
	Name string `json:"name"`
	Kind string `json:"kind"`
}

// guardSpec is one known package: where pi installs it, and the settings
// substrings that name it.
type guardSpec struct {
	GuardPackage
	dir  string
	keys []string
}

// A pinned version, a scoped fork, and a plain entry resolve to one spec.
var guardSpecs = []guardSpec{
	{GuardPackage{"cc-safety-net", KindApproval}, "cc-safety-net", []string{"cc-safety-net"}},
	{GuardPackage{"@gotgenes/pi-permission-system", KindApproval}, "@gotgenes/pi-permission-system", []string{"permission-system"}},
	{GuardPackage{"@juicesharp/rpiv-permissions", KindApproval}, "@juicesharp/rpiv-permissions", []string{"rpiv-permissions"}},
	{GuardPackage{"pi-sandbox", KindSandbox}, "pi-sandbox", []string{"pi-sandbox"}},
	{GuardPackage{"pi-agent-sandbox", KindSandbox}, "pi-agent-sandbox", []string{"pi-agent-sandbox"}},
	{GuardPackage{"pi-deltabox", KindSandbox}, "pi-deltabox", []string{"pi-deltabox"}},
}

// nonApprovalKeys name packages that PiS integrates elsewhere. They may listen
// to tool calls, but they are not approval guards.
var nonApprovalKeys = []string{
	"pi-web-access",
	"pi-powerline-footer",
	"pi-rewind",
	"pi-background-tasks",
}

func isKnownNonApproval(source string) bool {
	low := strings.ToLower(strings.TrimSpace(source))
	for _, key := range nonApprovalKeys {
		if strings.Contains(low, key) {
			return true
		}
	}
	return false
}

// guardMatch finds the package a settings source names, or returns the zero
// value.
func guardMatch(source string) GuardPackage {
	low := strings.ToLower(strings.TrimSpace(source))
	if low == "" {
		return GuardPackage{}
	}
	for _, spec := range guardSpecs {
		for _, key := range spec.keys {
			if strings.Contains(low, key) {
				return spec.GuardPackage
			}
		}
	}
	// An unknown fork still counts when its name says it decides approvals.
	if strings.Contains(low, "permission") || strings.Contains(low, "safety") {
		return GuardPackage{Name: source, Kind: KindApproval}
	}
	return GuardPackage{}
}

// resourceKeys are the package resource lists that pi reads from a package
// entry. A package with autoload false loads only the resources its lists
// name.
var resourceKeys = []string{"extensions", "skills", "prompts", "themes"}

// packageActive reports whether pi loads resources from a package entry.
// An entry with autoload false and no resource lists loads nothing.
func packageActive(entry map[string]any) bool {
	autoload, ok := entry["autoload"].(bool)
	if !ok || autoload {
		return true
	}
	for _, key := range resourceKeys {
		if list, ok := entry[key].([]any); ok && len(list) > 0 {
			return true
		}
	}
	return false
}

// Detected returns known guard packages that pi loads from its settings.
// User packages always count; project packages count when the workspace is
// trusted. Detection is advisory; the app never disables a package. The
// result is never nil, so the UI can read its length.
func Detected(agentDir, workspace string, trusted bool) []GuardPackage {
	sources := configuredSources(agentDir, workspace, trusted)
	return detectPackages(sources, func(source string) bool {
		return scanPackage(agentDir, workspace, trusted, source).Hooks
	})
}

func detectPackages(sources []string, hooks func(source string) bool) []GuardPackage {
	out := []GuardPackage{}
	seen := map[string]bool{}
	add := func(pkg GuardPackage) {
		if pkg.Name == "" || seen[pkg.Name] {
			return
		}
		seen[pkg.Name] = true
		out = append(out, pkg)
	}
	for _, source := range sources {
		if pkg := guardMatch(source); pkg.Name != "" {
			add(pkg)
			continue
		}
		if isKnownNonApproval(source) {
			continue
		}
		// A package that intercepts tool calls is an approval guard even
		// when its name is not in the known list.
		if hooks(source) {
			add(GuardPackage{Name: source, Kind: KindApproval})
		}
	}
	return out
}
