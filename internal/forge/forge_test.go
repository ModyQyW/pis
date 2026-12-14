package forge

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
)

// route is one canned response of a fake CLI, matched on its first two
// arguments.
type route struct {
	stdout string
	stderr string
	code   int
}

type fakeCLI struct {
	argsLog string
	envLog  string
	cwdLog  string
}

// installFakes writes fake gh and glab executables into a temp bin directory.
// Each call logs its arguments, working directory, and forge environment hints.
func installFakes(t *testing.T, tools map[string]map[string]route) (string, map[string]*fakeCLI) {
	t.Helper()
	root := t.TempDir()
	binDir := filepath.Join(root, "bin")
	respDir := filepath.Join(root, "resp")
	for _, dir := range []string{binDir, respDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}
	logs := make(map[string]*fakeCLI, len(tools))
	index := 0
	for name, routes := range tools {
		log := &fakeCLI{
			argsLog: filepath.Join(root, name+".args"),
			envLog:  filepath.Join(root, name+".env"),
			cwdLog:  filepath.Join(root, name+".cwd"),
		}
		logs[name] = log
		var script strings.Builder
		script.WriteString("#!/bin/sh\n")
		script.WriteString("printf '<%s>' \"$@\" >> " + shQuote(log.argsLog) + "\n")
		script.WriteString("printf '\\n' >> " + shQuote(log.argsLog) + "\n")
		script.WriteString("pwd >> " + shQuote(log.cwdLog) + "\n")
		script.WriteString("printf '%s|%s|%s\\n' \"${GH_PROMPT_DISABLED:-}\" \"${NO_COLOR:-}\" \"${CLICOLOR:-}\" >> " + shQuote(log.envLog) + "\n")
		script.WriteString("sig=\"$1 $2\"\nsig=\"${sig% }\"\ncase \"$sig\" in\n")
		for match, r := range routes {
			outFile := filepath.Join(respDir, name+"-"+strconv.Itoa(index)+".out")
			if err := os.WriteFile(outFile, []byte(r.stdout), 0o644); err != nil {
				t.Fatalf("write response: %v", err)
			}
			script.WriteString(shQuote(match) + ")\n")
			script.WriteString("/bin/cat " + shQuote(outFile) + "\n")
			if r.stderr != "" {
				errFile := filepath.Join(respDir, name+"-"+strconv.Itoa(index)+".err")
				if err := os.WriteFile(errFile, []byte(r.stderr), 0o644); err != nil {
					t.Fatalf("write stderr: %v", err)
				}
				script.WriteString("/bin/cat " + shQuote(errFile) + " >&2\n")
			}
			if r.code != 0 {
				script.WriteString("exit " + strconv.Itoa(r.code) + "\n")
			}
			script.WriteString(";;\n")
			index++
		}
		script.WriteString("*)\nprintf 'unexpected command: %s\\n' \"$*\" >&2\nexit 127\n;;\nesac\n")
		if err := os.WriteFile(filepath.Join(binDir, name), []byte(script.String()), 0o755); err != nil {
			t.Fatalf("write fake %s: %v", name, err)
		}
	}
	return binDir, logs
}

func shQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", `'\''`) + "'"
}

func (f *fakeCLI) calls(t *testing.T) []string { return readLines(t, f.argsLog) }

func (f *fakeCLI) envs(t *testing.T) []string { return readLines(t, f.envLog) }

func (f *fakeCLI) cwds(t *testing.T) []string { return readLines(t, f.cwdLog) }

func readLines(t *testing.T, path string) []string {
	t.Helper()
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	text := strings.TrimSuffix(string(data), "\n")
	if text == "" {
		return nil
	}
	return strings.Split(text, "\n")
}

func requireLines(t *testing.T, got []string, want ...string) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("log lines = %q, want %q", got, want)
	}
}

