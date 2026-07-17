# Codex Local UI Wrapper — Project Specification

**Working name:** Codex Local Workspace  
**Version:** 1.0  
**Date:** July 17, 2026  
**Status:** Proposed for implementation

## 1. Executive Summary

Build a local, browser-based graphical interface around the installed Codex CLI to provide a more approachable and flexible experience on an Intel-based Mac. The application will let a user choose a local folder, converse with Codex, monitor its work, approve sensitive actions, review file changes, and reuse saved workflows without operating primarily through Terminal.

The recommended solution is an installable Progressive Web App (PWA) backed by a local Node.js service. The Node.js service will start `codex app-server` as a child process and communicate with it through newline-delimited JSON over standard input and output. The browser UI will communicate only with the local Node.js service.

The first release will be local-only, single-user, and optimized for safe work within a selected folder. It will reuse the user's existing Codex installation, authentication, configuration, skills, plugins, and permission model.

## 2. Problem Statement

Codex CLI can work directly with local files on the user's Intel Mac, but its terminal interface is less convenient for:

- Choosing and switching among folders and projects
- Reviewing long conversations and past work
- Seeing commands, tools, and agent activity in an understandable timeline
- Approving or rejecting requested actions
- Comparing file changes visually
- Reusing common prompts and workflows
- Managing attachments and generated artifacts
- Operating Codex from a Dock-accessible application window

The official ChatGPT desktop application does not support Intel-based Macs. A local web application can close much of this usability gap while retaining Codex's local filesystem access through its backend process.

## 3. Product Vision

Create a safe, local-first workspace that makes Codex feel like a desktop application without replacing or reimplementing Codex itself.

The product should expose Codex's capabilities through a clear interface while keeping execution, authentication, sandboxing, approvals, and agent behavior under Codex's control.

## 4. Objectives

### 4.1 Primary objectives

1. Provide an intuitive graphical interface for Codex on an Intel Mac.
2. Allow the user to select a local workspace and let Codex read or modify files within it.
3. Support persistent, resumable conversations.
4. Stream agent messages, commands, tool activity, progress, and completion status.
5. Present approval requests clearly and require explicit decisions.
6. Show file changes through readable summaries and side-by-side diffs.
7. Provide saved prompt templates for repeatable work.
8. Make the application installable in Chrome and pinnable to the macOS Dock.

### 4.2 Secondary objectives

- Open selected or modified files in VS Code or Finder.
- Support attachments and images when the installed Codex version supports them.
- Expose model, reasoning, personality, sandbox, and approval settings supported by the installed Codex version.
- Provide a foundation for future multi-agent views, scheduled work, plugins, skills, and richer document workflows.

## 5. Non-Goals for Version 1

- Reimplementing the Codex model, agent loop, sandbox, or approval engine
- Providing remote access over the public internet
- Supporting multiple users or shared workspaces
- Replacing VS Code as a code editor
- Building a full Git client
- Automatically approving sensitive or destructive actions
- Exposing Codex authentication tokens to the browser
- Supporting the experimental direct app-server WebSocket transport
- Matching every feature of the official ChatGPT desktop application
- Packaging a native `.app` with Electron or Tauri in the first release

## 6. Target User

The initial user is a technically capable professional who:

- Uses an Intel-based Mac
- Has Codex CLI installed and working
- Wants Codex to work with local code, documents, spreadsheets, reports, prompts, and project folders
- Prefers a visual, reusable workflow over a terminal-only experience
- May use VS Code, but also needs broader folder- and document-oriented workflows

## 7. Key Use Cases

### UC-01: Start work in a local folder

The user selects a folder, chooses the desired access level, enters an instruction, and starts a Codex turn.

### UC-02: Review and modify files

The user asks Codex to analyze or update files, follows progress in the activity view, reviews the proposed changes, and opens affected files or diffs.

### UC-03: Approve an action

Codex requests permission for an action. The UI explains the request, shows its scope, and lets the user approve or reject it.

### UC-04: Resume previous work

