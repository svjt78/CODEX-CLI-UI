# Codex Local Workspace

Local browser UI for the installed Codex CLI on macOS.

## Prerequisites

- macOS
- Node.js 20+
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
cd /Users/SD60006/Documents/Rest/apps/apps/Codex-CLI-UI/Codex_CLI_UI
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
- **Approval driven** pauses for every Codex approval request, preserving the original behavior.

The choice is kept only in controller memory. Browser refreshes retain it, but stopping and restarting `npm run start` prompts again. It cannot be changed while that controller process is running.

Keep the Terminal window open while using the app. Closing that Terminal process stops the local controller.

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

`npm run test:e2e` starts the local controller and launches installed Google Chrome.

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
- Codex credentials are not stored by this app or sent to the browser.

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
