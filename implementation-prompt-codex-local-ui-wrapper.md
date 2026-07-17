# Claude Code Master Implementation Prompt — Codex Local UI Wrapper

Copy this entire prompt into Claude Code from the root directory where the project should be created or implemented. Provide the project specification file along with the prompt.

---

You are the lead engineer responsible for designing, implementing, validating, and documenting the **Codex Local UI Wrapper** described in the accompanying project specification.

Your job is not merely to produce a plan or scaffold. Implement a working, secure MVP that satisfies the specification's Phase 0 technical spike, Phase 1 requirements, and MVP acceptance criteria. Work autonomously within the repository, make reasonable low-risk engineering decisions, verify the result, and leave the project in a state another engineer can run and continue.

## 1. Authoritative Input

The authoritative requirements are in the project specification supplied with this prompt, expected under one of these names or locations:

- `codex-local-ui-wrapper-project-spec.md`
- `docs/codex-local-ui-wrapper-project-spec.md`
- `docs/project-spec.md`

At the beginning:

1. Locate and read the complete specification.
2. Inspect the repository, including any `CLAUDE.md`, `AGENTS.md`, README, package manifests, source files, tests, and current Git status.
3. Preserve all unrelated existing work.
4. If the project specification conflicts with this implementation prompt, the project specification governs product behavior and this prompt governs the implementation process.
5. If no specification file is available, stop and ask me to place it in the repository. Do not invent a substitute specification.

## 2. Target Outcome

Build a local, installable browser-based application that provides a visual interface for the already installed and working Codex CLI on an Intel-based Mac.

The MVP must allow the user to:

- Launch the local UI in a browser as an app-like experience
- Install or retain it as a PWA in the macOS Dock
- Select a local workspace folder
- Start and resume Codex conversations
- Submit instructions to Codex
- Receive streamed agent messages and activity
- See command execution and tool activity as readable UI items
- Handle Codex approval requests explicitly
- Steer or interrupt an active turn
- See files changed during a turn
- Review readable file diffs
- Open or reveal result files locally
- Use safe, workspace-scoped permissions
- Diagnose common startup, authentication, protocol, and execution problems

The solution must work without the official ChatGPT desktop application and must use the user's existing local Codex installation.

## 3. Required Architecture

Use the following architecture unless repository evidence proves a small adjustment is necessary:

### Frontend

- React
- TypeScript
- Vite
- Installable Progressive Web App
- WebSocket connection to the local controller for bidirectional streaming
- Accessible, responsive desktop-first UI
- Markdown rendering with safe code-block support
- A maintained diff-view component or Monaco diff editor, chosen based on bundle size and implementation reliability

### Local controller

- Node.js with TypeScript
- Express or Fastify; choose one and document why
- Local HTTP API plus a WebSocket endpoint for frontend events
- Bind only to `127.0.0.1`
- Start Codex using `child_process.spawn()` with an argument array and `shell: false`
- Communicate with `codex app-server` through JSONL over standard input/output
- Do not connect the browser directly to Codex app-server
- Do not use app-server's experimental direct WebSocket transport for the MVP

### Repository organization

Prefer an npm-workspaces monorepo unless an existing repository structure should be preserved:

```text
codex-local-workspace/
├── apps/
│   ├── web/
│   └── controller/
├── packages/
│   ├── protocol-generated/
│   ├── protocol-adapter/
│   ├── shared/
│   └── ui/
├── tests/
│   ├── integration/
│   ├── e2e/
│   └── security/
├── scripts/
├── docs/
├── AGENTS.md
├── package.json
└── README.md
```

Keep generated Codex protocol definitions separate from handwritten application models and adapters.

## 4. Critical Codex Integration Rules

Do not scrape terminal output or automate the interactive Codex TUI.

Use `codex app-server` as the rich-client integration layer. Treat the locally installed Codex executable and its generated schemas as the source of truth for the protocol.

Before implementing the protocol adapter:

1. Run `codex --version` and record the detected version in the implementation status.
2. Confirm `codex app-server` starts successfully.
3. Generate types and schemas using commands supported by the installed version, normally:

```bash
codex app-server generate-ts --out ./packages/protocol-generated/src
codex app-server generate-json-schema --out ./packages/protocol-generated/schema
```

4. Inspect the generated output before writing the adapter.
5. Do not hardcode a model name. Use Codex defaults unless the user selects a supported model.
6. Do not assume protocol field names from memory when generated schemas or local help can resolve them.
7. Avoid experimental protocol capabilities in the MVP unless required for an acceptance criterion.
8. If an experimental capability is essential, isolate it behind a feature flag and document it.

