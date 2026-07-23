# Implementation Status

## 2026-07-22 Launch Run Modes

### Completed

- Added a mandatory browser run-mode prompt once per controller launch.
- Added Approval driven and Straight-through modes.
- Kept the choice in controller memory so refreshes retain it and controller restarts prompt again.
- Locked the choice until restart and rejected WebSocket upgrades before selection.
- Added a visible run-mode status and locked-mode explanation in Settings.
- Preserved `workspace-write` / `read-only`; `danger-full-access` remains unavailable.
- Implemented fail-closed Straight-through routing:
  - verified in-workspace filesystem grants can continue automatically
  - network access always requires explicit approval
  - command escalations always require explicit approval
  - outside-workspace, protected metadata, read-only expansion, symlink, glob/special, malformed, unsupported, and ambiguous requests require explicit approval
- Recorded automatic approvals in the Activity view.
- Added launch-state, classifier, symlink-escape, network, outside-path, and browser-flow tests.

### Design Constraint

Codex automatic review is global for eligible approval requests and can review sandbox, network, and outside-workspace escalations. Because this app requires network and outside-workspace access to always remain express user decisions, Straight-through keeps `approvalsReviewer: "user"` and performs only deterministic controller-side auto-resolution.

### Verification

```bash
npm run typecheck
npm run lint
npm test
npm run build
CODEX_LOCAL_WORKSPACE_E2E_PORT=5187 npm run test:e2e
```

All passed: 12 test files / 33 unit, integration, and security tests; production build; and 7 Chrome E2E tests. The E2E port override was used to avoid disturbing an existing controller on the default port.

## 2026-07-17 Stage A - Repository and Environment Assessment

### Environment Summary

- Workspace: `/Users/SD60006/Documents/Rest/apps/apps/Codex-CLI-UI/Codex_CLI_UI`
- macOS: 15.6.1 build 24G90
- Node.js: v20.19.0
- npm: 10.8.2
- Codex CLI: `codex-cli 0.144.5`
- Repository state: no `.git` repository detected; initial folder contained only the project specification and implementation prompt.

### Codex App-Server Capability Check

- `codex app-server --help` succeeds.
- `codex app-server generate-ts --help` succeeds and supports `--out`.
- `codex app-server generate-json-schema --help` succeeds and supports `--out`.
- The CLI emits a warning about failing to create PATH aliases due to macOS permission restrictions, but the commands still complete.

### Decisions Made

- Build a fresh npm workspaces monorepo matching the specification because no existing implementation was present.
- Use Express for the local HTTP API because the controller needs a small, familiar middleware surface for static PWA hosting, JSON endpoints, CSP headers, and WebSocket upgrade sharing.
- Use `ws` for the browser-controller WebSocket layer.
- Keep app-server protocol-generated files in `packages/protocol-generated` and map them to handwritten UI events in `packages/protocol-adapter`.
- Store UI-owned state under the user's application data directory, not in selected workspaces.
- Default permission mode remains `workspace-write`; `read-only` is the only alternate mode exposed.

### Risks and Assumptions

- The exact app-server protocol must be taken from generated local schemas and verified with a real handshake before the final adapter is considered complete.
- Some full acceptance checks depend on the user's Codex authentication and model/network availability.
- PWA Dock retention is documented and implemented through a manifest/service worker; automated macOS Dock verification is not expected in this repo.
- The workspace is not currently a Git repository, so diff support must not require Git.

### Current Stage

Stage A completed.

### Next Action

Generate TypeScript and JSON Schema protocol files from the installed Codex CLI, inspect them, then implement the controller transport and technical spike.

## 2026-07-17 Final MVP Checkpoint

### Completed

- Generated Codex app-server TypeScript and JSON Schema protocol files under `packages/protocol-generated`.
- Built npm-workspaces monorepo with React/Vite PWA and Node/Express controller.
- Implemented local controller bound to `127.0.0.1`.
- Implemented HttpOnly per-launch session cookie and WebSocket origin/session validation.
- Implemented Codex app-server stdio process manager using `spawn()` with `shell: false`.
- Implemented `initialize` / `initialized`, `thread/start`, `thread/resume`, `thread/list`, `turn/start`, `turn/steer`, and `turn/interrupt`.
- Implemented request/response correlation and malformed JSONL handling.
- Implemented server-request approval UI flow for command, file-change, and permission requests.
- Implemented stable protocol-to-UI event adapter.
- Implemented workspace validation, recent workspaces, native folder picker, manual path fallback, file open, Finder reveal, and VS Code open.
- Implemented snapshot-based changed-file detection and unified diff fallback without requiring Git.
- Implemented React PWA shell with sidebar, conversation view, activity drawer, approvals, changed files, diff panel, templates, settings, and diagnostics.
- Implemented starter prompt templates.
- Implemented strict TypeScript, linting, unit tests, security tests, integration fixture tests, e2e smoke test, and production build.
- Wrote README, architecture, security model, and protocol compatibility docs.