The user selects a previous conversation associated with a workspace and continues it without losing context.

### UC-05: Run a saved workflow

The user chooses a prompt template such as “Analyze this folder,” “Consolidate requirements,” or “Create a report,” fills in any variables, and submits it.

### UC-06: Steer or stop active work

While Codex is running, the user sends a correction or additional instruction, or interrupts the active turn.

### UC-07: Open a result externally

The user opens a changed file in VS Code, reveals it in Finder, or downloads/opens a generated artifact.

## 8. Recommended Solution Architecture

```mermaid
flowchart TD
    UI["React PWA"]
    Controller["Local Node.js controller"]
    Codex["codex app-server"]
    Workspace["Selected local workspace"]
    Service["OpenAI service"]

    UI <--> Controller
    Controller <--> Codex
    Codex <--> Workspace
    Codex <--> Service
```

### 8.1 Frontend

- React with TypeScript
- Vite for local development and production builds
- Installable PWA manifest and service worker
- WebSocket connection to the local controller for bidirectional events
- Monaco Editor or a purpose-built diff component for file comparisons
- Markdown rendering with fenced-code support

### 8.2 Local controller

- Node.js with TypeScript
- Express or Fastify for the local HTTP API
- WebSocket server for browser event streaming
- Starts `codex app-server` using `child_process.spawn()` with `shell: false`
- Parses JSONL messages received from app-server
- Correlates JSON-RPC request and response IDs
- Relays supported notifications and server-initiated requests to the UI
- Provides narrowly scoped local endpoints for folder selection, opening files, and revealing files in Finder

### 8.3 Codex integration

- Use `codex app-server` over standard input/output
- Perform the required `initialize` and `initialized` handshake
- Use `thread/start`, `thread/resume`, and `thread/fork` for conversation management
- Use `turn/start`, `turn/steer`, and `turn/interrupt` for active work
- Stream agent messages, command execution, tool activity, file changes, token usage, and completion events supported by the installed version
- Generate TypeScript protocol definitions from the installed CLI:

```bash
codex app-server generate-ts --out ./server/generated
```

### 8.4 Why standard input/output is preferred

The Node.js controller will own the Codex child process and communicate through JSONL over standard input/output. This avoids exposing app-server directly to the browser and avoids depending on its experimental WebSocket transport.

## 9. Functional Requirements

### 9.1 Application startup

**FR-001** The application shall verify that the `codex` executable is available.  
**FR-002** The application shall display the detected Codex version.  
**FR-003** The application shall report a clear remediation message if Codex is missing, cannot start, or requires authentication.  
**FR-004** The controller shall start one managed app-server process for the local application session.  
**FR-005** The controller shall restart app-server after an unexpected failure, subject to a limited retry policy.  
**FR-006** The application shall expose a health indicator for the UI, controller, and Codex connection.

### 9.2 Workspace management

**FR-010** The user shall be able to choose a local folder through a native folder-selection dialog or an equivalent local picker.  
**FR-011** The application shall display the active workspace path prominently.  
**FR-012** The application shall retain a list of recent workspaces locally.  
**FR-013** The user shall be able to remove a workspace from the recent list without deleting the folder.  
**FR-014** Each new turn shall explicitly specify or inherit the selected working directory.  
**FR-015** The application shall prevent an active conversation from silently switching to another workspace.  
**FR-016** The application shall warn the user when a selected folder is not version-controlled, without preventing its use.

### 9.3 Conversation management

**FR-020** The user shall be able to start a new conversation.  
**FR-021** The application shall display saved conversations associated with the active workspace.  
**FR-022** The user shall be able to resume an existing conversation.  
**FR-023** The user shall be able to rename, archive, and unarchive conversations when supported.  
**FR-024** The user shall be able to fork a conversation without changing the original.  
**FR-025** Conversation messages shall render Markdown, code blocks, tables, links, and file references.  
**FR-026** The application shall clearly distinguish user messages, agent messages, system status, commands, tool activity, and approval requests.

### 9.4 Prompt composition