Implement the documented lifecycle:

- Start `codex app-server` over standard input/output
- Send `initialize`
- Send the `initialized` notification
- Start, resume, and where supported fork threads
- Start turns with the selected working directory, input, and safe permission configuration
- Stream notifications until turn completion
- Support active-turn steering
- Support active-turn interruption
- Correlate requests and responses by ID
- Handle server-initiated approval or elicitation requests
- Handle app-server exit and malformed messages safely

Create a protocol adapter that converts Codex protocol messages into stable internal UI events. The React application must not depend directly on generated Codex protocol types.

## 5. Authentication and Configuration

- Reuse the existing Codex login and local Codex configuration.
- Do not ask the user to paste an OpenAI API key into the UI.
- Do not read, copy, serialize, transmit, or expose Codex tokens to the browser.
- Never return environment variables or credential-file contents through diagnostics.
- Detect unauthenticated or expired-login conditions and show an actionable instruction rather than a generic failure.
- Respect existing Codex configuration wherever possible.
- UI overrides must be explicit and limited to supported turn-level settings.

## 6. Security Requirements

Security is part of the MVP, not a later enhancement.

Implement all applicable security requirements from the project specification, including:

1. Bind HTTP and WebSocket listeners only to `127.0.0.1`.
2. Generate a high-entropy, per-launch session secret.
3. Require that secret when the browser establishes its controller session.
4. Prevent the secret from appearing in logs, browser history, or error reports where practical.
5. Use `spawn()` or `execFile()` with argument arrays and `shell: false`.
6. Never accept an arbitrary shell command through a browser endpoint.
7. Validate and canonicalize workspace and file paths on the backend.
8. Defend against `..` traversal, encoded traversal, symlink escape, and workspace-switch confusion.
9. Make `workspace-write` the default mode and offer `read-only`.
10. Do not offer `danger-full-access` in the MVP.
11. Never interpret a missing response, disconnected browser, timeout, or exception as approval.
12. Preserve and display rejected approvals.
13. Apply a restrictive Content Security Policy.
14. Validate WebSocket origin and session state.
15. Redact secrets and sensitive environment values from logs and diagnostics.
16. Do not expose a remote-access mode.
17. Do not silently open files outside the active workspace.

For macOS folder selection, use a backend-controlled, fixed native-folder-picker mechanism. If using `osascript`, invoke it with `execFile()` or an equivalent non-shell API and a fixed script; never interpolate browser-provided content into executable AppleScript. Provide a safe manual path-entry fallback with backend validation if the native picker is unavailable.

## 7. UX Requirements

The UI should feel like a useful local desktop workspace, not a terminal embedded in a webpage.

Implement a desktop-first layout with:

### Left sidebar

- Active workspace selector
- Recent workspaces
- New conversation action
- Conversation history
- Settings and diagnostics entry
- Template entry point may be visible but can be marked as a post-MVP enhancement if templates are not required by Phase 1

### Main area

- Conversation header
- Clearly separated user and Codex messages
- Streaming Markdown response
- Integrated activity timeline
- Blocking approval cards
- Multiline prompt composer
- Send, steer, and interrupt controls

### Right panel

- Changed files
- Change status: created, modified, renamed, or deleted
- Unified or side-by-side diff
- Turn summary and verification state

### Activity drawer or expandable timeline

- Command text
- Working directory
- Status
- Duration
- Truncated output with expand/collapse
- Tool-call summary
- Error details written for a human reader

Always show:

- Exact active workspace path
- Current permission mode
- Codex connection state
- Whether a turn is idle, running, waiting for approval, interrupted, failed, or completed

Use progressive disclosure. Show readable summaries by default and raw technical details only when expanded or developer mode is enabled.

## 8. Workspace and File Handling

- A conversation must be explicitly associated with a workspace.
- Never silently apply an existing conversation to a different workspace.
- Retain recent workspace paths locally.
- Removing a recent-workspace entry must never delete the underlying folder.
- Warn, but do not block, when a workspace is not a Git repository.
- Display changed files reported by Codex or verified through a safe workspace comparison.
- Provide readable diffs without assuming Git is present.
- If Git is present, it may be used to improve diff accuracy, but do not make Git mandatory.
- Opening a file, revealing it in Finder, or opening it in VS Code must use a validated canonical path.
- Use `open`, `open -R`, or the `code` CLI through fixed executable calls with argument arrays; do not build shell strings.
- Provide clear errors when VS Code's `code` command is unavailable.
- Do not implement destructive revert operations unless they can be made unambiguous and safely tested. A view-only diff is acceptable for the MVP if the specification's acceptance criteria are satisfied.

