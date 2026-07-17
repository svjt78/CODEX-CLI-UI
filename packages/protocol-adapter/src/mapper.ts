import type {
  ActivityItem,
  ApprovalRequestView,
  ChangedFile,
  ChangedFileStatus,
  ConversationMessage,
  ConversationSummary,
  ControllerEvent,
  TurnDiff
} from "@codex-local/shared";
import { arrayField, isRecord, numberField, recordField, stringField } from "./guards.js";

export function mapServerNotification(message: unknown): ControllerEvent[] {
  if (!isRecord(message)) {
    return [];
  }
  const method = stringField(message, "method");
  const params = recordField(message, "params") ?? {};

  switch (method) {
    case "thread/started":
      return mapThreadStarted(params);
    case "turn/started":
      return [mapTurnState(params, "running")];
    case "turn/completed":
      return [mapTurnCompleted(params)];
    case "item/agentMessage/delta":
      return [mapMessageDelta(params)];
    case "item/started":
      return mapItemLifecycle(params, false);
    case "item/completed":
      return mapItemLifecycle(params, true);
    case "item/commandExecution/outputDelta":
    case "command/exec/outputDelta":
    case "process/outputDelta":
      return [mapActivityOutput(params)];
    case "item/fileChange/patchUpdated":
      return [mapPatchUpdated(params)];
    case "turn/diff/updated":
      return [mapTurnDiff(params)];
    case "serverRequest/resolved":
      return [mapServerRequestResolved(params)];
    case "warning":
    case "configWarning":
    case "guardianWarning":
      return [mapDiagnostic(params, "warning", method)];
    case "error":
      return [mapDiagnostic(params, "error", method)];
    default:
      return [];
  }
}

export function mapServerRequest(message: unknown): ApprovalRequestView | null {
  if (!isRecord(message)) {
    return null;
  }
  const method = stringField(message, "method");
  const params = recordField(message, "params") ?? {};
  const id = message.id;
  if (method === undefined || (typeof id !== "string" && typeof id !== "number")) {
    return null;
  }

  const threadId = stringField(params, "threadId");
  const turnId = stringField(params, "turnId");
  const itemId = stringField(params, "itemId");
  const reason = stringField(params, "reason");
  const createdAt = numberField(params, "startedAtMs") ?? Date.now();

  if (method === "item/commandExecution/requestApproval") {
    const command = stringField(params, "command") ?? "Command execution";
    const cwd = stringField(params, "cwd");
    return {
      id: String(id),
      protocolRequestId: id,
      kind: "command",
      threadId,
      turnId,
      itemId,
      title: "Command approval required",
      action: command,
      target: cwd,
      reason,
      scope: "Command execution",
      status: "pending",
      raw: params,
      createdAt
    };
  }

  if (method === "item/fileChange/requestApproval") {
    const grantRoot = stringField(params, "grantRoot");
    return {
      id: String(id),
      protocolRequestId: id,
      kind: "file-change",
      threadId,
      turnId,
      itemId,
      title: "File change approval required",
      action: "Allow file write",
      target: grantRoot,
      reason,
      scope: "Workspace file changes",
      status: "pending",
      raw: params,
      createdAt
    };
  }

  if (method === "item/permissions/requestApproval") {
    const cwd = stringField(params, "cwd");
    return {
      id: String(id),
      protocolRequestId: id,
      kind: "permissions",
      threadId,
      turnId,
      itemId,
      title: "Permission approval required",
      action: "Grant additional permissions",
      target: cwd,
      reason,
      scope: "Turn permissions",
      status: "pending",
      raw: params,
      createdAt
    };
  }

  return {
    id: String(id),
    protocolRequestId: id,
    kind: method.includes("tool") ? "tool" : "other",
    threadId,
    turnId,
    itemId,
    title: "Codex request requires input",
    action: method,
    reason,
    status: "pending",
    raw: params,
    createdAt
  };
}

function mapThreadStarted(params: Record<string, unknown>): ControllerEvent[] {
  const thread = recordField(params, "thread");
  if (!thread) {
    return [];
  }
  const id = stringField(thread, "id");
  if (!id) {
    return [];
  }
  const cwd = stringField(thread, "cwd") ?? "";
  const preview = stringField(thread, "preview") ?? "New conversation";
  const name = stringField(thread, "name");
  const updatedAt = numberField(thread, "updatedAt") ?? Date.now() / 1000;
  const conversation: ConversationSummary = {
    id,
    workspacePath: cwd,
    title: name ?? firstLine(preview) ?? "New conversation",
    preview,
    updatedAt: updatedAt * 1000,
    archived: false
  };
  return [{ type: "thread_started", conversation }];
}

