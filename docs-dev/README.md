# PiS developer documentation

[English](README.md) | [简体中文](README.zh.md)

This directory explains how PiS works, how to develop and test it, and how to release it. Users should read the guide at [https://pis.modyqyw.top](https://pis.modyqyw.top) instead.

PiS is a desktop shell around pi. It does not implement model calls, store credentials, or replace pi data. Read [Architecture and data flow](architecture.md) before you change code.

## Documents

| Document | Purpose |
|---|---|
| [Architecture and data flow](architecture.md) | Process model, IPC, event flow, data ownership, and security boundaries |
| [Feature implementation](features.md) | Where each feature lives, how it works, and its tests |
| [Local development](development.md) | Environment, commands, layout, generated code, and debugging |
| [Testing](testing.md) | Test layers, manual checks, the full gate, and known gaps |
| [Build, sign, and release](release.md) | Versioning, build, update keys, release script, and verification |
| [Decisions](decisions.md) | Accepted ADRs; read it before a design change |
| [Pitfalls](pitfalls.md) | Problems that happened and the rules that prevent them |
| [UX and visual direction](ux.md) | Layout, interaction, components, and keyboard |
| [Design system](design-system.md) | Tokens, palettes, type scale, components, and extension steps |
| [Documentation site](docs-site.md) | Build and deploy the user guide on Cloudflare Pages |
| [Project history](history.md) | Short timeline from origin to current state |

## Quick start

```sh
git clone https://github.com/ModyQyW/pis.git
cd pis
bun install
bun run dev
```

For the Web UI alone, run `bun run dev:web`. Browser mode uses mock data and does not connect to pi.

Before a commit, run `bun run format` and `bun run check`. [Local development](development.md) lists all commands, and [Testing](testing.md) explains the check gate.

## Documentation rules

- Each page has an English `.md` file and a Chinese `.zh.md` file with a language link at the top. Keep both in sync.
- `docs-user/` covers user-visible behavior only. Do not add architecture, development, release, or deployment notes there.
- User pages live in `docs-user/en/` and `docs-user/zh/`. Update `_nav.json` and the `_meta.json` files when you add or move a page. User links use site paths such as `/guide/install`; Rspress adds the `/zh` prefix for Chinese pages.
- User screenshots go in `docs-user/public/images/`. Developer pages can reference them with a relative path.
- Move a page only after you search the whole repository for the old path.
- Do not create an archive directory. Put accepted tradeoffs in `decisions.md`, the project timeline in `history.md`, and release changes in `CHANGELOG.md`.
- Write docs and comments in ASD-STE100 style. Update the matching page in the same change as the code.

## Related files

- `mygo.config.ts`: app name, slug, bundle ID, default version.
- `rspress.config.ts`: documentation languages, origin, and theme.
- `package.json`: development, check, build, and docs commands.
- `scripts/check.sh`: full check gate.
- `scripts/release.sh`: release flow.
- `scripts/fetch-pi.sh`: downloads the bundled pi for named platforms.
- `AGENTS.md`: agent entry point and working rules.
