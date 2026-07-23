# Protocol Compatibility

Generated against local Codex CLI:

`codex-cli 0.144.5`

Generated files:

- `packages/protocol-generated/src`
- `packages/protocol-generated/schema`

Generation commands:

```bash
codex app-server generate-ts --out packages/protocol-generated/src
codex app-server generate-json-schema --out packages/protocol-generated/schema
```

## Confirmed Protocol Shape

The installed app-server JSONL transport uses objects with `id`, `method`, `params`, `result`, and `error`. It does not require a `jsonrpc` field.

Confirmed lifecycle:

- `initialize`
- `initialized`
- `thread/start`
- `turn/start`
- streamed `item/agentMessage/delta`
- `turn/completed`

The real spike completed successfully on July 17, 2026 with a disposable read-only workspace.

## Adapter Policy

The React app depends on stable UI events from `packages/shared`, not generated Codex protocol types. Protocol changes should be handled in `packages/protocol-adapter` and covered with mapper tests.

## Approval Routing

Both UI run modes send `approvalPolicy: "on-request"` and `approvalsReviewer: "user"` on thread start, thread resume, and turn start. Straight-through behavior is implemented in the controller so network and outside-workspace requests can remain mandatory human decisions. Generated approval request payloads are treated as untrusted input and fail closed when their scope is missing or cannot be canonicalized.

## Upgrade Steps

1. Run `codex --version`.
2. Regenerate protocol files with `npm run generate:protocol`.
3. Inspect changes under `packages/protocol-generated`.
4. Run `npm run typecheck`.
5. Run `npm test`.
6. Run a real app-server spike before shipping.
