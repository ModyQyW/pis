package guard

import (
	"path/filepath"
	"strings"
)

// IntegrationPackage reports a known external package for one PiS feature.
// Installed means its files exist under the pi node_modules folder or the
// package is active in pi settings. Active means pi loads the package.
type IntegrationPackage struct {
	Mode      string `json:"mode"`
	Name      string `json:"name"`
	Source    string `json:"source,omitempty"`
	Installed bool   `json:"installed"`
	Active    bool   `json:"active"`
}

// Integrations groups known feature packages by the Settings section that
// uses them. Every slice is never nil, so it encodes as an empty array.
type Integrations struct {
	Prewalk   []IntegrationPackage `json:"prewalk"`
	Advisor   []IntegrationPackage `json:"advisor"`
	Memory    []IntegrationPackage `json:"memory"`
	Web       []IntegrationPackage `json:"web"`
	Sandbox   []IntegrationPackage `json:"sandbox"`
	Approvals []IntegrationPackage `json:"approvals"`
}

type integrationSpec struct {
	mode string
	name string
	keys []string
}

var (
	prewalkIntegrationSpecs = []integrationSpec{
		{"pi-prewalk", "@oisin-ee/pi-prewalk", []string{"pi-prewalk"}},
	}
	advisorIntegrationSpecs = []integrationSpec{
		{"pi-advisor-flow", "pi-advisor-flow", []string{"pi-advisor-flow"}},
		{"rpiv-advisor", "@juicesharp/rpiv-advisor", []string{"rpiv-advisor"}},
	}
	memoryIntegrationSpecs = []integrationSpec{
		{"pi-hermes-memory", "pi-hermes-memory", []string{"pi-hermes-memory"}},
		{"pi-memory", "pi-memory", []string{"pi-memory"}},
	}
	webIntegrationSpecs = []integrationSpec{
		{"pi-web-access", "pi-web-access", []string{"pi-web-access"}},
	}
	sandboxIntegrationSpecs = []integrationSpec{
		{"pi-sandbox", "pi-sandbox", []string{"pi-sandbox"}},
		{"pi-deltabox", "pi-deltabox", []string{"pi-deltabox"}},
		{"pi-agent-sandbox", "pi-agent-sandbox", []string{"pi-agent-sandbox"}},
	}
	approvalIntegrationSpecs = []integrationSpec{
		{"cc-safety-net", "cc-safety-net", []string{"cc-safety-net"}},
		{"@gotgenes/pi-permission-system", "@gotgenes/pi-permission-system", []string{"permission-system"}},
		{"rpiv-permissions", "@juicesharp/rpiv-permissions", []string{"rpiv-permissions"}},
	}
)

func sourceMatchesSpec(source string, spec integrationSpec) bool {
	low := strings.ToLower(strings.TrimSpace(source))
	if low == "" {
		return false
	}
	for _, key := range spec.keys {
		if strings.Contains(low, strings.ToLower(key)) {
			return true
		}
	}
	return false
}

func integrationPackages(sources, installed []string, specs []integrationSpec) []IntegrationPackage {
	out := make([]IntegrationPackage, 0, len(specs))
	have := map[string]bool{}
	for _, dir := range installed {
		have[strings.ToLower(dir)] = true
	}
	for _, spec := range specs {
		pkg := IntegrationPackage{Mode: spec.mode, Name: spec.name}
		for _, source := range sources {
			if sourceMatchesSpec(source, spec) {
				pkg.Active = true
				pkg.Source = source
				break
			}
		}
		if pkg.Active || have[strings.ToLower(spec.name)] {
			pkg.Installed = true
		}
		if pkg.Source == "" && pkg.Installed {
			pkg.Source = spec.name
		}
		out = append(out, pkg)
	}
	return out
}

func integrationDirs(groups ...[]integrationSpec) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, group := range groups {
		for _, spec := range group {
			key := filepath.ToSlash(spec.name)
			if !seen[key] {
				seen[key] = true
				out = append(out, key)
			}
		}
	}
	return out
}

// ActiveIntegrations reports configured packages for each feature. It reads
// pi settings only and does not scan installed package folders.
func ActiveIntegrations(agentDir, workspace string, trusted bool) Integrations {
	return integrationsFrom(configuredSources(agentDir, workspace, trusted), nil)
}

func integrationsFrom(sources, installed []string) Integrations {
	return Integrations{
		Prewalk:   integrationPackages(sources, installed, prewalkIntegrationSpecs),
		Advisor:   integrationPackages(sources, installed, advisorIntegrationSpecs),
		Memory:    integrationPackages(sources, installed, memoryIntegrationSpecs),
		Web:       integrationPackages(sources, installed, webIntegrationSpecs),
		Sandbox:   integrationPackages(sources, installed, sandboxIntegrationSpecs),
		Approvals: integrationPackages(sources, installed, approvalIntegrationSpecs),
	}
}

func allIntegrationDirs() []string {
	return integrationDirs(
		prewalkIntegrationSpecs,
		advisorIntegrationSpecs,
		memoryIntegrationSpecs,
		webIntegrationSpecs,
		sandboxIntegrationSpecs,
		approvalIntegrationSpecs,
	)
}
