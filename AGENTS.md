# Codex Local Workspace

This repository implements a local, browser-based UI for the installed Codex CLI.

## Engineering Rules

- Keep generated app-server protocol files under `packages/protocol-generated`.
- Do not hand-edit generated protocol files.
- Regenerate types and schemas with `npm run generate:protocol`, including experimental fields, and validate adapter compatibility after CLI upgrades.
- Keep browser-facing models in `packages/shared` and app-server mapping in `packages/protocol-adapter`.
- The browser must never connect directly to `codex app-server`.
- Controller listeners must bind only to `127.0.0.1`.
- Use `spawn()` or `execFile()` with argument arrays and `shell: false` for process work.
- Do not add `danger-full-access` to the UI.
- Do not store or expose Codex credentials, environment variables, or token files.
- Validate and canonicalize workspace/file paths on the controller before filesystem or OS actions.
- Keep one primary workspace and at most nine non-overlapping linked roots per conversation; restore the saved workspace set and apply the selected permission mode to every root.
- Keep the run-mode choice in controller memory for one launch. Straight-through modes may auto-approve only verified workspace-scoped requests; broader or ambiguous requests require explicit approval. Super-straight-through forces `workspace-write` while retaining the sandbox.
- Correlate file-change approval paths by thread, turn, and item; clear them on completion and process shutdown so stale paths cannot authorize another request.
- Keep `item/tool/requestUserInput` models and browser commands separate from approval models and decisions.
- Require 1-3 questions per structured-input request and at least two unique, non-empty choices per question; reject malformed requests instead of falling back to free text or fabricated options.
- Validate submitted answer keys and values against the controller's pending request before responding to app-server.
- Treat `autoResolutionMs` as display metadata only. Never infer or submit a user answer automatically.
- Do not persist, log, echo, or include secret question answers in diagnostics.
- Correlate `serverRequest/resolved` with the tracked request type; cleanup must never turn a dismissed question or approval into an approved action.
- Apply the interactive-question developer instruction on both new and resumed Codex threads.
- Keep one planning-and-implementation workflow: enable `default_mode_request_user_input` only for the child CLI process, opt into the experimental API, and explicitly send the default collaboration mode on every turn. Do not modify global Codex configuration.
- Reject turns when the installed CLI lacks interactive implementation support or the conversation already has an active turn, pending question, or pending approval.
- While questions are pending, prioritize the accessible question form, collapse Activity, hide ordinary message inputs, and retain Stop. Submit custom drafts only when Other is selected, using masked inputs for secret answers.
- Cover protocol mapping and controller correlation with unit tests, and cover accessible selection, Other/secret input, submission, and status transitions with browser tests.

## Verification

- Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` before publishing code changes.
- Run browser regressions against the compiled app with `CODEX_LOCAL_WORKSPACE_E2E_PORT=5192 npm run test:e2e` to isolate the test controller from an existing session.
- Live tests in `tests/e2e/live-input.spec.ts` and `tests/e2e/live-documents.spec.ts` require `CODEX_LOCAL_WORKSPACE_LIVE_TEST=1`, an authenticated CLI, and model usage; document tests additionally need Python with `python-docx`, LibreOffice, and Swift/PDFKit.
- Keep README.md aligned with setup commands, supported workflows, approval boundaries, and test prerequisites.