// resolved returns the physical path a child reports from pwd; on macOS
// t.TempDir returns a path under the /var symlink.
func resolved(t *testing.T, path string) string {
	t.Helper()
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		t.Fatalf("resolve %s: %v", path, err)
	}
	return real
}

func withPath(t *testing.T, dirs ...string) {
	t.Helper()
	t.Setenv("PATH", strings.Join(append(dirs, os.Getenv("PATH")), string(os.PathListSeparator)))
}

func TestDetect(t *testing.T) {
	bin, logs := installFakes(t, map[string]map[string]route{
		"gh": {
			"--version":   {stdout: "gh version 2.40.0 (2023-12-01)\nrelease notes follow\n"},
			"auth status": {stdout: "Logged in to github.com account octocat\n"},
		},
		"glab": {
			"--version":   {stdout: "glab 1.40.0\n"},
			"auth status": {stdout: "glab: logged in\n"},
		},
	})
	withPath(t, bin)

	tools := New().Detect(context.Background(), "")
	if len(tools) != 2 {
		t.Fatalf("Detect returned %d tools, want 2", len(tools))
	}
	gh, glab := tools[0], tools[1]
	if gh.Name != "gh" || !gh.Authenticated || gh.Version != "gh version 2.40.0 (2023-12-01)" {
		t.Errorf("gh tool = %+v", gh)
	}
	if !strings.HasSuffix(gh.Path, string(filepath.Separator)+"gh") {
		t.Errorf("gh path = %q", gh.Path)
	}
	if glab.Name != "glab" || !glab.Authenticated || glab.Version != "glab 1.40.0" {
		t.Errorf("glab tool = %+v", glab)
	}
	requireLines(t, logs["gh"].calls(t), "<--version>", "<auth><status>")
	requireLines(t, logs["glab"].calls(t), "<--version>", "<auth><status>")
	requireLines(t, logs["gh"].envs(t), "1|1|0", "1|1|0")
}

func TestDetectMissingTool(t *testing.T) {
	bin, _ := installFakes(t, map[string]map[string]route{
		"gh": {
			"--version":   {stdout: "gh version 2.40.0\n"},
			"auth status": {stdout: "ok\n"},
		},
	})
	// /bin keeps the fake script's absolute helpers working while keeping a
	// real glab out of the search path.
	t.Setenv("PATH", bin+string(os.PathListSeparator)+"/bin")

	tools := New().Detect(context.Background(), "")
	if len(tools) != 2 {
		t.Fatalf("Detect returned %d tools, want 2", len(tools))
	}
	if tools[0].Path == "" || !tools[0].Authenticated {
		t.Errorf("gh tool = %+v", tools[0])
	}
	glab := tools[1]
	if glab.Name != "glab" || glab.Path != "" || glab.Authenticated || glab.Error != "not found in PATH" {
		t.Errorf("glab tool = %+v", glab)
	}
}

func TestDetectAuthFailure(t *testing.T) {
	bin, logs := installFakes(t, map[string]map[string]route{
		"gh": {
			"--version":   {stdout: "gh version 2.40.0\n"},
			"auth status": {stdout: "Logged in to github.com account octocat\n", stderr: "not logged in to any hosts\nrun gh auth login\n", code: 1},
		},
	})
	withPath(t, bin)

	tool := New().Detect(context.Background(), "")[0]
	if tool.Version != "gh version 2.40.0" {
		t.Errorf("version = %q", tool.Version)
	}
	if tool.Authenticated {
		t.Error("tool reported authenticated after a nonzero auth status")
	}
	if tool.Error != "not logged in to any hosts" {
		t.Errorf("error = %q, want the first stderr line", tool.Error)
	}
	requireLines(t, logs["gh"].calls(t), "<--version>", "<auth><status>")
}

