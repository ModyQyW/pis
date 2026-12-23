package guard

// Report holds every guard package view built from one package scan.
type Report struct {
	Detected     []GuardPackage
	Conflicts    []PackageConflict
	Plan         []PlanPackage
	Goal         []GoalPackage
	Checkpoint   []CheckpointPackage
	Computer     []SurfacePackage
	Browser      []SurfacePackage
	Integrations Integrations
}

// Inspect scans configured packages once and returns every guard view. The
// slices are never nil, so they encode as empty arrays.
func Inspect(agentDir, workspace string, trusted bool) Report {
	sources := configuredSources(agentDir, workspace, trusted)
	infos := configuredPackageInfos(sources, agentDir, workspace, trusted)
	bySource := make(map[string]packageInfo, len(infos))
	for _, info := range infos {
		bySource[info.Source] = info
	}
	computer, browser := surfacesFrom(infos, installedSources(agentDir, workspace, trusted, surfacePackageRels()))
	installed := installedSources(agentDir, workspace, trusted, allIntegrationDirs())
	return Report{
		Detected:     detectPackages(sources, func(source string) bool { return bySource[source].Hooks }),
		Conflicts:    conflictsFrom(infos),
		Plan:         planPackagesFrom(infos, installedSources(agentDir, workspace, trusted, planPackageRels)),
		Goal:         goalPackagesFrom(infos, installedSources(agentDir, workspace, trusted, goalPackageRels)),
		Checkpoint:   checkpointPackagesFrom(infos, installedSources(agentDir, workspace, trusted, checkpointPackageRels)),
		Computer:     computer,
		Browser:      browser,
		Integrations: integrationsFrom(sources, installed),
	}
}