**FR-030** The user shall be able to enter and submit multiline instructions.  
**FR-031** The user shall be able to attach supported local files and images.  
**FR-032** The user shall be able to stop a queued submission before it begins.  
**FR-033** The application shall keep an unsent draft when the user changes conversations.  
**FR-034** The composer shall support reusable prompt templates.  
**FR-035** Templates shall support simple variables such as workspace name, file name, objective, output format, and constraints.  
**FR-036** The user shall be able to create, edit, duplicate, organize, and delete personal templates.

### 9.5 Turn execution and streaming

**FR-040** The UI shall stream agent text as it is received.  
**FR-041** The UI shall display active and completed commands as expandable cards.  
**FR-042** Command cards shall show command text, working directory, status, duration, and available output.  
**FR-043** Tool calls shall appear as understandable activity items rather than raw protocol messages.  
**FR-044** The UI shall show when Codex is thinking, executing a command, using a tool, modifying a file, waiting for approval, interrupted, failed, or completed.  
**FR-045** The user shall be able to steer an active turn with a follow-up instruction.  
**FR-046** The user shall be able to interrupt an active turn.  
**FR-047** The application shall prevent accidental duplicate submission while handling the same turn request.

### 9.6 Permissions and approvals

**FR-050** The default sandbox mode shall be `workspace-write`.  
**FR-051** The user shall be able to select `read-only` or `workspace-write` before starting work.  
**FR-052** `danger-full-access` shall not be offered in the initial release.  
**FR-053** Approval requests shall be displayed as blocking, explicit decisions.  
**FR-054** Each approval request shall show the proposed action, target, reason, and scope supplied by Codex.  
**FR-055** The user shall be able to approve or reject each request.  
**FR-056** The UI shall never translate a timeout or closed window into approval.  
**FR-057** Rejected requests and their outcomes shall remain visible in the activity history.

### 9.7 File changes and results

**FR-060** The application shall list files changed during a turn.  
**FR-061** The user shall be able to inspect a unified or side-by-side diff.  
**FR-062** The UI shall distinguish created, modified, renamed, and deleted files.  
**FR-063** The user shall be able to open a file in its default application.  
**FR-064** The user shall be able to reveal a file in Finder.  
**FR-065** The user shall be able to open a supported file or workspace in VS Code.  
**FR-066** The UI shall not claim that a change was reverted unless the underlying revert operation succeeds.  
**FR-067** Generated artifacts shall be presented with clear file names and open/download actions.

### 9.8 Settings

**FR-070** The application shall expose supported model and reasoning settings without hardcoding a single model.  
**FR-071** The application shall allow the user to use Codex configuration defaults.  
**FR-072** The application shall expose supported personality and response-style options when available.  
**FR-073** The application shall provide light, dark, and system themes.  
**FR-074** The application shall allow the user to set a preferred external editor.  
**FR-075** Settings shall be stored locally and shall not contain Codex authentication tokens.

### 9.9 Diagnostics

**FR-080** The application shall provide a diagnostics screen containing application version, Codex version, connection state, workspace, and recent recoverable errors.  
**FR-081** The application shall offer a copyable, redacted diagnostic report.  
**FR-082** Logs shall exclude authentication credentials and redact sensitive environment values.  
**FR-083** Raw protocol messages may be exposed only through an explicitly enabled developer mode.

## 10. User Experience and Screen Structure

### 10.1 Main layout

1. **Left sidebar**
   - Workspace selector
   - New conversation
   - Conversation history
   - Prompt templates
   - Settings and diagnostics

2. **Main conversation area**
   - Conversation header
   - Message and activity timeline
   - Approval cards
   - Prompt composer

3. **Right contextual panel**
   - Files changed
   - Diff viewer
   - Turn summary
   - Current configuration

4. **Bottom activity drawer**
   - Commands
   - Tool activity
   - Logs and errors

### 10.2 Key interaction principles

