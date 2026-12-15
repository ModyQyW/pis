// Package permissions parses the permission rules that PiS passes to its
// bridge, and reads the grants that the bridge saves. The bridge owns matching
// and enforcement; this package owns the stored text and the user-facing list.
package permissions

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
)

// Action decides one tool call before the approval policy runs.
type Action string

const (
	ActionAllow Action = "allow"
	ActionAsk   Action = "ask"
	ActionDeny  Action = "deny"
)

// Rule is one line of the rule text. Match is empty for a tool-wide rule.
type Rule struct {
	Action Action
	Tool   string
	Match  string
}

// Limits keep the rule text readable and the bridge work bounded.
const (
	MaxRules    = 200
	MaxRuleLine = 240
	MaxRuleText = 8 << 10
)

var ruleLine = regexp.MustCompile(`^([A-Za-z]+)[ \t]+([A-Za-z0-9_.:-]+|\*)(?:\((.*)\))?$`)

// matchTools are the tools whose input the bridge can match. A rule with a
// match on another tool would never fire, so Parse rejects it.
var matchTools = map[string]bool{
	"bash":       true,
	"powershell": true,
	"read":       true,
	"write":      true,
	"edit":       true,
	"multi_edit": true,
	"grep":       true,
	"find":       true,
	"glob":       true,
	"ls":         true,
}

// Parse reads one rule per line. Blank lines and lines that start with # are
// ignored. The parser is strict so a typo in Settings is reported instead of
// silently dropping a rule.
func Parse(text string) ([]Rule, error) {
	if len(text) > MaxRuleText {
		return nil, fmt.Errorf("rules exceed %d bytes", MaxRuleText)
	}
	out := []Rule{}
	seen := map[string]bool{}
	for number, raw := range strings.Split(text, "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(raw, "\r"))
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if len(line) > MaxRuleLine {
			return nil, fmt.Errorf("line %d is longer than %d characters", number+1, MaxRuleLine)
		}
		match := ruleLine.FindStringSubmatch(line)
		if match == nil {
			return nil, fmt.Errorf("line %d: use `allow|ask|deny tool` or `allow|ask|deny tool(match)`", number+1)
		}
		action := Action(strings.ToLower(match[1]))
		if action != ActionAllow && action != ActionAsk && action != ActionDeny {
			return nil, fmt.Errorf("line %d: unknown action %q", number+1, match[1])
		}
		tool := strings.ToLower(match[2])
		pattern := strings.TrimSpace(match[3])
		if strings.Contains(line, "(") && pattern == "" {
			return nil, fmt.Errorf("line %d: empty match", number+1)
		}
		if tool == "*" && pattern != "" {
			return nil, fmt.Errorf("line %d: a wildcard tool cannot have a match", number+1)
		}
		if pattern != "" && !matchTools[tool] {
			return nil, fmt.Errorf("line %d: %s has no matchable input", number+1, tool)
		}
		rule := Rule{Action: action, Tool: tool, Match: pattern}
		key := rule.String()
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, rule)
		if len(out) > MaxRules {
			return nil, fmt.Errorf("more than %d rules", MaxRules)
		}
	}
	return out, nil
}

// String returns the canonical rule text.
func (r Rule) String() string {
	if r.Match == "" {
		return string(r.Action) + " " + r.Tool
	}
	return string(r.Action) + " " + r.Tool + "(" + r.Match + ")"
}

// ParseAction validates one action from the settings payload.
func ParseAction(value string) (Action, error) {
	action := Action(strings.ToLower(strings.TrimSpace(value)))
	switch action {
	case ActionAllow, ActionAsk, ActionDeny:
		return action, nil
	default:
		return "", errors.New("action must be allow, ask, or deny")
	}
}