function mapTurnState(params: Record<string, unknown>, status: "running" | "completed"): ControllerEvent {
  const threadId = stringField(params, "threadId");
  const turn = recordField(params, "turn");
  return {
    type: "turn_state",
    threadId,
    turnId: turn ? stringField(turn, "id") : undefined,
    status
  };
}

function mapTurnCompleted(params: Record<string, unknown>): ControllerEvent {
  const threadId = stringField(params, "threadId");
  const turn = recordField(params, "turn");
  const turnStatus = turn ? stringField(turn, "status") : undefined;
  return {
    type: "turn_state",
    threadId,
    turnId: turn ? stringField(turn, "id") : undefined,
    status: turnStatus === "failed" ? "failed" : turnStatus === "interrupted" ? "interrupted" : "completed"
  };
}

function mapMessageDelta(params: Record<string, unknown>): ControllerEvent {
  return {
    type: "message_delta",
    id: stringField(params, "itemId") ?? "assistant-stream",
    threadId: stringField(params, "threadId"),
    turnId: stringField(params, "turnId"),
    delta: stringField(params, "delta") ?? ""
  };
}

function mapItemLifecycle(params: Record<string, unknown>, completed: boolean): ControllerEvent[] {
  const item = recordField(params, "item");
  if (!item) {
    return [];
  }
  const itemType = stringField(item, "type");
  if (itemType === "userMessage") {
    return [mapUserMessage(item)];
  }
  if (itemType === "agentMessage" && completed) {
    return [mapAgentMessage(item)];
  }
  if (itemType === "commandExecution") {
    return [mapCommandActivity(item, params, completed)];
  }
  if (itemType === "fileChange") {
    return [mapFileActivity(item, params, completed)];
  }
  if (itemType === "mcpToolCall" || itemType === "dynamicToolCall") {
    return [mapToolActivity(item, params, completed)];
  }
  if (itemType === "plan") {
    return [mapSimpleActivity("status", "Plan updated", item, params, completed)];
  }
  if (itemType === "reasoning") {
    return [mapSimpleActivity("status", "Reasoning", item, params, completed)];
  }
  return [];
}

function mapUserMessage(item: Record<string, unknown>): ControllerEvent {
  const message: ConversationMessage = {
    id: stringField(item, "id") ?? cryptoSafeId("user"),
    role: "user",
    text: extractUserText(arrayField(item, "content")),
    createdAt: Date.now()
  };
  return { type: "message", message };
}

function mapAgentMessage(item: Record<string, unknown>): ControllerEvent {
  const message: ConversationMessage = {
    id: stringField(item, "id") ?? cryptoSafeId("assistant"),
    role: "assistant",
    text: stringField(item, "text") ?? "",
    createdAt: Date.now()
  };
  return { type: "message", message };
}

function mapCommandActivity(
  item: Record<string, unknown>,
  params: Record<string, unknown>,
  completed: boolean
): ControllerEvent {
  const status = stringField(item, "status");
  const activity: ActivityItem = {
    id: stringField(item, "id") ?? cryptoSafeId("command"),
    kind: "command",
    title: stringField(item, "command") ?? "Command",
    status: toActivityStatus(status, completed),
    cwd: stringField(item, "cwd"),
    output: stringField(item, "aggregatedOutput"),
    startedAt: numberField(params, "startedAtMs"),
    completedAt: numberField(params, "completedAtMs"),
    durationMs: numberField(item, "durationMs")
  };
  return { type: "activity", item: activity };
}

function mapFileActivity(
  item: Record<string, unknown>,
  params: Record<string, unknown>,
  completed: boolean
): ControllerEvent {
  const changes = arrayField(item, "changes");
  const activity: ActivityItem = {
    id: stringField(item, "id") ?? cryptoSafeId("file"),
    kind: "file",
    title: `${changes.length} file change${changes.length === 1 ? "" : "s"}`,
    status: toActivityStatus(stringField(item, "status"), completed),
    detail: changes.map((change) => (isRecord(change) ? stringField(change, "path") : undefined)).filter(Boolean).join("\n"),
    startedAt: numberField(params, "startedAtMs"),
    completedAt: numberField(params, "completedAtMs")
  };
  return { type: "activity", item: activity };
}

function mapToolActivity(
  item: Record<string, unknown>,
  params: Record<string, unknown>,
  completed: boolean
): ControllerEvent {
  const title = stringField(item, "tool") ?? stringField(item, "server") ?? "Tool call";
  return {
    type: "activity",
    item: {
      id: stringField(item, "id") ?? cryptoSafeId("tool"),
      kind: "tool",
      title,
      status: toActivityStatus(stringField(item, "status"), completed),
      detail: stringifyCompact(item.arguments),
      startedAt: numberField(params, "startedAtMs"),
      completedAt: numberField(params, "completedAtMs"),
      durationMs: numberField(item, "durationMs")
    }
  };
}

