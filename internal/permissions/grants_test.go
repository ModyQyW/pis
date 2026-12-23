package permissions

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReadGrants(t *testing.T) {
	path := filepath.Join(t.TempDir(), "grants.jsonl")
	data := `{"tool":"bash","command":"git status"}
not json
{"tool":"read","path":"/tmp/.env"}
{"tool":"bash","command":"git status"}
{"tool":""}
`
	if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
	grants, err := ReadGrants(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(grants) != 2 {
		t.Fatalf("got %d grants: %+v", len(grants), grants)
	}
	if grants[0].String() != "bash: git status" {
		t.Fatalf("first grant = %q", grants[0].String())
	}
	if grants[1].String() != "read: /tmp/.env" {
		t.Fatalf("second grant = %q", grants[1].String())
	}
}

func TestReadGrantsMissing(t *testing.T) {
	grants, err := ReadGrants(filepath.Join(t.TempDir(), "missing.jsonl"))
	if err != nil || len(grants) != 0 {
		t.Fatalf("got %v, %v", grants, err)
	}
}

func TestClearGrants(t *testing.T) {
	path := filepath.Join(t.TempDir(), "grants.jsonl")
	if err := os.WriteFile(path, []byte("{}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := ClearGrants(path); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("file still exists: %v", err)
	}
	if err := ClearGrants(path); err != nil {
		t.Fatalf("clear missing file: %v", err)
	}
}

func TestReadGrantsKeepsNewestFirst(t *testing.T) {
	path := filepath.Join(t.TempDir(), "grants.jsonl")
	var b strings.Builder
	for i := range MaxGrants + 25 {
		fmt.Fprintf(&b, "{\"tool\":\"bash\",\"command\":\"cmd-%03d\"}\n", i)
	}
	if err := os.WriteFile(path, []byte(b.String()), 0o600); err != nil {
		t.Fatal(err)
	}
	grants, err := ReadGrants(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(grants) != MaxGrants {
		t.Fatalf("len(grants) = %d, want %d", len(grants), MaxGrants)
	}
	wantFirst := fmt.Sprintf("cmd-%03d", MaxGrants+24)
	if grants[0].Command != wantFirst {
		t.Fatalf("newest grant = %q, want %q", grants[0].Command, wantFirst)
	}
	wantLast := fmt.Sprintf("cmd-%03d", 25)
	if grants[len(grants)-1].Command != wantLast {
		t.Fatalf("oldest kept grant = %q, want %q", grants[len(grants)-1].Command, wantLast)
	}
}
