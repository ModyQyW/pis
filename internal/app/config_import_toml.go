package app

import (
	"strconv"
	"strings"
)

// piConfigLiteral escapes a literal value that pi would otherwise read as an
// environment reference or a shell command.
func piConfigLiteral(value string) string {
	value = strings.ReplaceAll(value, "$", "$$")
	if strings.HasPrefix(value, "!") {
		value = "$!" + value[1:]
	}
	return value
}

func piConfigLiterals(values map[string]string) map[string]string {
	out := make(map[string]string, len(values))
	for key, value := range values {
		out[key] = piConfigLiteral(value)
	}
	return out
}

func validEnvName(name string) bool {
	if name == "" {
		return false
	}
	for i, r := range name {
		if (r >= 'A' && r <= 'Z') || (r >= 'a' && r <= 'z') || r == '_' || (i > 0 && r >= '0' && r <= '9') {
			continue
		}
		return false
	}
	return true
}

type tomlValueStripper struct {
	quote   byte
	triple  bool
	escaped bool
}

// strip removes a comment outside strings and keeps quote state across lines
// so multi-line strings stay intact.
func (s *tomlValueStripper) strip(line string) string {
	var out strings.Builder
	for i := 0; i < len(line); i++ {
		ch := line[i]
		if s.quote != 0 {
			if s.triple {
				if ch == s.quote && i+2 < len(line) && line[i+1] == s.quote && line[i+2] == s.quote {
					out.WriteString(line[i : i+3])
					i += 2
					s.quote = 0
					s.triple = false
					continue
				}
				if s.quote == '"' && ch == '\\' && i+1 < len(line) {
					out.WriteByte(ch)
					i++
					out.WriteByte(line[i])
					continue
				}
				out.WriteByte(ch)
				continue
			}
			if s.quote == '"' && s.escaped {
				s.escaped = false
				out.WriteByte(ch)
				continue
			}
			if s.quote == '"' && ch == '\\' {
				s.escaped = true
				out.WriteByte(ch)
				continue
			}
			if ch == s.quote {
				s.quote = 0
			}
			out.WriteByte(ch)
			continue
		}
		if ch == '#' {
			break
		}
		if ch == '"' || ch == '\'' {
			if i+2 < len(line) && line[i+1] == ch && line[i+2] == ch {
				s.quote = ch
				s.triple = true
				out.WriteString(line[i : i+3])
				i += 2
				continue
			}
			s.quote = ch
		}
		out.WriteByte(ch)
	}
	return strings.TrimSpace(out.String())
}

func tomlValueComplete(value string) bool {
	depth := 0
	for i := 0; i < len(value); i++ {
		ch := value[i]
		if ch == '"' || ch == '\'' {
			quote := ch
			if i+2 < len(value) && value[i+1] == quote && value[i+2] == quote {
				i += 3
				closed := false
				for i < len(value) {
					if quote == '"' && value[i] == '\\' {
						i += 2
						continue
					}
					if value[i] == quote && i+2 < len(value) && value[i+1] == quote && value[i+2] == quote {
						i += 2
						closed = true
						break
					}
					i++
				}
				if !closed {
					return false
				}
				continue
			}
			i++
			closed := false
			for i < len(value) {
				if value[i] == '\n' || value[i] == '\r' {
					return false
				}
				if quote == '"' && value[i] == '\\' {
					i += 2
					continue
				}
				if value[i] == quote {
					closed = true
					break
				}
				i++
			}
			if !closed {
				return false
			}
			continue
		}
		switch ch {
		case '[':
			depth++
		case ']':
			if depth > 0 {
				depth--
			}
		}
	}
	return depth == 0
}

func stripTOMLComment(line string) string {
	var quote byte
	escaped := false
	for i := 0; i < len(line); i++ {
		ch := line[i]
		if quote != 0 {
			if quote == '"' && escaped {
				escaped = false
				continue
			}
			if quote == '"' && ch == '\\' {
				escaped = true
				continue
			}
			if ch == quote {
				quote = 0
			}
			continue
		}
		if ch == '"' || ch == '\'' {
			quote = ch
			continue
		}
		if ch == '#' {
			return strings.TrimSpace(line[:i])
		}
	}
	return strings.TrimSpace(line)
}

func splitTOMLTopLevel(s string, sep byte) []string {
	var out []string
	start := 0
	depth := 0
	var quote byte
	escaped := false
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if quote != 0 {
			if quote == '"' && escaped {
				escaped = false
				continue
			}
			if quote == '"' && ch == '\\' {
				escaped = true
				continue
			}
			if ch == quote {
				quote = 0
			}
			continue
		}
		switch ch {
		case '"', '\'':
			quote = ch
		case '{', '[':
			depth++
		case '}', ']':
			if depth > 0 {
				depth--
			}
		case sep:
			if depth == 0 {
				out = append(out, strings.TrimSpace(s[start:i]))
				start = i + 1
			}
		}
	}
	out = append(out, strings.TrimSpace(s[start:]))
	return out
}

