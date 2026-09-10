# Codex Local Workspace

Local browser UI for the installed Codex CLI on macOS.

## Prerequisites

- macOS
- Node.js 20.19+ or 22.12+ (required by Vite 7)
- npm 10+
- Codex CLI installed and logged in
- Chrome for PWA installation and the included e2e smoke test

Confirm Codex:

```bash
codex --version
codex app-server --help
```

If Codex needs authentication:

```bash
codex login
```

## Install

```bash
npm install
npm run build
```

## Run

After booting your laptop, launch the app from Terminal:

```bash
cd /path/to/Codex_CLI_UI
npm run start
```

Wait until Terminal prints:

```text
Codex Local Workspace is running at http://127.0.0.1:5174
```

Then open Chrome and go to:

```text
http://127.0.0.1:5174
```

On each controller launch, the browser requires one run-mode choice:

- **Straight-through** automatically resolves only permission requests whose complete scope is verified inside the selected workspace and current permission mode. Network access, command escalations, outside-workspace paths, protected `.git`/`.codex` paths, symlink escapes, globs/special paths, and ambiguous requests still require explicit approval.
- **Super-straight-through** forces `workspace-write` for that controller launch and automatically approves verified writes inside selected workspaces. Broader or unverified requests, including command escalation, network access, and outside-workspace writes, ask for explicit approval. The sandbox remains in place; this is not unrestricted access.
- **Approval driven** pauses for every Codex approval request, preserving the original behavior.

The choice is kept only in controller memory. Browser refreshes retain it, but stopping and restarting `npm run start` prompts again. It cannot be changed while that controller process is running.

Keep the Terminal window open while using the app. Closing that Terminal process stops the local controller.

After pulling changes, run `npm install` and `npm run build` again before starting. `npm run start` serves the compiled app; it does not rebuild source changes.

## Interactive questions

The app has one workflow for planning, interactive questions, and implementation. There is no mode dropdown. You can ask for clarification first and then have Codex edit files in the same conversation.

The controller enables the installed CLI's `default_mode_request_user_input` feature for its child process and explicitly uses the implementation-capable collaboration mode on every turn, including older conversations saved in Plan mode. This does not modify global Codex configuration or permission/approval settings. The feature is under development in Codex CLI 0.153.4; unsupported installations fail to start rather than silently pretending questions were sent. This integration opts into the experimental app-server API, and protocol generation includes experimental fields.

When Codex needs a choice or clarification, the conversation pauses and displays an interactive multiple-choice form instead of relying on a plain-text question. A request can contain up to three questions, and all answers are submitted together so Codex can continue the same turn.

While questions are pending, the form takes priority: Activity collapses, ordinary message inputs are hidden, and a Stop control remains available. You can expand Activity manually. The question area remains scrollable in short windows and at enlarged page scale; normal inputs return after the questions are answered or dismissed.

- Select one option for every question.
- **Other** and its custom-answer field appear only when Codex explicitly allows them.
- Selecting **Other** reveals and focuses a full-width text area below the choices (a masked field for secret answers). Enter your answer and complete all questions to enable **Submit answers**. Multiline answers are supported; switching choices preserves your draft within the pending form.
- Custom text is submitted only when **Other** is selected for that question. Selecting a standard option submits only its label; any hidden custom draft is ignored, including secret drafts.
- Secret custom answers use password inputs and are not retained or displayed after submission.
- A suggested response window may be displayed, but the UI never chooses or submits an answer automatically.
- Invalid requests without at least two usable choices fail closed and are reported in Diagnostics; the UI does not substitute generic choices or free text.

Command, file-change, and permission approvals remain separate security decisions with their existing purpose-built controls. App-server cleanup events also dismiss stale question forms without treating them as approved actions.

## Multi-workspace conversations

A conversation can use one primary workspace plus up to nine linked workspaces:

1. Select the primary workspace from the sidebar.
2. Use **Add workspace** in the conversation header to link another folder.
3. Start or continue the conversation. Codex keeps the primary folder as its working directory and can reference every linked folder.

All selected roots follow the current permission mode. In `workspace-write`, each root is an explicit writable sandbox root; in `read-only`, none of them are writable. Linked workspaces can be added or removed between turns, and the saved set is restored with the conversation. Overlapping roots are rejected so each file belongs to exactly one selected workspace.

If the UI opens but reports `Codex unavailable`, authenticate Codex and restart the app:

```bash
codex login
npm run start
```

To stop the app, press `Ctrl+C` in the Terminal window running `npm run start`.