func TestList(t *testing.T) {
	const prJSON = `[{"number":12,"title":"Add staging","state":"OPEN","author":{"login":"octocat"},"headRefName":"feat/staging","baseRefName":"main","url":"https://github.com/acme/app/pull/12","isDraft":true,"updatedAt":"2026-12-01T10:00:00Z"}]`
	const issueJSON = `[{"number":4,"title":"Crash on start","state":"CLOSED","author":{"login":"rider"},"url":"https://github.com/acme/app/issues/4","updatedAt":"2026-11-30T08:00:00Z"}]`

	tests := []struct {
		name      string
		kind      string
		state     string
		limit     int
		wantMatch string
		wantArgs  string
		want      Item
	}{
		{
			name:      "pr defaults",
			kind:      "pr",
			state:     "",
			limit:     0,
			wantMatch: "pr list",
			wantArgs:  "<pr><list><--json><number,title,state,author,headRefName,baseRefName,url,isDraft,updatedAt><--limit><20><--state><open>",
			want: Item{
				Kind: "pr", Number: 12, Title: "Add staging", State: "OPEN", Author: "octocat",
				Branch: "feat/staging", Base: "main", URL: "https://github.com/acme/app/pull/12",
				Draft: true, UpdatedAt: "2026-12-01T10:00:00Z",
			},
		},
		{
			name:      "pr limit cap",
			kind:      "pr",
			state:     "open",
			limit:     500,
			wantMatch: "pr list",
			wantArgs:  "<pr><list><--json><number,title,state,author,headRefName,baseRefName,url,isDraft,updatedAt><--limit><100><--state><open>",
			want:      Item{Kind: "pr", Number: 12, Title: "Add staging", State: "OPEN", Author: "octocat", Branch: "feat/staging", Base: "main", URL: "https://github.com/acme/app/pull/12", Draft: true, UpdatedAt: "2026-12-01T10:00:00Z"},
		},
		{
			name:      "issue invalid state",
			kind:      "issue",
			state:     "merged",
			limit:     7,
			wantMatch: "issue list",
			wantArgs:  "<issue><list><--json><number,title,state,author,url,updatedAt><--limit><7><--state><open>",
			want:      Item{Kind: "issue", Number: 4, Title: "Crash on start", State: "CLOSED", Author: "rider", URL: "https://github.com/acme/app/issues/4", UpdatedAt: "2026-11-30T08:00:00Z"},
		},
		{
			name:      "issue all",
			kind:      "issue",
			state:     "all",
			limit:     20,
			wantMatch: "issue list",
			wantArgs:  "<issue><list><--json><number,title,state,author,url,updatedAt><--limit><20><--state><all>",
			want:      Item{Kind: "issue", Number: 4, Title: "Crash on start", State: "CLOSED", Author: "rider", URL: "https://github.com/acme/app/issues/4", UpdatedAt: "2026-11-30T08:00:00Z"},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			workspace := t.TempDir()
			bin, logs := installFakes(t, map[string]map[string]route{
				"gh": {
					"pr list":    {stdout: prJSON},
					"issue list": {stdout: issueJSON},
				},
			})
			withPath(t, bin)

			items, err := New().List(context.Background(), workspace, "gh", tc.kind, tc.state, tc.limit)
			if err != nil {
				t.Fatalf("List: %v", err)
			}
			requireLines(t, logs["gh"].calls(t), tc.wantArgs)
			requireLines(t, logs["gh"].cwds(t), resolved(t, workspace))
			requireLines(t, logs["gh"].envs(t), "1|1|0")
			if len(items) != 1 {
				t.Fatalf("items = %d, want 1", len(items))
			}
			if !reflect.DeepEqual(items[0], tc.want) {
				t.Errorf("item = %+v, want %+v", items[0], tc.want)
			}
		})
	}
}

