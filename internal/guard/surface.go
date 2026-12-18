package guard

import (
	"sort"
	"strings"
)

// Surface kinds name the environment a package controls.
const (
	SurfaceComputer = "computer"
	SurfaceBrowser  = "browser"
)

// Surface modes identify the known computer-control and browser-control
// packages. PiS has no tools of its own for either; it gates detected tools in
// plan mode and in smart approvals.
const (
	SurfaceComputerAmaster = "computer-amaster"
	SurfaceComputerNredd   = "computer-nredd"
	SurfaceBrowserAmaster  = "browser-amaster"
	SurfaceBrowserLite     = "browser-lite"
	SurfaceBrowserPi       = "browser-pi"
)

// SurfacePackage is a detected computer-control or browser-control extension.
// Source is the pi package source string, so the settings dialog can name it
// exactly.
type SurfacePackage struct {
	Mode   string `json:"mode"`
	Name   string `json:"name"`
	Kind   string `json:"kind"`
	Source string `json:"source"`
}

// surfaceSpec is one known package: the dir pi installs it in, and the
// settings substrings that name it.
type surfaceSpec struct {
	mode string
	name string
	kind string
	keys []string
	dir  string
}

// A pinned version, a scoped fork, and a plain entry resolve to one spec.
// Order matters: pi-browser-use-lite and the @amaster.ai packages are checked
// before the shorter names they contain.
var surfaceSpecs = []surfaceSpec{
	{SurfaceComputerAmaster, "@amaster.ai/pi-computer-use", SurfaceComputer, []string{"@amaster.ai/pi-computer-use"}, "@amaster.ai/pi-computer-use"},
	{SurfaceComputerNredd, "@nredd/pi-computer-use", SurfaceComputer, []string{"@nredd/pi-computer-use"}, "@nredd/pi-computer-use"},
	{SurfaceBrowserAmaster, "@amaster.ai/pi-browser-use", SurfaceBrowser, []string{"@amaster.ai/pi-browser-use"}, "@amaster.ai/pi-browser-use"},
	{SurfaceBrowserLite, "pi-browser-use-lite", SurfaceBrowser, []string{"pi-browser-use-lite"}, "pi-browser-use-lite"},
	{SurfaceBrowserPi, "pi-browser-use", SurfaceBrowser, []string{"pi-browser-use"}, "pi-browser-use"},
}

// surfaceSlug maps a package source to the mode it provides.
func surfaceSlug(source string) string {
	low := strings.ToLower(strings.TrimSpace(source))
	if low == "" {
		return ""
	}
	for _, spec := range surfaceSpecs {
		for _, key := range spec.keys {
			if strings.Contains(low, key) {
				return spec.mode
			}
		}
	}
	return ""
}

// Surfaces returns the installed computer-control and browser-control
// packages, grouped by kind. User packages come first; a project-local
// package counts only when the project is trusted. Detection is advisory:
// PiS never disables or edits a user package. The result is never nil, so the
// UI can read its length.
func Surfaces(agentDir, workspace string, trusted bool) (computer, browser []SurfacePackage) {
	return surfacesFrom(
		activePackageInfos(agentDir, workspace, trusted),
		installedSources(agentDir, workspace, trusted, surfacePackageRels()),
	)
}

func surfacePackageRels() []string {
	rels := make([]string, 0, len(surfaceSpecs))
	for _, spec := range surfaceSpecs {
		rels = append(rels, spec.dir)
	}
	return rels
}

func surfacesFrom(infos []packageInfo, installed []string) (computer, browser []SurfacePackage) {
	computer, browser = []SurfacePackage{}, []SurfacePackage{}
	found := map[string]string{}
	declared := map[string]SurfacePackage{}
	add := func(source string, tools []string) {
		mode := surfaceSlug(source)
		kind := ""
		for _, tool := range tools {
			low := strings.ToLower(tool)
			if strings.HasPrefix(low, "computer_") {
				kind = SurfaceComputer
			} else if strings.HasPrefix(low, "browser_") {
				kind = SurfaceBrowser
			}
		}
		if mode == "" && kind != "" {
			key := "declared:" + source
			if _, ok := declared[key]; !ok {
				declared[key] = SurfacePackage{Mode: key, Name: source, Kind: kind, Source: source}
			}
			return
		}
		if mode == "" {
			return
		}
		if _, ok := found[mode]; ok {
			return
		}
		found[mode] = source
	}
	for _, info := range infos {
		add(info.Source, info.Tools)
	}
	for _, source := range installed {
		add(source, nil)
	}
	for _, spec := range surfaceSpecs {
		source, ok := found[spec.mode]
		if !ok {
			continue
		}
		pkg := SurfacePackage{Mode: spec.mode, Name: spec.name, Kind: spec.kind, Source: source}
		if spec.kind == SurfaceComputer {
			computer = append(computer, pkg)
		} else {
			browser = append(browser, pkg)
		}
	}
	keys := make([]string, 0, len(declared))
	for key := range declared {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		pkg := declared[key]
		if pkg.Kind == SurfaceComputer {
			computer = append(computer, pkg)
		} else {
			browser = append(browser, pkg)
		}
	}
	return computer, browser
}
