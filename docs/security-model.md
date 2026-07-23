# Security Model

## Local Binding

The controller listens only on `127.0.0.1`. There is no remote-access mode.

## Session Establishment

Each launch generates a high-entropy session secret. The controller sets it as an HttpOnly, SameSite=Strict cookie during `/api/bootstrap`. HTTP API routes and WebSocket upgrades require that cookie. WebSocket upgrades also require an allowed same-origin `Origin` header.

The secret is not placed in the URL and is not returned to JavaScript.

The controller also requires a launch-scoped run mode before accepting a WebSocket upgrade. The first selection is locked in memory until the controller process restarts; it is not written to persistent preferences.

## Filesystem Access

Workspace and file paths are resolved with `realpath()` before containment checks. File operations reject:

- `..` traversal
- decoded traversal
- absolute paths outside the workspace
- symlinks that resolve outside the workspace
- workspace-switch confusion for file open/reveal actions

Opening files, revealing in Finder, opening VS Code, and native folder selection use fixed executable calls with argument arrays and `shell: false`.

## Codex Credentials

The app reuses the installed Codex CLI login and configuration. It does not ask for API keys, read token files, copy credentials, expose environment variables, or forward auth-token refresh requests to the browser.

## Permissions

The UI offers:

- `workspace-write` default
- `read-only`

It does not offer `danger-full-access`.

Approval timeouts, disconnections, unsupported request types, and exceptions are never treated as approval.

Straight-through mode does not weaken this sandbox. Its controller-side classifier automatically approves only explicit filesystem targets whose existing paths—or nearest existing ancestors for new file targets—canonicalize inside the active workspace. The following always remain manual approvals:

- command escalations
- network permission requests
- filesystem paths outside the workspace
- writes that exceed `read-only` mode
- protected `.git` or `.codex` workspace metadata
- symlink escapes
- glob or special filesystem permissions
- malformed, unsupported, or ambiguous requests

Codex continues to use `approvalPolicy: "on-request"` and `approvalsReviewer: "user"` in both run modes. This is intentional: the app-server automatic reviewer is global and cannot guarantee that network and outside-workspace requests always reach the user.

## Diagnostics

Diagnostics use redaction helpers for bearer tokens, OpenAI-like keys, JWTs, and credential-looking object keys. Raw protocol messages are not shown by default.