func TestListGlab(t *testing.T) {
	const mrJSON = `[{"iid":7,"title":"Fix runner","state":"opened","author":{"username":"rider"},"source_branch":"fix/runner","target_branch":"main","web_url":"https://gitlab.com/acme/app/-/merge_requests/7","description":"Closes #3","draft":true,"updated_at":"2026-12-02T09:30:00Z"}]`
	workspace := t.TempDir()
	bin, logs := installFakes(t, map[string]map[string]route{
		"glab": {
			"mr list":    {stdout: mrJSON},
			"issue list": {stdout: "[]"},
		},
	})
	withPath(t, bin)

	items, err := New().List(context.Background(), workspace, "glab", "pr", "open", 3)
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	requireLines(t, logs["glab"].calls(t), "<mr><list><--output><json><--per-page><3><--state><opened>")
	requireLines(t, logs["glab"].cwds(t), resolved(t, workspace))
	want := Item{
		Kind: "pr", Number: 7, Title: "Fix runner", State: "opened", Author: "rider",
		Branch: "fix/runner", Base: "main",
		URL:  "https://gitlab.com/acme/app/-/merge_requests/7",
		Body: "Closes #3", Draft: true, UpdatedAt: "2026-12-02T09:30:00Z",
	}
	if len(items) != 1 || !reflect.DeepEqual(items[0], want) {
		t.Fatalf("items = %+v, want [%+v]", items, want)
	}

	issues, err := New().List(context.Background(), workspace, "glab", "issue", "closed", 20)
	if err != nil {
		t.Fatalf("List issues: %v", err)
	}
	requireLines(t, logs["glab"].calls(t),
		"<mr><list><--output><json><--per-page><3><--state><opened>",
		"<issue><list><--output><json><--per-page><20><--state><closed>",
	)
	if issues == nil || len(issues) != 0 {
		t.Fatalf("issues = %#v, want empty non-nil slice", issues)
	}
}

func TestView(t *testing.T) {
	const prJSON = `{"number":12,"title":"Add staging","state":"OPEN","author":{"login":"octocat"},"headRefName":"feat/staging","baseRefName":"main","url":"https://github.com/acme/app/pull/12","isDraft":false,"updatedAt":"2026-12-01T10:00:00Z","body":"Description here"}`
	workspace := t.TempDir()
	bin, logs := installFakes(t, map[string]map[string]route{
		"gh":   {"pr view": {stdout: prJSON}},
		"glab": {"issue view": {stdout: `{"iid":9,"title":"Slow start","state":"opened","author":{"username":"rider"},"web_url":"https://gitlab.com/acme/app/-/issues/9","description":"Logs attached","updated_at":"2026-12-03T12:00:00Z"}`}},
	})
	withPath(t, bin)

	item, err := New().View(context.Background(), workspace, "gh", "pr", 12)
	if err != nil {
		t.Fatalf("View: %v", err)
	}
	requireLines(t, logs["gh"].calls(t), "<pr><view><12><--json><number,title,state,author,headRefName,baseRefName,url,isDraft,updatedAt,body>")
	want := Item{
		Kind: "pr", Number: 12, Title: "Add staging", State: "OPEN", Author: "octocat",
		Branch: "feat/staging", Base: "main", URL: "https://github.com/acme/app/pull/12",
		Body: "Description here", UpdatedAt: "2026-12-01T10:00:00Z",
	}
	if !reflect.DeepEqual(item, want) {
		t.Fatalf("item = %+v, want %+v", item, want)
	}

	issue, err := New().View(context.Background(), workspace, "glab", "issue", 9)
	if err != nil {
		t.Fatalf("View glab issue: %v", err)
	}
	requireLines(t, logs["glab"].calls(t), "<issue><view><9><--output><json>")
	wantIssue := Item{
		Kind: "issue", Number: 9, Title: "Slow start", State: "opened", Author: "rider",
		URL: "https://gitlab.com/acme/app/-/issues/9", Body: "Logs attached",
		UpdatedAt: "2026-12-03T12:00:00Z",
	}
	if !reflect.DeepEqual(issue, wantIssue) {
		t.Fatalf("issue = %+v, want %+v", issue, wantIssue)
	}
}

