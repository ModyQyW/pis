package permissions

import (
	"fmt"
	"strings"
	"testing"
)

func TestParseRules(t *testing.T) {
	text := `
# comment
allow bash(git status*)
ask read(**/.env)
deny write(~/.ssh/**)
allow edit
allow *
allow bash(git status*)
`
	rules, err := Parse(text)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		"allow bash(git status*)",
		"ask read(**/.env)",
		"deny write(~/.ssh/**)",
		"allow edit",
		"allow *",
	}
	if len(rules) != len(want) {
		t.Fatalf("got %d rules: %+v", len(rules), rules)
	}
	for i, rule := range rules {
		if got := rule.String(); got != want[i] {
			t.Fatalf("rule %d = %q, want %q", i, got, want[i])
		}
	}
}

func TestParseRulesRejects(t *testing.T) {
	for _, text := range []string{
		"permit bash",
		"allow nope(*)",
		"allow bash()",
		"allow bash( )",
		"allow *(git status)",
		"allow bash(git status) trailing",
		"allow",
	} {
		if _, err := Parse(text); err == nil {
			t.Fatalf("Parse(%q) accepted an invalid rule", text)
		}
	}
}

func TestParseRulesBounds(t *testing.T) {
	if _, err := Parse("allow bash(" + strings.Repeat("x", MaxRuleLine) + ")"); err == nil {
		t.Fatal("long line accepted")
	}
	var many strings.Builder
	for i := 0; i <= MaxRules; i++ {
		fmt.Fprintf(&many, "allow read(src/%d)\n", i)
	}
	if _, err := Parse(many.String()); err == nil {
		t.Fatal("too many rules accepted")
	}
}

func TestParseAction(t *testing.T) {
	for _, value := range []string{"allow", "ASK", " deny "} {
		if _, err := ParseAction(value); err != nil {
			t.Fatalf("ParseAction(%q): %v", value, err)
		}
	}
	if _, err := ParseAction("permit"); err == nil {
		t.Fatal("unknown action accepted")
	}
}