- Progressive disclosure: show clear summaries first and raw details on demand.
- Human-readable activity: translate protocol events into plain language.
- Visible boundaries: always display the active folder and permission mode.
- Explicit approvals: never hide or preselect a sensitive decision.
- Recoverable drafts: preserve unsent instructions and template inputs.
- Clear completion: distinguish “Codex finished” from “the requested outcome was verified.”

## 11. Initial Prompt Templates

The first release should include editable starter templates:

1. **Analyze this folder** — Summarize its contents, structure, purpose, risks, and recommended next actions without making changes.
2. **Implement a change** — Analyze the requested change, implement it within the selected workspace, and run appropriate verification.
3. **Review local documents** — Analyze specified documents and produce findings, inconsistencies, questions, and recommendations.
4. **Consolidate requirements** — Combine selected requirement sources into a coherent specification while identifying conflicts and missing decisions.
5. **Create a report** — Research or analyze the provided materials and produce a structured report in the requested format.
6. **Review changes** — Review uncommitted changes for correctness, regressions, security concerns, and missing tests without modifying files.
7. **Resume unfinished work** — Inspect the current workspace and conversation, identify incomplete work, and continue from the last safe checkpoint.

## 12. Local Data and State

### 12.1 Data stored by the UI

- Recent workspace paths
- UI preferences and theme
- Saved prompt templates
- Draft prompts
- Conversation display metadata, where needed
- Redacted diagnostic logs

### 12.2 Data controlled by Codex

- Codex authentication
- Codex configuration
- Thread and turn state
- Skills and plugins
- Sandbox and approval behavior
- Codex-generated session data

### 12.3 Storage guidance

- Use a local application-data directory rather than storing application state inside user workspaces.
- Store non-sensitive UI settings in a small SQLite database or structured local files.
- Do not duplicate Codex credentials or tokens.
- Provide a “Clear UI data” operation that does not delete user workspaces or Codex data.

## 13. Security Requirements

1. Bind the local HTTP and WebSocket server to `127.0.0.1` only.
2. Generate a random per-launch session secret and require it during browser-controller connection establishment.
3. Start Codex using an argument array with `shell: false`.
4. Validate every workspace and file path on the backend.
5. Resolve paths before checking that an operation remains within the selected workspace.
6. Do not accept arbitrary shell commands from browser endpoints.
7. Do not expose environment variables, authentication files, or access tokens to the frontend.
8. Default to `workspace-write`; offer `read-only` for analysis-only work.
9. Preserve Codex approval requests instead of automatically approving them.
10. Require explicit confirmation before opening or revealing files outside the active workspace.
11. Redact secrets from diagnostic output.
12. Apply a restrictive Content Security Policy to the PWA.
13. Disable remote network binding in Version 1.

## 14. Error Handling and Recovery

The application shall handle:

- Codex executable not found
- Codex authentication required
- app-server initialization failure
- Unsupported or changed protocol fields
- Malformed JSONL messages
- Controller or browser disconnection
- Codex process crash
- Workspace moved, renamed, or deleted
- Permission denial
- Approval timeout
- Turn interruption
- Network or upstream service failure
- File-open or VS Code integration failure

Recovery behavior should preserve the conversation identifier, draft prompt, workspace selection, and visible activity whenever possible. The UI shall clearly distinguish retryable failures from actions requiring configuration or user intervention.

## 15. Protocol Compatibility Strategy

`codex app-server` is intended for rich clients, but its interfaces can evolve. The project shall therefore:

1. Pin a tested Codex CLI version for each application release.
2. Generate TypeScript schemas from that installed/tested Codex version.
3. Avoid experimental app-server capabilities in Version 1 unless essential.
4. Validate messages at runtime and ignore unknown notification fields safely.
5. Fail clearly when a required method is unavailable.
6. Include a compatibility check during startup.
7. Test supported Codex upgrades before changing the pinned compatibility range.

## 16. Non-Functional Requirements

### Performance

- First usable screen within 3 seconds on a typical supported Intel Mac, excluding Codex authentication.
- Visible streaming updates within 250 milliseconds of receipt by the controller.
- UI remains responsive while commands or long turns run.
- Large command output and diffs use virtualization or truncation with on-demand expansion.

