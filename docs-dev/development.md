# Local development

[English](development.md) | [简体中文](development.zh.md)

## Environment

- Go 1.27.3 or newer.
- Bun 1.4.5.
- A working pi for real session tests. `./scripts/fetch-pi.sh` downloads the bundled pi for the host platform.
- macOS is the main development and manual validation platform. CI runs a runtime self-check on macOS, Windows, and Linux.
- Linux sandbox tests need `bwrap` (bubblewrap). macOS sandbox tests need `sandbox-exec`.

```sh
git clone https://github.com/ModyQyW/pis.git
cd pis
bun install
```

`bun install` installs the Vite+ pre-commit hook. The hook runs `./scripts/check.sh` on commit.

Vite+ is a project dependency. Do not install `vp` globally.

## Start the app

```sh
bun run dev
```

`mygo dev` starts the app window and Vite hot reload.

To debug only the Web UI:

```sh
bun run dev:web
```

Open `http://localhost:17033`. Browser mode uses mock data and a mock chat stream. It does not connect to pi.

`dev:web` loads `code-inspector-plugin`. Hold Option+Shift (macOS) or Alt+Shift (Windows and Linux), then click a DOM node. The source line opens in your editor. The plugin is a dev dependency and is not part of a production build.

The browser preview writes to no real file, so a `code-inspector` jump needs the editor's launcher on `PATH` (VS Code, Cursor, or another editor that `launch-ide` supports).

## Commands

| Command | Purpose |
|---|---|
| `bun run dev` | App window and hot reload |
| `./scripts/fetch-pi.sh` | Download the bundled pi for the host or named platforms |
| `bun run dev:web` | Vite only |
| `bun run format` | `go fmt` and Vite+ formatting |
| `bun run check` | Full check gate |
| `bun run check:web` | Vite+ formatting, lint, and type checks |
| `bun run check:bridge` | Strict TypeScript check for `internal/bridge` |
| `bun run check:i18n` | Chinese translation key coverage check |
| `bun run check:docs` | Local Markdown link, anchor, and internal package coverage check |
| `bun run test` | Frontend Vitest |
| `bun run test:bridge` | bridge Bun tests |
| `bun run build` | Build the local app |
| `bun run build:web` | Build the frontend only |
| `go test ./internal/...` | Go tests, including the real sandbox write test |
| `bun run generate` | Generate `frontend/src/mygo.ts` |
| `bun run cn:build` | Regenerate `cn` class tables after a `--text-*` token change |
| `bun run docs:dev` | Start the user documentation site |
| `bun run docs:build` | Build the user documentation site |
| `bun run docs:preview` | Preview the user documentation site |
| `go run . --self-check` | Runtime self-check without a window |
| `scripts/check-pi-version.sh --strict` | Release check of the pinned pi version |
| `scripts/test-installed-update.sh` | Local signed update install check |

The full gate `scripts/check.sh` runs:

1. Go format check on Git-tracked Go files.
2. Go build, vet, and test, excluding Go packages in `node_modules`.
3. Translation key coverage check (`bun run check:i18n`).
4. Vite+ format, lint, and type checks.
5. Bridge strict TypeScript check (`bun run check:bridge`).
6. Bridge Bun tests.
7. Frontend Vitest.
8. Production frontend build.
9. Local documentation link and anchor check (`bun run check:docs`).
10. User documentation build in English and Chinese.

Before a commit:

```sh
bun run format
bun run check
```

Do not bypass a failed format, lint, type, or test check.

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/), for example `feat(frontend): add the palette picker`.

## Development environment variables

These variables are for development and debugging:

| Variable | Purpose |
|---|---|
| `PIS_PI` | Explicit pi executable. Also works in normal startup |
| `PIS_OPEN` | Open a project at startup in development mode |
| `PIS_OPEN_SESSION` | Open a session file at startup in development mode |
| `PIS_DEV_PROMPT` | Send a prompt after the deep-linked session opens |
| `PIS_GUARD_OVERRIDE` | Force the approval policy: `off`, `smart`, `ask`, or `allow` |
| `PIS_INTEGRATION` | Set to `1` to run the real pi integration test |

`PIS_OPEN_SESSION` also suppresses the last-session restore for that launch, so the deep-linked session is the only one that opens.

Except for `PIS_PI` and the test variable, these variables work only in development mode. Do not put them in the user guide.

## Change a Go service

Exported Go methods are bound to the page.

To add a method:

1. Add an exported method to the service struct.
2. Run `bun run generate`.
3. Add the wrapper to the matching `frontend/src/lib/api-*.ts` module, then spread it in `frontend/src/lib/api.ts`.
4. Run the type check and tests.

Rules:

- Every exported method becomes an IPC method that the renderer can call.
- Do not export a method for tests or internal use.
- Validate parameters from the page as untrusted input.
- Check workspace boundaries and symlinks for path parameters.
- Add context to errors. Do not return a zero value silently.

