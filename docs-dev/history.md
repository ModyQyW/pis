# Project history

[English](history.md) | [简体中文](history.zh.md)

This page records how PiS was built. Accepted tradeoffs are in [Decisions](decisions.md). Release changes and dates are in [CHANGELOG](../CHANGELOG.md).

## Origin

PiS started as a desktop shell for pi on mygo: a small native window with a transcript, real pi sessions, approvals, plan mode, extensions, and a release pipeline. It is not a second agent runtime. It stores no credentials and does not replace pi data. ADR-023 later bundled the unmodified pi standalone package with the app.

Early prototypes found five limits:

- RPC reuses real pi extensions and isolates crashes.
- The SDK would need a second loader, auth, and extension UI bridge.
- Reading JSONL for the first paint is faster than waiting for `get_messages`.
- RPC cannot show pi's project trust prompt, so PiS asks before it starts pi.
- The pi RPC UI subset has limits. PiS states these limits and does not fake TUI components.

## Architecture

PiS uses RPC, one pi process per open session, app-side trust before spawn, JSONL first paint with pi as authority, delta-only streaming with a 16 ms coalescer, and a bundled `pis-*` bridge. Sessions and credentials stay with pi. App settings use one small versioned file. [Decisions](decisions.md) records the full reasoning.

## Milestones

V1 delivered real pi sessions, streaming Markdown, tool cards, approvals, plan mode, changes, worktrees, search, extensions, localization, and packaging. Releases 0.0.30 to 0.0.46 added review and diff comments, Git staging and commit, forge access, model roles, usage, named agents, memory, LSP and DAP tools, workflow loops and stream rules, profiles, session operations, multi-root workspaces, security scans, diagnostics, live collaboration, checkpoints, and external package sources.

0.0.47 adds the active-session status inbox in the sidebar, checkpoint source selection with pi-rewind, first-run limit notes, CI formatting hardening, internal package coverage checks, dependency updates, and module splits in `internal/app`, `internal/bridge`, and the frontend API and locale modules.

0.0.48 adds settings cards for updates, appearance, and text options; eight color palettes with live previews; code and text font families and body text size; unsaved pi executable path confirmation; and a restart-and-update action in Settings.

[Feature implementation](features.md) maps the features to the current code. [Testing](testing.md) lists the check layers and release evidence.

## Current state

- Version 0.0.48 is the current public release.
- macOS arm64 is the main manually validated platform. CI runs a runtime self-check on macOS, Windows, and Linux; full manual desktop QA on Windows and Linux is still limited.
- Without Apple signing secrets, macOS uses an ad-hoc signature and is not notarized. With the secrets, the release workflow can sign and notarize the app. The Windows installer is unsigned.
- Updates use GitHub Releases with an Ed25519 key and full archives (no deltas). `scripts/test-installed-update.sh` checks a local signed update.
- The documentation site is at `https://pis.modyqyw.top`.
- The user guide, developer guides, and CHANGELOG are bilingual.

## Related

- [Decisions](decisions.md)
- [Pitfalls](pitfalls.md)
- [Release](release.md)