function mapSimpleActivity(
  kind: ActivityItem["kind"],
  title: string,
  item: Record<string, unknown>,
  params: Record<string, unknown>,
  completed: boolean
): ControllerEvent {
  return {
    type: "activity",
    item: {
      id: stringField(item, "id") ?? cryptoSafeId(kind),
      kind,
      title,
      status: completed ? "completed" : "running",
      detail: stringField(item, "text"),
      startedAt: numberField(params, "startedAtMs"),
      completedAt: numberField(params, "completedAtMs")
    }
  };
}

function mapActivityOutput(params: Record<string, unknown>): ControllerEvent {
  return {
    type: "activity_output",
    id: stringField(params, "itemId") ?? stringField(params, "processId") ?? "command-output",
    delta: stringField(params, "delta") ?? ""
  };
}

function mapPatchUpdated(params: Record<string, unknown>): ControllerEvent {
  const turnId = stringField(params, "turnId") ?? "unknown-turn";
  const files = arrayField(params, "changes")
    .map((change) => (isRecord(change) ? mapFileChange(change) : null))
    .filter((change): change is ChangedFile => change !== null);
  const unifiedDiff = arrayField(params, "changes")
    .map((change) => (isRecord(change) ? stringField(change, "diff") : undefined))
    .filter((diff): diff is string => Boolean(diff))
    .join("\n");
  return { type: "changed_files", turnId, files, unifiedDiff };
}

function mapTurnDiff(params: Record<string, unknown>): ControllerEvent {
  const diff: TurnDiff = {
    turnId: stringField(params, "turnId") ?? "unknown-turn",
    unifiedDiff: stringField(params, "diff") ?? "",
    files: parseFilesFromUnifiedDiff(stringField(params, "diff") ?? "")
  };
  return { type: "diff_updated", diff };
}

function mapServerRequestResolved(params: Record<string, unknown>): ControllerEvent {
  return {
    type: "approval_resolved",
    approvalId: String(params.requestId ?? ""),
    status: "approved"
  };
}

function mapDiagnostic(
  params: Record<string, unknown>,
  level: "warning" | "error",
  method: string
): ControllerEvent {
  return {
    type: "diagnostic",
    entry: {
      id: cryptoSafeId(level),
      level,
      message: stringField(params, "message") ?? method,
      detail: stringifyCompact(params),
      createdAt: Date.now()
    }
  };
}

function mapFileChange(change: Record<string, unknown>): ChangedFile | null {
  const path = stringField(change, "path");
  if (!path) {
    return null;
  }
  const kind = recordField(change, "kind");
  const kindType = kind ? stringField(kind, "type") : undefined;
  const status: ChangedFileStatus =
    kindType === "add" ? "created" : kindType === "delete" ? "deleted" : stringField(kind ?? {}, "move_path") ? "renamed" : "modified";
  return {
    path,
    previousPath: kind ? stringField(kind, "move_path") : undefined,
    status
  };
}

function parseFilesFromUnifiedDiff(diff: string): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  for (const line of diff.split("\n")) {
    if (!line.startsWith("+++ ")) {
      continue;
    }
    const rawPath = line.slice(4).trim();
    if (rawPath === "/dev/null") {
      continue;
    }
    const path = rawPath.replace(/^b\//, "");
    files.set(path, { path, status: "modified" });
  }
  return [...files.values()];
}

function extractUserText(content: unknown[]): string {
  return content
    .map((item) => {
      if (!isRecord(item)) {
        return "";
      }
      if (stringField(item, "type") === "text") {
        return stringField(item, "text") ?? "";
      }
      if (stringField(item, "type") === "localImage") {
        return `[Image: ${stringField(item, "path") ?? "local image"}]`;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function toActivityStatus(status: string | undefined, completed: boolean): ActivityItem["status"] {
  if (status === "failed") {
    return "failed";
  }
  if (status === "declined") {
    return "rejected";
  }
  if (status === "completed" || completed) {
    return "completed";
  }
  return "running";
}

function firstLine(value: string): string | null {
  const line = value.split(/\r?\n/, 1)[0]?.trim();
  return line && line.length > 0 ? line : null;
}

function stringifyCompact(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  try {
    const text = JSON.stringify(value);
    return text.length > 1200 ? `${text.slice(0, 1200)}...` : text;
  } catch {
    return String(value);
  }
}

function cryptoSafeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