### Real Codex Spike Result

- Date: 2026-07-17
- Codex CLI: `codex-cli 0.144.5`
- Transport: `codex app-server --stdio`
- Workspace: disposable folder under macOS temp directory
- Result:
  - `initialize` succeeded.
  - `initialized` notification accepted.
  - `thread/start` succeeded.
  - `turn/start` succeeded in `read-only`.
  - `item/agentMessage/delta` streamed text.
  - `turn/completed` returned status `completed`.
- Assistant text observed: `I can read the disposable workspace name: clw-spike-...`
- Note: The spike had to run outside the Codex execution sandbox because app-server needs normal access to `~/.codex`.

### Verification Performed

```bash
npm install
npm run verify:env
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

Results:

- `npm run verify:env`: passed outside sandbox.
- `npm run typecheck`: passed.
- `npm run lint`: passed.
- `npm test`: passed, 10 files / 19 tests.
- `npm run build`: passed.
- `npm run test:e2e`: passed in installed Google Chrome outside sandbox.

### Known Warnings

- Vite reports the main UI chunk is slightly over 500 kB after minification. This is acceptable for the local MVP; future work can lazy-load markdown/diff rendering.
- Vitest warns that `vitest.workspace.ts` is deprecated in favor of `test.projects`; tests still pass.

### Deferred / Partial Requirements

- Full template CRUD and organization are deferred; starter templates are available and usable.
- Attachments/images are deferred until the installed Codex protocol support is mapped into the UI.
- Model, reasoning, personality, rename/archive/fork, and advanced conversation controls are not exposed in the first UI pass.
- E2E covers PWA shell startup; full Codex turn E2E is documented through the real app-server spike because it depends on authenticated local Codex state.
- Large diff virtualization is not implemented; current UI uses truncation/snapshot limits and a maintained diff component.

### Files Generated vs Handwritten

- Generated: `packages/protocol-generated/src`, `packages/protocol-generated/schema`, `dist` folders after builds.
- Handwritten: all files under `apps`, `packages/shared`, `packages/protocol-adapter`, `packages/ui`, `tests`, `scripts`, and `docs` except generated protocol outputs.

### Next Task

Run `npm run start`, open `http://127.0.0.1:5174`, select a real workspace, and perform a user-accepted interactive turn through the UI.

## 2026-07-17 Workspace Input Fix

### Issue

Manual workspace path entry could crash the React page after typing. Playwright reproduced the failure: the input existed initially, but after `fill()` the page raised `Cannot read properties of null (reading 'value')`.

### Cause

The input handler read `event.currentTarget.value` inside the asynchronous React state updater. The event target could be null by the time the updater ran.

### Fix

- Capture the input value before calling `setState`.
- Rename the field to `Workspace path` and the action to `Use path`.
- Add focus/caret styling so the path field is visibly editable.
- Add recent workspace selection/removal controls.
- Strengthen Playwright e2e coverage to fill a real temporary workspace path, click `Use path`, and verify the UI switches to the canonical workspace.

### Verification

```bash
npm run build
npm run test:e2e
npm run lint
npm run typecheck
```

All passed. A direct Playwright probe also confirmed the input retains the typed path and emits no page errors.

## 2026-07-17 Duplicate Prompt Display Fix

### Issue

When a prompt was submitted, the UI showed it twice: once as the local optimistic message and once when Codex app-server emitted the confirmed `userMessage` item.

### Fix

`upsertMessage` now detects a server-confirmed user message with the same normalized text as a pending local user message and replaces the local item instead of appending another card.

### Verification

Added Playwright coverage that mocks the controller stream, submits `Summarize the deck`, emits a matching server-confirmed user message, and asserts there is still exactly one `.message-user` card.

```bash
npm run build
npm run test:e2e
npm run lint
npm run typecheck
```

All passed.
