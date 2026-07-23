# Architecture

Codex Local Workspace is an npm-workspaces monorepo with a React PWA frontend and a local Node.js controller.

## Components

- `apps/web`: React, TypeScript, Vite PWA. It renders conversations, approvals, activity, changed files, diffs, settings, templates, and diagnostics.
- `apps/controller`: Express HTTP API and `ws` WebSocket server bound to `127.0.0.1`.
- `packages/protocol-generated`: TypeScript and JSON Schema generated from the installed Codex CLI.
- `packages/protocol-adapter`: Handwritten mapper from raw app-server messages to stable UI events.
- `packages/shared`: Shared contracts, JSONL parser, redaction, templates.
- `packages/ui`: Small reusable React UI components.

## Runtime Flow

1. Browser loads the PWA from the controller.
2. Controller sets an HttpOnly per-launch session cookie.
3. Browser requires an Approval driven or Straight-through choice. The controller stores it only for the current process and rejects attempts to change it.
4. Browser opens `/ws`; the controller validates the cookie, WebSocket origin, and presence of a launch run mode.
5. Controller starts `codex app-server --stdio` with `spawn()` and `shell: false` on first Codex action.
6. Controller sends `initialize`, then `initialized`.
7. Browser commands become app-server requests such as `thread/start`, `thread/resume`, `turn/start`, `turn/steer`, and `turn/interrupt`.
8. app-server notifications are converted to UI events by `packages/protocol-adapter`.
9. In Approval driven mode, server-initiated approvals are held until the UI sends a decision. In Straight-through mode, the controller auto-approves only structured requests whose paths canonicalize inside the active workspace; all other requests use the same explicit approval flow.
10. File changes come from app-server diff events and from controller workspace snapshots.

## Storage

UI-owned state is stored in:

`~/Library/Application Support/Codex Local Workspace/state.json`

Set `CODEX_LOCAL_WORKSPACE_DATA_DIR` to override this for tests. The store contains recent workspaces, preferences, starter templates, drafts, and redacted diagnostics. It does not store Codex credentials.

## Process Boundaries

The browser never talks directly to `codex app-server`. The controller is the only process that can spawn Codex, open Finder, open files, or launch VS Code.

Codex's global automatic reviewer is not used for Straight-through mode because it can review network and outside-workspace escalations. Keeping the app-server reviewer set to `user` lets the controller preserve those mandatory human-approval exceptions deterministically.