### Reliability

- A controller restart shall not modify workspace files by itself.
- Duplicate JSON-RPC responses and notifications shall not create duplicate UI entries.
- A crashed app-server process shall not trigger automatic resubmission of the last instruction.

### Accessibility

- Keyboard navigation for primary workflows
- Screen-reader labels for controls and activity states
- Sufficient color contrast
- Status communicated through text and icons, not color alone

### Maintainability

- Strict TypeScript configuration
- Generated protocol types kept separate from handwritten adapters
- Clear separation among frontend, controller, Codex protocol adapter, and operating-system integration
- Unit, integration, and end-to-end test coverage for critical workflows

## 17. Testing Strategy

### 17.1 Unit tests

- JSON-RPC request correlation
- JSONL parsing and partial-line buffering
- Event-to-view-model mapping
- Workspace path validation
- Template-variable processing
- Secret redaction
- State reducers and draft preservation

### 17.2 Integration tests

- app-server initialization handshake
- Start, resume, fork, and archive thread flows
- Start, steer, interrupt, and complete turn flows
- Approval request and response handling
- Command and file-change event handling
- Codex process restart and failure behavior
- Authentication-required behavior

### 17.3 End-to-end tests

- Select a test workspace and request a read-only summary
- Create and modify a test file with approval behavior verified
- Review a side-by-side diff
- Interrupt an active turn
- Resume a prior conversation
- Run a prompt template
- Install the PWA and launch it from the Dock

### 17.4 Security tests

- Path traversal attempts
- Symlink escape from the selected workspace
- Malicious file names and command content
- Browser attempts to access backend routes without the session secret
- Remote-host connection attempts
- Sensitive data leakage through logs and error messages

## 18. Delivery Plan

### Phase 0 — Technical spike

**Goal:** Prove the integration before building the full interface.

- Generate app-server schemas
- Start app-server through Node.js
- Complete the initialization handshake
- Start a thread and turn in a selected test folder
- Stream agent text and completion status
- Confirm existing Codex authentication is reused
- Document the approval request flow

**Exit criterion:** A minimal local webpage can submit an instruction and stream a successful Codex response from a chosen workspace.

### Phase 1 — Minimum viable product

- Workspace picker and recent folders
- New and resumable conversations
- Streaming Markdown chat
- Command and tool activity cards
- Read-only and workspace-write modes
- Approval dialogs
- Interrupt active turn
- Changed-file list and basic diff viewer
- Diagnostics and actionable errors
- PWA installation and Dock launch

**Exit criterion:** The user can perform normal local Codex work without relying on the terminal interface for the supported workflow.

### Phase 2 — Productivity features

- Saved templates and variables
- Conversation search, rename, archive, and fork
- Attachments
- Open in VS Code, Finder, or default application
- Enhanced diff and artifact previews
- Model, reasoning, and personality controls
- Better turn summaries and verification indicators

### Phase 3 — Advanced capabilities

- Multi-agent activity visualization
- Skills and plugin management views
- Scheduled local work
- Git status and review enhancements
- Electron or Tauri packaging if native distribution becomes valuable
- Optional remote access only after a dedicated security design

## 19. MVP Acceptance Criteria

The MVP will be accepted when all of the following are true:

1. It runs on the user's Intel-based Mac using the existing working Codex CLI installation.
2. It can be launched as an app-like window and retained in the macOS Dock.
3. The user can select a local folder and see the exact active path.
4. The user can start and resume Codex conversations.
5. Agent responses and active work stream into the UI without waiting for turn completion.
6. Commands and tool activity appear as understandable, expandable items.
7. The user can approve or reject supported approval requests.
8. The user can interrupt an active turn.
9. The user can review the files changed during a turn and inspect their diffs.
10. The application defaults to safe workspace-scoped permissions.
11. No Codex credential is stored in or sent to the browser.
12. The local service cannot be reached from another device under the default configuration.
13. Recoverable failures produce clear guidance and do not silently resubmit work.
14. Core unit, integration, end-to-end, and security tests pass.

