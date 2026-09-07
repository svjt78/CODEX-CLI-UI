# Codex Local Workspace

This repository implements a local, browser-based UI for the installed Codex CLI.

## Engineering Rules

- Keep generated app-server protocol files under `packages/protocol-generated`.
- Do not hand-edit generated protocol files.
- Keep browser-facing models in `packages/shared` and app-server mapping in `packages/protocol-adapter`.
- The browser must never connect directly to `codex app-server`.
- Controller listeners must bind only to `127.0.0.1`.
- Use `spawn()` or `execFile()` with argument arrays and `shell: false` for process work.
- Do not add `danger-full-access` to the UI.
- Do not store or expose Codex credentials, environment variables, or token files.
- Validate and canonicalize workspace/file paths on the controller before filesystem or OS actions.
- Keep `item/tool/requestUserInput` models and browser commands separate from approval models and decisions.
- Require 1-3 questions per structured-input request and at least two unique, non-empty choices per question; reject malformed requests instead of falling back to free text or fabricated options.
- Validate submitted answer keys and values against the controller's pending request before responding to app-server.
- Treat `autoResolutionMs` as display metadata only. Never infer or submit a user answer automatically.
- Do not persist, log, echo, or include secret question answers in diagnostics.
- Correlate `serverRequest/resolved` with the tracked request type; cleanup must never turn a dismissed question or approval into an approved action.
- Apply the interactive-question developer instruction on both new and resumed Codex threads.
- Cover protocol mapping and controller correlation with unit tests, and cover accessible selection, Other/secret input, submission, and status transitions with browser tests.
