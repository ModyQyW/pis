package app

import (
	"testing"

	"pis/internal/settings"
)

func TestHeadlessChoicesUseTrustedRepositoryRoles(t *testing.T) {
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Update(func(c *settings.Settings) error {
		c.Roles["default"] = settings.Role{Model: settings.ModelChoice{Provider: "user", Model: "default"}}
		c.Roles["commit"] = settings.Role{Model: settings.ModelChoice{Provider: "user", Model: "commit"}}
		c.Roles["review"] = settings.Role{Model: settings.ModelChoice{Provider: "user", Model: "review"}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	workspace := t.TempDir()
	if _, err := settings.SaveRepo(workspace, settings.RepoConfig{
		Roles: map[string]settings.Role{
			"commit": {
				Model:     settings.ModelChoice{Provider: "repo", Model: "commit"},
				Fallbacks: []settings.ModelChoice{{Provider: "repo", Model: "fallback"}},
			},
			"review": {Model: settings.ModelChoice{Provider: "repo", Model: "review"}},
		},
	}); err != nil {
		t.Fatal(err)
	}
	svc := New(store, t.TempDir(), nil)

	choices := svc.headlessChoices("commit", workspace)
	if len(choices) != 2 || choices[0].Provider != "user" || choices[0].Model != "commit" ||
		choices[1].Provider != "user" || choices[1].Model != "default" {
		t.Fatalf("untrusted commit choices = %+v", choices)
	}
	if _, err := svc.SetTrust(workspace, "trusted"); err != nil {
		t.Fatal(err)
	}
	choices = svc.headlessChoices("commit", workspace)
	if len(choices) != 3 || choices[0].Provider != "repo" || choices[0].Model != "commit" ||
		choices[1].Provider != "repo" || choices[1].Model != "fallback" ||
		choices[2].Provider != "user" || choices[2].Model != "default" {
		t.Fatalf("trusted commit choices = %+v", choices)
	}
	review := svc.headlessChoices("review", workspace)
	if len(review) != 2 || review[0].Provider != "repo" || review[0].Model != "review" {
		t.Fatalf("trusted review choices = %+v", review)
	}
}