func TestChecks(t *testing.T) {
	workspace := t.TempDir()
	bin, logs := installFakes(t, map[string]map[string]route{
		"gh": {
			"pr checks": {stdout: `[{"name":"build","state":"SUCCESS","link":"https://github.com/acme/app/actions/1","description":"ok"},{"name":"lint","state":"FAILURE","link":"https://github.com/acme/app/actions/2"}]`},
		},
		"glab": {
			"mr view": {stdout: `{"iid":7,"head_pipeline":{"jobs":[{"name":"rspec","status":"success","web_url":"https://gitlab.com/job/1","description":"unit"},{"name":"rubocop","status":"failed","web_url":"https://gitlab.com/job/2"}]}}`},
		},
	})
	withPath(t, bin)

	checks, err := New().Checks(context.Background(), workspace, "gh", 7)
	if err != nil {
		t.Fatalf("Checks gh: %v", err)
	}
	requireLines(t, logs["gh"].calls(t), "<pr><checks><7><--json><name,state,link,description>")
	want := []Check{
		{Name: "build", State: "SUCCESS", Link: "https://github.com/acme/app/actions/1", Description: "ok"},
		{Name: "lint", State: "FAILURE", Link: "https://github.com/acme/app/actions/2"},
	}
	if !reflect.DeepEqual(checks, want) {
		t.Fatalf("checks = %+v, want %+v", checks, want)
	}

	checks, err = New().Checks(context.Background(), workspace, "glab", 7)
	if err != nil {
		t.Fatalf("Checks glab: %v", err)
	}
	requireLines(t, logs["glab"].calls(t), "<mr><view><7><--output><json>")
	wantJobs := []Check{
		{Name: "rspec", State: "success", Link: "https://gitlab.com/job/1", Description: "unit"},
		{Name: "rubocop", State: "failed", Link: "https://gitlab.com/job/2"},
	}
	if !reflect.DeepEqual(checks, wantJobs) {
		t.Fatalf("glab checks = %+v, want %+v", checks, wantJobs)
	}
}

func TestChecksGlabWithoutPipeline(t *testing.T) {
	workspace := t.TempDir()
	bin, _ := installFakes(t, map[string]map[string]route{
		"glab": {"mr view": {stdout: `{"iid":7,"title":"Fix runner"}`}},
	})
	withPath(t, bin)

	checks, err := New().Checks(context.Background(), workspace, "glab", 7)
	if err != nil {
		t.Fatalf("Checks: %v", err)
	}
	if checks == nil || len(checks) != 0 {
		t.Fatalf("checks = %#v, want empty non-nil slice", checks)
	}
}

func TestDiffAndCheckout(t *testing.T) {
	const diffText = "diff --git a/x.txt b/x.txt\n--- a/x.txt\n+++ b/x.txt\n+hello\n"
	workspace := t.TempDir()
	bin, logs := installFakes(t, map[string]map[string]route{
		"gh":   {"pr diff": {stdout: diffText}, "pr checkout": {}},
		"glab": {"mr diff": {stdout: diffText}, "mr checkout": {}},
	})
	withPath(t, bin)

	got, err := New().Diff(context.Background(), workspace, "gh", 42)
	if err != nil || got != diffText {
		t.Fatalf("gh Diff = %q, %v", got, err)
	}
	requireLines(t, logs["gh"].calls(t), "<pr><diff><42>")

	if err := New().Checkout(context.Background(), workspace, "gh", 42); err != nil {
		t.Fatalf("gh Checkout: %v", err)
	}
	requireLines(t, logs["gh"].calls(t), "<pr><diff><42>", "<pr><checkout><42>")
	requireLines(t, logs["gh"].cwds(t), resolved(t, workspace), resolved(t, workspace))

	got, err = New().Diff(context.Background(), workspace, "glab", 7)
	if err != nil || got != diffText {
		t.Fatalf("glab Diff = %q, %v", got, err)
	}
	if err := New().Checkout(context.Background(), workspace, "glab", 7); err != nil {
		t.Fatalf("glab Checkout: %v", err)
	}
	requireLines(t, logs["glab"].calls(t), "<mr><diff><7>", "<mr><checkout><7>")
}