`frontend/src/mygo.ts` is generated. Do not edit it by hand.

## Change settings

The settings structure is in `internal/settings/settings.go`.

To add a user setting:

1. Add a field to `Settings`.
2. Add the default in `Defaults`.
3. Add validation or migration in `merge`.
4. Add a nullable field to `app.Preferences`.
5. Apply the field in `SetPreferences`.
6. Add a control in the matching section component under `frontend/src/components/settings/`.
7. If the setting changes style, apply a CSS variable or attribute in `App.tsx`.
8. Run `bun run generate`.
9. Add load and migration tests.

Define the default when the field is missing. When a boolean cannot tell "unset" from `false`, use a schema version migration.

The current schema version is `settings.Version` (12). Migrations for older versions live in `merge`; add a migration when a missing value cannot use a plain default.

Repository overrides live in `internal/settings/repo.go` and use `.pis/settings.json` in a workspace. `ResolveSettings` reports each field source. Cosmetic fields always merge. Security fields need project trust. Add a new overridable field in both `RepoConfig` and `ResolveSettings`, then update `RepositorySettings` and its tests.

## Change the bridge

The bridge entry source is in `internal/bridge/bridge.ts`. Helper modules are separate files in `internal/bridge/`.

1. Change the source or a helper module.
2. If you add a source file, add it to `files` in `internal/bridge/bridge.go`.
3. Run the bridge tests.
4. Test the commands with real pi.

`bridge.go` calculates `Version` from the SHA-256 hash of all embedded files. `Ensure` writes the files under `pis-bridge-<Version>` and deletes old `pis-bridge-*` directories. A source change gives a new version without a manual edit.

The bridge registers only `pis-*` names. Do not register a common tool or command name. `internal/bridge/tsconfig.json` provides strict TypeScript checking for the bridge; run `bun run check:bridge` (also run by `scripts/check.sh` and CI).

## Change the frontend API

`frontend/src/lib/api.ts` composes the IPC wrapper between the page and IPC from the `frontend/src/lib/api-*.ts` domain modules. `frontend/src/lib/api-env.ts` holds shell detection and the development mock loader.

- Browser mode uses mock data.
- Mock data must load only in development builds.
- Guard every mock branch with `import.meta.env.DEV` or `MOCK`.
- A production build must not contain mock data.

Use `t()` for user-visible text. Add the Chinese key in `frontend/src/lib/i18n-zh.ts`. Do not call `t()` at module scope. Call it during render.

## Debug

### Browser UI

`bun run dev:web` is for layout, style, and state debugging. Mock data covers:

- Projects, sessions, and files.
- Chat streaming, code blocks, Mermaid, and math.
- Approval, trust, MCP, worktree, and sign-in dialogs.
- Settings changes, including font size and send key.

Mock data does not send real model requests.

### Real pi

`bun run dev` uses real pi. During a test:

- The pi version must be between `1.6` and `2`.
- Sessions write to the pi data directory.
- Tool calls execute for real.
- Test projects must not contain important data.

### Real pi integration test

```sh
PIS_INTEGRATION=1 go test ./internal/agent -run TestStartAndInspectRealPi
```

The test starts pi, reads state and commands, then closes the session. It sends no prompt. See [Testing](testing.md).

### Logs and errors

- App startup errors go to stderr.
- When the pi process crashes, the interface shows the last stderr lines.
- Diagnostics contains paths and versions, not prompts or credentials.
- Do not print prompts, credentials, or full session content in code.

## Code rules

- Do not fake tool results, approval results, or session state.
- Do not swallow errors. Add context, and deliver the error to the user or an error handler.
- pi session, credential, and trust files are read-only. Explicit user actions may delete a session or write `mcp.json`, `settings.json`, or `models.json` (ADR-020).
- Resolve symlinks in new path checks.
- Set byte limits in new session file reads.
- Use virtualization or a size limit in new lists.
- Implement the UI for a new setting, or delete the setting.
- Delete bindings and generated files with the code.
- Documentation: user pages cover user behavior; developer pages cover design and evidence.
- Write docs and comments in ASD-STE100 style: short sentences, active voice, one instruction per sentence, and one term for one thing.
- When you change code, update the comments in the changed functions and the matching `docs-dev/` and `docs-user/` pages in the same change. Update both languages.
- Before a release, check that the docs and comments describe the code in the release.

## Build the local app

```sh
bun run build
open "build/darwin-arm64/PiS.app"
```

A local build uses an ad-hoc signature. Gatekeeper can ask on the first open.

Cross-platform builds, signing, update keys, and release steps are in [Build, sign, and release](release.md).

## Related

- [Architecture and data flow](architecture.md)
- [Feature implementation](features.md)
- [Testing](testing.md)
- [Pitfalls](pitfalls.md)
- [Decisions](decisions.md)