## 9. Persistence

Use a local application-data directory for UI-owned state. Do not place application state in the user's selected workspace unless it is project documentation intentionally created by the implementation.

Persist only what the UI owns, such as:

- Recent workspace paths
- UI preferences
- Theme
- Draft prompts
- Display metadata needed to reconnect conversations
- Redacted diagnostic records

Prefer a simple, reliable storage method. SQLite is acceptable, but a validated structured local store is also acceptable if it reduces MVP complexity. Document the choice.

Do not duplicate Codex credentials, complete environment variables, or sensitive Codex-owned state.

## 10. Engineering Standards

- Use strict TypeScript.
- Avoid `any` in handwritten production code unless localized and justified at an untyped boundary.
- Validate untrusted runtime data.
- Separate protocol transport, protocol adapter, application services, and UI rendering.
- Keep modules focused and testable.
- Prefer maintained dependencies and minimize dependency count.
- Do not add a framework or abstraction without a concrete need.
- Add comments for security boundaries and non-obvious protocol behavior, not for self-evident code.
- Ensure linting, formatting, type checking, unit tests, integration tests, and production builds can be run with documented commands.
- Do not modify global Codex configuration unless explicitly required and approved.
- Do not commit or push to Git unless I separately ask you to do so.

## 11. Required Implementation Process

Execute the project in the following stages. Do not skip verification between stages.

### Stage A — Repository and environment assessment

1. Read the project specification and repository instructions.
2. Inspect the existing repository and Git status.
3. Identify installed Node.js, npm, Codex, and relevant macOS versions.
4. Confirm the installed Codex app-server commands and schema-generation support.
5. Identify conflicts, blockers, or high-risk assumptions.
6. Create or update `docs/implementation-status.md` with:
   - Environment summary
   - Codex version
   - Repository state
   - Decisions made
   - Risks and assumptions
   - Current stage
   - Next action

Do not spend the whole session planning. Move directly into the technical spike after documenting the minimum viable plan.

### Stage B — Technical spike

Build the smallest end-to-end proof:

1. Start the local controller.
2. Start `codex app-server` over standard input/output.
3. Complete initialization.
4. Select or configure one test workspace.
5. Start one thread.
6. Submit one harmless read-only instruction.
7. Stream agent text and completion status to a minimal browser page or integration harness.
8. Interrupt a safely controlled test turn.
9. Observe and document the real approval-request protocol if it can be triggered safely.
10. Add automated coverage around JSONL parsing and request correlation.

Do not build the full visual design until this vertical slice works.

Record the spike outcome and exact verification commands in `docs/implementation-status.md`.

### Stage C — MVP foundation

Implement:

- Workspace monorepo and development commands
- React PWA shell
- Local controller HTTP and WebSocket services
- Session-secret handshake
- Codex process manager
- JSONL transport
- Request/response correlation
- Stable protocol adapter
- Workspace selection and validation
- Conversation start and resume
- Streaming message rendering
- Turn-state management
- Approval-request workflow
- Interrupt and steering support

Add tests as each boundary is implemented.

### Stage D — MVP user experience

Implement:

- Sidebar and recent workspaces
- Conversation list and new-conversation flow
- Markdown messages and code blocks
- Activity cards for commands and tools
- Clear turn-state indicators
- Blocking approval UI
- Changed-file list
- Diff viewer
- Open in default application
- Reveal in Finder
- Open in VS Code when available
- Settings for read-only/workspace-write, theme, and supported Codex options
- Diagnostics screen and redacted report
- PWA manifest, icons/placeholders, installability, and offline shell behavior

The application must not imply that Codex can work offline. Offline PWA behavior should cover only the application shell and an explanatory disconnected state.

### Stage E — Hardening and verification

Add or complete:

- Path traversal tests
- Symlink escape tests
- Session-secret and unauthorized-connection tests
- Approval timeout and disconnect tests
- Codex crash and restart tests
- Malformed and unknown protocol-message tests
- Large output and large diff handling
- Browser refresh/reconnect behavior
- Accessibility checks for core workflows
- Production build verification
- End-to-end happy-path tests

Conduct a focused security review of all process-spawning and filesystem endpoints.

### Stage F — Documentation and handoff

Create or update:

- `README.md`
- `AGENTS.md`
- `docs/architecture.md`
- `docs/security-model.md`
- `docs/protocol-compatibility.md`
- `docs/implementation-status.md`
- Example configuration if required

The README must include:

- Prerequisites
- How to confirm Codex works
- Install steps
- Development command
- Production build command
- How to run the local application
- How to install it as a Chrome PWA and keep it in the macOS Dock
- Test commands
- Troubleshooting authentication, missing Codex, app-server failure, port conflict, and missing VS Code CLI
- Security boundaries and known limitations