func TestCreateGH(t *testing.T) {
	const viewJSON = `{"number":99,"title":"Add staging","state":"OPEN","author":{"login":"octocat"},"headRefName":"feat/staging","baseRefName":"main","url":"https://github.com/acme/app/pull/99","isDraft":true,"updatedAt":"2026-12-04T11:00:00Z","body":"Body text"}`
	workspace := t.TempDir()
	bin, logs := installFakes(t, map[string]map[string]route{
		"gh": {
			"pr create": {stdout: "Creating pull request for feat/staging into main in acme/app\n\nhttps://github.com/acme/app/pull/99\n"},
			"pr view":   {stdout: viewJSON},
		},
	})
	withPath(t, bin)

	item, err := New().Create(context.Background(), workspace, "gh", CreateRequest{
		Title: "Add staging", Body: "Body text", Base: "main", Head: "feat/staging", Draft: true,
	})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	requireLines(t, logs["gh"].calls(t),
		"<pr><create><--title><Add staging><--body><Body text><--base><main><--head><feat/staging><--draft>",
		"<pr><view><99><--json><number,title,state,author,headRefName,baseRefName,url,isDraft,updatedAt,body>",
	)
	want := Item{
		Kind: "pr", Number: 99, Title: "Add staging", State: "OPEN", Author: "octocat",
		Branch: "feat/staging", Base: "main", URL: "https://github.com/acme/app/pull/99",
		Body: "Body text", Draft: true, UpdatedAt: "2026-12-04T11:00:00Z",
	}
	if !reflect.DeepEqual(item, want) {
		t.Fatalf("item = %+v, want %+v", item, want)
	}
}