Short form:

```bash
npm run start
```

Open:

```text
http://127.0.0.1:5174
```

Development command:

```bash
npm run dev
```

`npm run dev` builds packages and the web app, then starts the local controller.

## Chrome PWA Install

1. Start the app with `npm run start`.
2. Open `http://127.0.0.1:5174` in Chrome.
3. Use Chrome's install button in the address bar, or Chrome menu > Save and share > Install page as app.
4. Keep the installed app in the macOS Dock.

The PWA shell can load while disconnected, but Codex work requires the local controller and installed Codex CLI.

## Verification

```bash
npm run verify:env
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

`npm run test:e2e` launches installed Google Chrome and starts the compiled local controller, or reuses an existing controller on the default port. To isolate the browser regression suite from a running app, use a separate port:

```bash
CODEX_LOCAL_WORKSPACE_E2E_PORT=5192 npm run test:e2e
```

The two live-model tests are skipped unless `CODEX_LOCAL_WORKSPACE_LIVE_TEST=1`. To verify real interactive questions, multiline Other answers, file creation, and questions after reopening a conversation:

```bash
CODEX_LOCAL_WORKSPACE_E2E_PORT=5191 CODEX_LOCAL_WORKSPACE_LIVE_TEST=1 npm run test:e2e -- live-input.spec.ts
```

To test real Word/PDF generation without touching an existing app session:

```bash
CODEX_LOCAL_WORKSPACE_E2E_PORT=5191 CODEX_LOCAL_WORKSPACE_LIVE_TEST=1 npm run test:e2e -- live-documents.spec.ts
```

This opt-in test uses an authenticated CLI/model (and consumes model usage), a temporary workspace, and a separate controller. It requires macOS, Python with `python-docx`, LibreOffice, and Swift/PDFKit. It verifies source preservation, edited DOCX contents, PDF contents/page count, and browser approval of only the fixed test export command. Test-controller state is isolated by port.

## Development layout

- `apps/web`: React browser UI.
- `apps/controller`: local HTTP/WebSocket server, CLI process management, workspace validation, and approval handling.
- `packages/shared`: browser-facing models and commands.
- `packages/protocol-adapter`: mapping between app-server protocol and app models.
- `packages/protocol-generated`: generated CLI types and JSON schemas.
- `packages/ui`: shared UI components.

Regenerate protocol files from the installed CLI with `npm run generate:protocol`, then run the verification commands above. This includes experimental fields needed by the interactive workflow; do not edit generated files manually. See [AGENTS.md](AGENTS.md) for repository engineering rules.

## Security Boundaries

- Controller binds only to `127.0.0.1`.
- Browser sessions require an HttpOnly per-launch cookie.
- A launch-scoped run mode must be selected before the browser can open the controller WebSocket.
- WebSocket upgrades validate origin and session state.
- The browser never connects directly to `codex app-server`.
- Codex is spawned with an argument array and `shell: false`.
- File paths are canonicalized and checked against the selected workspace.
- `danger-full-access` is not exposed.
- Straight-through mode never auto-approves network access, command escalations, outside-workspace or protected metadata access, permission-mode expansion, or requests whose scope cannot be canonicalized and verified.
- Super-straight-through keeps the workspace sandbox and network denial by default, never exposes `danger-full-access`, and asks for explicit approval when a request needs broader permissions or cannot be verified.
- Codex credentials are not stored by this app or sent to the browser.
- Structured question answers are validated against the pending request on the controller before they are returned to Codex.
- Secret custom answers are neither persisted nor included in diagnostics.

## Troubleshooting

- Missing Codex: install Codex CLI and confirm `codex --version`.
- Authentication failure: run `codex login` in Terminal, then restart this app.
- app-server startup failure: run `codex app-server --help`; check diagnostics in the UI.
- Port conflict: set `CODEX_LOCAL_WORKSPACE_PORT=5175 npm run start`.
- VS Code action fails: install the `code` command from VS Code's Command Palette.
- Playwright browser missing: this project uses installed Google Chrome via Playwright channel `chrome`.

## Current Limitations

- One active turn is the intended MVP path.
- Prompt templates are starter templates; full create/edit/delete organization is deferred.
- Attachments, personality controls, conversation rename/archive/fork UI, and Git revert actions are deferred.
- Diff rendering is functional but can be optimized for very large diffs.
- app-server integration depends on the installed Codex protocol version.
- Structured questions require an installed Codex version that supports `item/tool/requestUserInput`.