func parseTOMLString(value string) (string, bool) {
	value = strings.TrimSpace(value)
	if len(value) < 2 {
		return "", false
	}
	if len(value) >= 6 && (strings.HasPrefix(value, `"""`) || strings.HasPrefix(value, `'''`)) {
		quote := value[:3]
		if !strings.HasSuffix(value, quote) {
			return "", false
		}
		body := value[3 : len(value)-3]
		body = strings.ReplaceAll(body, "\r\n", "\n")
		body = strings.TrimPrefix(body, "\n")
		if quote == `'''` {
			return body, true
		}
		body = strings.ReplaceAll(body, "\\\n", "")
		return unescapeTOMLBasic(body)
	}
	switch value[0] {
	case '"':
		if value[len(value)-1] != '"' {
			return "", false
		}
		s, err := strconv.Unquote(value)
		return s, err == nil
	case '\'':
		if value[len(value)-1] != '\'' {
			return "", false
		}
		return value[1 : len(value)-1], true
	default:
		return "", false
	}
}

func unescapeTOMLBasic(s string) (string, bool) {
	var out strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] != '\\' {
			out.WriteByte(s[i])
			continue
		}
		i++
		if i >= len(s) {
			return "", false
		}
		switch s[i] {
		case 'b':
			out.WriteByte('\b')
		case 't':
			out.WriteByte('\t')
		case 'n':
			out.WriteByte('\n')
		case 'f':
			out.WriteByte('\f')
		case 'r':
			out.WriteByte('\r')
		case '"':
			out.WriteByte('"')
		case '\\':
			out.WriteByte('\\')
		case 'u', 'U':
			digits := 4
			if s[i] == 'U' {
				digits = 8
			}
			if i+digits >= len(s) {
				return "", false
			}
			code, err := strconv.ParseUint(s[i+1:i+1+digits], 16, 32)
			if err != nil {
				return "", false
			}
			out.WriteRune(rune(code))
			i += digits
		default:
			return "", false
		}
	}
	return out.String(), true
}

func parseTOMLKey(key string) string {
	key = strings.TrimSpace(key)
	if s, ok := parseTOMLString(key); ok {
		return s
	}
	return key
}

func parseTOMLStringArray(value string) ([]string, bool) {
	value = strings.TrimSpace(value)
	if len(value) < 2 || value[0] != '[' || value[len(value)-1] != ']' {
		return nil, false
	}
	body := strings.TrimSpace(value[1 : len(value)-1])
	if body == "" {
		return []string{}, true
	}
	var out []string
	for _, part := range splitTOMLTopLevel(body, ',') {
		if part == "" {
			continue
		}
		text, ok := parseTOMLString(part)
		if !ok {
			return nil, false
		}
		out = append(out, text)
	}
	return out, true
}

func parseTOMLRawTable(value string) (map[string]string, bool) {
	value = strings.TrimSpace(value)
	if len(value) < 2 || value[0] != '{' || value[len(value)-1] != '}' {
		return nil, false
	}
	out := map[string]string{}
	body := strings.TrimSpace(value[1 : len(value)-1])
	if body == "" {
		return out, true
	}
	for _, part := range splitTOMLTopLevel(body, ',') {
		if part == "" {
			continue
		}
		key, raw, ok := strings.Cut(part, "=")
		if !ok {
			return nil, false
		}
		key = parseTOMLKey(key)
		if key == "" {
			return nil, false
		}
		out[key] = strings.TrimSpace(raw)
	}
	return out, true
}

func parseTOMLStringMap(value string) (map[string]string, bool) {
	raw, ok := parseTOMLRawTable(value)
	if !ok {
		return nil, false
	}
	out := map[string]string{}
	for key, rawValue := range raw {
		text, ok := parseTOMLString(rawValue)
		if !ok {
			return nil, false
		}
		out[key] = text
	}
	return out, true
}

func parseTOMLEnvVars(value string) ([]string, bool) {
	value = strings.TrimSpace(value)
	if len(value) < 2 || value[0] != '[' || value[len(value)-1] != ']' {
		return nil, false
	}
	body := strings.TrimSpace(value[1 : len(value)-1])
	if body == "" {
		return []string{}, true
	}
	var out []string
	for _, part := range splitTOMLTopLevel(body, ',') {
		if part == "" {
			continue
		}
		if name, ok := parseTOMLString(part); ok {
			if validEnvName(name) {
				out = append(out, name)
			}
			continue
		}
		if !strings.HasPrefix(part, "{") {
			continue
		}
		fields, ok := parseTOMLRawTable(part)
		if !ok {
			continue
		}
		name, ok := parseTOMLString(fields["name"])
		if !ok || !validEnvName(name) {
			continue
		}
		if source, exists := fields["source"]; exists {
			text, ok := parseTOMLString(source)
			if !ok || (text != "" && text != "local") {
				continue
			}
		}
		out = append(out, name)
	}
	return out, true
}