func TestCreateFallsBackToList(t *testing.T) {
	const listJSON = `[{"number":99,"title":"Add staging","state":"OPEN","author":{"login":"octocat"},"headRefName":"feat/staging","baseRefName":"main","url":"https://github.com/acme/app/pull/99","isDraft":true,"updatedAt":"2026-12-04T11:00:00Z"}]`
	workspace := t.TempDir()
	bin, logs := installFakes(t, map[string]map[string]route{
		"gh": {
			"pr create": {stdout: "https://github.com/acme/app/pull/99\n"},
			"pr view":   {stderr: "no pull requests found\n", code: 1},
			"pr list":   {stdout: listJSON},
		},
	})
	withPath(t, bin)

	item, err := New().Create(context.Background(), workspace, "gh", CreateRequest{Title: "Add staging", Body: "Body text"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	requireLines(t, logs["gh"].calls(t),
		"<pr><create><--title><Add staging><--body><Body text>",
		"<pr><view><99><--json><number,title,state,author,headRefName,baseRefName,url,isDraft,updatedAt,body>",
		"<pr><list><--json><number,title,state,author,headRefName,baseRefName,url,isDraft,updatedAt><--limit><100><--state><all>",
	)
	if item.Number != 99 || item.Title != "Add staging" || item.Branch != "feat/staging" {
		t.Fatalf("item = %+v", item)
	}
}

func TestCreateGlab(t *testing.T) {
	const viewJSON = `{"iid":7,"title":"Fix runner","state":"opened","author":{"username":"rider"},"source_branch":"fix/runner","target_branch":"main","web_url":"https://gitlab.com/acme/app/-/merge_requests/7","description":"Closes #3","draft":true,"updated_at":"2026-12-02T09:30:00Z"}`
	workspace := t.TempDir()
	bin, logs := installFakes(t, map[string]map[string]route{
		"glab": {
			"mr create": {stdout: "https://gitlab.com/acme/app/-/merge_requests/7\n"},
			"mr view":   {stdout: viewJSON},
		},
	})
	withPath(t, bin)

	item, err := New().Create(context.Background(), workspace, "glab", CreateRequest{
		Title: "Fix runner", Body: "Closes #3", Base: "main", Head: "fix/runner", Draft: true,
	})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	requireLines(t, logs["glab"].calls(t),
		"<mr><create><--title><Fix runner><--description><Closes #3><--target-branch><main><--source-branch><fix/runner><--draft>",
		"<mr><view><7><--output><json>",
	)
	if item.Kind != "pr" || item.Number != 7 || item.Title != "Fix runner" || item.Branch != "fix/runner" || !item.Draft {
		t.Fatalf("item = %+v", item)
	}
}

func TestCreateFallbackItem(t *testing.T) {
	workspace := t.TempDir()
	bin, _ := installFakes(t, map[string]map[string]route{
		"gh": {
			"pr create": {stdout: "no url here\n"},
			"pr list":   {stdout: "[]"},
		},
	})
	withPath(t, bin)

	item, err := New().Create(context.Background(), workspace, "gh", CreateRequest{
		Title: "New work", Body: "Body", Base: "main", Head: "feat/new", Draft: true,
	})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	want := Item{Kind: "pr", Title: "New work", State: "OPEN", Base: "main", Branch: "feat/new", Draft: true}
	if !reflect.DeepEqual(item, want) {
		t.Fatalf("item = %+v, want %+v", item, want)
	}
}

func TestUpdate(t *testing.T) {
	workspace := t.TempDir()
	bin, logs := installFakes(t, map[string]map[string]route{
		"gh":   {"pr edit": {}},
		"glab": {"mr update": {}},
	})
	withPath(t, bin)

	title := "New title"
	if err := New().Update(context.Background(), workspace, "gh", 12, &title, nil); err != nil {
		t.Fatalf("Update gh: %v", err)
	}
	requireLines(t, logs["gh"].calls(t), "<pr><edit><12><--title><New title>")

	body := "New body"
	if err := New().Update(context.Background(), workspace, "glab", 7, &title, &body); err != nil {
		t.Fatalf("Update glab: %v", err)
	}
	requireLines(t, logs["glab"].calls(t), "<mr><update><7><--title><New title><--description><New body>")
}

func TestErrors(t *testing.T) {
	workspace := t.TempDir()
	long := strings.Repeat("x", 600)
	bin, _ := installFakes(t, map[string]map[string]route{
		"gh": {
			"pr list": {stdout: "ignored stdout\n", stderr: "could not resolve to a Repository with the name acme/app\nsecond line\n", code: 3},
			"pr view": {stderr: long, code: 1},
		},
	})
	withPath(t, bin)

	_, err := New().List(context.Background(), workspace, "gh", "pr", "open", 0)
	if err == nil || !strings.Contains(err.Error(), "gh:") || !strings.Contains(err.Error(), "could not resolve to a Repository") {
		t.Fatalf("List error = %v", err)
	}
	if strings.Contains(err.Error(), "ignored stdout") {
		t.Fatalf("error leaked stdout: %v", err)
	}

	_, err = New().View(context.Background(), workspace, "gh", "pr", 1)
	if err == nil {
		t.Fatal("View succeeded after a nonzero exit")
	}
	if got := strings.Count(err.Error(), "x"); got != 500 {
		t.Fatalf("stderr truncation kept %d bytes, want 500", got)
	}

	if _, err := New().List(context.Background(), workspace, "hub", "pr", "open", 0); err == nil || !strings.Contains(err.Error(), "unknown forge tool") {
		t.Fatalf("invalid tool error = %v", err)
	}
	if _, err := New().List(context.Background(), workspace, "gh", "commit", "open", 0); err == nil {
		t.Fatal("List accepted an invalid kind")
	}
	if _, err := New().Create(context.Background(), workspace, "gh", CreateRequest{Title: "  "}); err == nil {
		t.Fatal("Create accepted an empty title")
	}
	if err := New().Update(context.Background(), workspace, "gh", 1, nil, nil); err == nil {
		t.Fatal("Update accepted no changes")
	}
}
