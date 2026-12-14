package settings

import "testing"

func TestCleanRolesAndPresets(t *testing.T) {
	roles := CleanRoles(map[string]Role{
		"default": {Model: ModelChoice{Provider: "p", Model: "m", Thinking: "high"}},
		"unknown": {Model: ModelChoice{Provider: "p", Model: "m"}},
		"empty":   {},
		"plan": {
			Model: ModelChoice{Provider: "p", Model: "m"},
			Fallbacks: []ModelChoice{
				{Provider: "q", Model: "n"},
				{},
				{Provider: "r", Model: "o", Thinking: "banana"},
			},
		},
	})
	if len(roles) != 2 {
		t.Fatalf("roles = %+v", roles)
	}
	fallbacks := roles["plan"].Fallbacks
	if len(fallbacks) != 2 || fallbacks[1].Thinking != "" {
		t.Fatalf("fallbacks = %+v", fallbacks)
	}

	presets := CleanPresets([]Preset{
		{Name: " Fast ", Model: ModelChoice{Provider: "p", Model: "m"}},
		{Name: "Fast", Model: ModelChoice{Provider: "p", Model: "m"}},
		{Name: "", Model: ModelChoice{Provider: "p", Model: "m"}},
	})
	if len(presets) != 1 || presets[0].Name != "Fast" {
		t.Fatalf("presets = %+v", presets)
	}
}

func TestValidateRolesAndPresets(t *testing.T) {
	if err := ValidateRoles(map[string]Role{"nope": {Model: ModelChoice{Provider: "p", Model: "m"}}}); err == nil {
		t.Fatal("unknown role accepted")
	}
	if err := ValidateRoles(map[string]Role{"default": {Model: ModelChoice{Provider: "p"}}}); err == nil {
		t.Fatal("empty model accepted")
	}
	tooMany := make([]ModelChoice, 6)
	for i := range tooMany {
		tooMany[i] = ModelChoice{Provider: "p", Model: "m"}
	}
	if err := ValidateRoles(map[string]Role{"default": {Model: ModelChoice{Provider: "p", Model: "m"}, Fallbacks: tooMany}}); err == nil {
		t.Fatal("six fallbacks accepted")
	}
	if err := ValidatePresets([]Preset{{Name: "x", Model: ModelChoice{Provider: "p", Model: "m"}}, {Name: "x", Model: ModelChoice{Provider: "p", Model: "m"}}}); err == nil {
		t.Fatal("duplicate preset accepted")
	}
}
