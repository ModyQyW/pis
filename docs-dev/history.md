# Project history

[English](history.md) | [简体中文](history.zh.md)

This page is the short record of how PiS was built. Measured research is in [Research](research.md), and accepted tradeoffs are in [Decisions](decisions.md). Release changes and dates are in [CHANGELOG](../CHANGELOG.md).

## Origin and research

PiS started as a desktop shell around pi on mygo: a small native window with a rich transcript, real pi sessions, approvals, plan mode, extensions, and a release pipeline. It is not a second agent runtime and does not store credentials or replace pi data. ADR-023 later shipped the unmodified pi standalone package with the app.

The research compared mygo, the pi RPC and SDK paths, and five existing pi clients. It ran prototypes for RPC sessions, extension UI, project trust, a resumed 243-message session, pty sign-in, and a mygo hello build. Key findings:

- RPC reuses real pi extensions and isolates crashes.
- The SDK would require a second implementation of the loader, auth, and extension UI bridge.
- Direct JSONL first paint is faster than waiting for `get_messages`.
- RPC cannot show pi's project trust prompt, so the app must ask.
- The pi RPC UI subset is a real limit; PiS states it instead of faking TUI components.

## Decisions and build

The main architecture choices are RPC, one pi process per open session, app-side trust before spawn, JSONL first paint with pi as authority, delta-only streaming with a 16 ms coalescer, a bundled `pis-*` bridge, pi-owned sessions and credentials, and a small versioned settings file in a system webview. The ADRs record the full reasoning.

The V1 build moved from the Go/React shell to real pi sessions, streaming Markdown, tool cards, approvals, plan mode, changes, worktrees, search, extensions, localization, and packaging. Later releases added a Pi configuration GUI, a macOS write sandbox, permission rules and grants, shipped pi, and the 0.0.30 workflow features: review, staging and commit, forge access, roles, spend tracking, named agents, local memory, and LSP/DAP tools. 0.0.31 fixed the safety and correctness findings from the 0.0.30 review. 0.0.32 added goal budgets and loops, prewalk, advisor, voice, plan review, structural editing, file preview formats, compaction control, stream rules, session operations, profiles, an extension catalog, keybindings, and Vim prompt mode. 0.0.33 fixed the correctness, safety, and data-loss findings from the 0.0.32 review.

[Features](features.md) maps the result to the current code. [Testing](testing.md) lists the verification layers and the latest release checks.

## Current state

- Version 0.0.33 is the current public release.
- macOS arm64 is the main runtime-validated platform. Windows and Linux artifacts build, but runtime QA is incomplete.
- macOS uses an ad-hoc signature and is not notarized. The Windows installer is unsigned.
- Updates use GitHub Releases with an Ed25519 key and full archives (no deltas).
- The documentation site is at `https://pis.modyqyw.top`.
- The user guide, developer guides, and CHANGELOG are bilingual.

## Related

- [Research](research.md)
- [Decisions](decisions.md)
- [Pitfalls](pitfalls.md)
- [Release](release.md)