## 12. Testing Requirements

Use a test strategy proportionate to the security and integration risk.

### Unit tests

At minimum, cover:

- JSONL parsing, including partial and multiple lines
- JSON-RPC ID allocation and response correlation
- Event deduplication
- Protocol-to-view-model mapping
- Path canonicalization and workspace containment
- Template or prompt-draft handling if implemented
- Secret redaction
- Turn-state transitions

### Integration tests

At minimum, cover:

- Initialization handshake using a controlled process fixture or real local app-server where safe
- Thread start and resume
- Turn start, streaming, completion, steering, and interruption
- Approval request, approval, rejection, timeout, and disconnect
- Codex process exit and restart behavior
- Authentication-required behavior
- Controller WebSocket reconnect

### End-to-end tests

At minimum, verify:

- Select a test workspace
- Run a harmless read-only summary
- Display streamed text and activity
- Perform a controlled file creation or modification in a disposable fixture workspace
- Show the changed file and diff
- Interrupt an active turn
- Resume a prior conversation where supported
- Reject an approval request without executing the proposed action
- Build the PWA successfully

Never run destructive tests against a real user folder. Create disposable fixture workspaces under the repository's test or temporary directory.

## 13. Definition of Done

Do not declare completion until:

1. Every MVP acceptance criterion in the project specification has been evaluated.
2. Implemented criteria are demonstrated through tests or repeatable manual verification.
3. Any unmet criterion is listed explicitly with the exact blocker and recommended next action.
4. Type checking passes.
5. Linting passes.
6. Unit tests pass.
7. Integration tests pass, except for any clearly documented environment-dependent test that cannot run locally.
8. End-to-end happy-path verification passes.
9. Production builds succeed.
10. The application starts through the documented command.
11. Security-critical filesystem and process boundaries have automated tests.
12. Documentation is sufficient for a new engineer to install, run, test, and continue development.
13. `docs/implementation-status.md` accurately reflects the final state.

## 14. Progress and Communication Format

Keep updates concise and evidence-based. At meaningful checkpoints report:

```text
Stage:
Completed:
Files changed:
Verification performed:
Important decision or risk:
Next action:
```

Do not repeatedly ask for confirmation on ordinary implementation choices. Make the safest reasonable decision, document it, and continue.

Ask me only when:

- A required specification file is missing
- A choice would materially change product scope
- An external credential or access grant is required
- A destructive action affecting user data is necessary
- Existing user changes conflict directly with required implementation
- A technical limitation makes an acceptance criterion impossible and no safe alternative remains

## 15. Checkpoint and Resume Protocol

Claude Code sessions can end because of context or usage limits. Make the work safely resumable.

After every major stage, update `docs/implementation-status.md` with:

- Timestamp
- Current branch and working-tree summary
- Completed requirements
- Partially completed requirements
- Exact next task
- Commands last run and results
- Known failing tests
- Important protocol discoveries
- Decisions that must not be revisited without cause
- Files that are generated versus handwritten

If you are resuming an earlier run:

1. Read the project specification.
2. Read `docs/implementation-status.md`.
3. Inspect Git status and current files.
4. Verify the recorded state instead of assuming it is correct.
5. Continue from the first incomplete task.
6. Do not recreate completed scaffolding or overwrite working user changes.

If you detect that the previous run stopped mid-edit, repair and validate that work before starting a new feature.

## 16. Scope Control

The completion target is the technical spike plus the MVP/Phase 1 defined in the specification.

Do not spend significant time implementing Phase 2 or Phase 3 features before the MVP is verified. Create clean extension points and document deferred capabilities instead.

Specifically defer unless necessary for the MVP:

- Electron or Tauri packaging
- Multi-agent visualization
- Scheduled tasks
- Full Git client functionality
- Direct in-browser file editing
- Remote access
- Multi-user support
- Plugin and skill management screens
- Advanced prompt-template marketplace or synchronization

## 17. Final Response

When the implementation is complete, provide a concise handoff containing:

1. What was built
2. How to install dependencies
3. How to start the application
4. How to run all checks
5. How to install the PWA in Chrome and keep it in the Dock
6. Which MVP acceptance criteria passed
7. Any remaining limitations or environment-dependent verification
8. The most useful next enhancement

Include exact commands and reference the relevant documentation files. Do not claim successful verification unless you actually ran the corresponding command and observed it succeed.

Begin now by locating the specification, inspecting the repository and environment, creating the implementation-status checkpoint, and then performing the smallest end-to-end app-server technical spike.