## 20. Project Structure

```text
codex-local-workspace/
├── apps/
│   ├── web/                 # React PWA
│   └── controller/          # Local Node.js service
├── packages/
│   ├── protocol-generated/  # Generated app-server types
│   ├── protocol-adapter/    # Stable internal view models
│   ├── shared/              # Shared types and utilities
│   └── ui/                  # Reusable UI components
├── tests/
│   ├── integration/
│   ├── e2e/
│   └── security/
├── scripts/
│   ├── generate-protocol
│   └── verify-environment
├── docs/
│   ├── architecture.md
│   ├── protocol-compatibility.md
│   └── security-model.md
├── AGENTS.md
├── package.json
└── README.md
```

## 21. Initial Technical Decisions

| Decision | Selection | Reason |
|---|---|---|
| Primary experience | Local installable PWA | Works on Intel Mac and can be placed in the Dock |
| Frontend | React + TypeScript + Vite | Mature component ecosystem and fast local development |
| Controller | Node.js + TypeScript | Natural process, stream, JSONL, and frontend integration |
| Codex integration | `codex app-server` | Supports rich clients, threads, approvals, and streamed events |
| App-server transport | Standard input/output | Local, contained, and avoids experimental direct WebSockets |
| UI-controller transport | Local WebSocket | Supports bidirectional streaming and approval decisions |
| Default sandbox | `workspace-write` | Useful local editing with a bounded workspace |
| Alternate sandbox | `read-only` | Safe analysis and review mode |
| Protocol typing | Generated from installed Codex | Reduces version mismatch risk |
| Native packaging | Deferred | PWA provides the required first-release UX with lower complexity |

## 22. Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| app-server protocol changes | Integration may break after a Codex upgrade | Pin versions, generate schemas, validate compatibility at startup |
| Browser UI implies broader access than intended | User may misunderstand file boundaries | Display workspace and permission mode continuously |
| Approval behavior is implemented incorrectly | Unsafe or blocked actions | Preserve Codex requests exactly and never default to approval |
| Very large command outputs or diffs freeze the UI | Poor usability | Stream, virtualize, truncate, and expand on demand |
| Local service is exposed beyond the Mac | Security and privacy exposure | Bind to loopback, require a session secret, prohibit remote mode |
| Duplicate or lost events | Misleading progress display | Correlate IDs, deduplicate notifications, retain event sequence |
| Browser refresh interrupts the visible session | Confusion or lost drafts | Persist drafts and reconnect to controller state where supported |
| PWA has limited native folder-dialog behavior | Friction choosing folders | Use a narrowly scoped controller-assisted native picker |

## 23. Open Product Decisions

The following decisions can be made after the technical spike:

1. Whether the MVP should support one active Codex turn or several concurrent turns.
2. Whether UI templates should be stored globally, per workspace, or both.
3. Whether the right panel should default to file changes or live activity.
4. Whether users should be able to edit files directly in the UI or only view diffs and open them externally.
5. Whether Git-aware accept/revert actions belong in the MVP or Phase 2.
6. Whether non-code document previews should be included in the MVP.
7. Whether the application should manage Codex upgrades or only detect and report them.

## 24. Recommended First Implementation Slice

Build the smallest vertical slice that proves the design:

1. Start the Node controller.
2. Confirm `codex --version` succeeds.
3. Start `codex app-server` over standard input/output.
4. Complete initialization.
5. Let the user choose one folder.
6. Start one thread using that folder.
7. Submit one text instruction.
8. Stream agent text and status to a simple React page.
9. Interrupt the turn from the page.
10. Display completion or failure clearly.

Do not begin with templates, Git integration, advanced previews, or native packaging. The first technical objective is reliable bidirectional communication and safe workspace scoping.

## 25. Reference Documentation

- [Codex app-server](https://developers.openai.com/codex/app-server)
- [Codex developer commands](https://developers.openai.com/codex/developer-commands)
- [Codex security and sandboxing](https://developers.openai.com/codex/security)

