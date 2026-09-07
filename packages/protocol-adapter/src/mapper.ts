import type {
  ActivityItem,
  ApprovalRequestView,
  ChangedFile,
  ChangedFileStatus,
  ConversationHistory,
  ConversationMessage,
  ConversationSummary,
  ControllerEvent,
  TurnStatus,
  TurnDiff,
  UserInputQuestionView,
  UserInputRequestView
} from "@codex-local/shared";
import { arrayField, booleanField, isRecord, numberField, recordField, stringField } from "./guards.js";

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

export function mapUserInputRequest(message: unknown): UserInputRequestView | null {
  if (!isRecord(message) || message.method !== "item/tool/requestUserInput") {
    return null;
  }
  const id = message.id;
  const params = recordField(message, "params");
  if ((typeof id !== "string" && typeof id !== "number") || !params) {
    return null;
  }

  const threadId = nonemptyStringField(params, "threadId");
  const turnId = nonemptyStringField(params, "turnId");
  const itemId = nonemptyStringField(params, "itemId");
  const rawQuestions = params.questions;
  if (!threadId || !turnId || !itemId || !Array.isArray(rawQuestions) || rawQuestions.length < 1 || rawQuestions.length > 3) {
    return null;
  }

  const questionIds = new Set<string>();
  const questions: UserInputQuestionView[] = [];
  for (const rawQuestion of rawQuestions) {
    if (!isRecord(rawQuestion)) {
      return null;
    }
    const questionId = nonemptyStringField(rawQuestion, "id");
    const header = nonemptyStringField(rawQuestion, "header");
    const question = nonemptyStringField(rawQuestion, "question");
    const rawOptions = rawQuestion.options;
    if (!questionId || !header || !question || questionIds.has(questionId) || !Array.isArray(rawOptions) || rawOptions.length < 2) {
      return null;
    }

    const labels = new Set<string>();
    const options: UserInputQuestionView["options"] = [];
    for (const rawOption of rawOptions) {
      if (!isRecord(rawOption)) {
        return null;
      }
      const label = nonemptyStringField(rawOption, "label");
      const description = stringField(rawOption, "description");
      if (!label || description === undefined || labels.has(label)) {
        return null;
      }
      labels.add(label);
      options.push({ label, description: description.trim() });
    }

    if (
      (rawQuestion.isOther !== undefined && booleanField(rawQuestion, "isOther") === undefined) ||
      (rawQuestion.isSecret !== undefined && booleanField(rawQuestion, "isSecret") === undefined)
    ) {
      return null;
    }
    questionIds.add(questionId);
    questions.push({
      id: questionId,
      header,
      question,
      isOther: booleanField(rawQuestion, "isOther") ?? false,
      isSecret: booleanField(rawQuestion, "isSecret") ?? false,
      options
    });
  }

  const rawAutoResolutionMs = params.autoResolutionMs;
  if (
    rawAutoResolutionMs !== undefined &&
    rawAutoResolutionMs !== null &&
    (!Number.isSafeInteger(rawAutoResolutionMs as number) || (rawAutoResolutionMs as number) < 0)
  ) {
    return null;
  }

  return {
    id: String(id),
    protocolRequestId: id,
    threadId,
    turnId,
    itemId,
    questions,
    autoResolutionMs: typeof rawAutoResolutionMs === "number" ? rawAutoResolutionMs : undefined,
    status: "pending",
    createdAt: Date.now()
  };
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

export function mapThreadHistory(threadValue: unknown): ConversationHistory | null {
  if (!isRecord(threadValue)) {
    return null;
  }
  const threadId = stringField(threadValue, "id");
  if (!threadId) {
    return null;
  }

  const turns = arrayField(threadValue, "turns")
    .map((turn, index) => (isRecord(turn) ? { turn, index } : null))
    .filter((entry): entry is { turn: Record<string, unknown>; index: number } => entry !== null)
    .sort((left, right) => turnSortKey(left.turn, left.index) - turnSortKey(right.turn, right.index));

  const messages: ConversationMessage[] = [];
  const activities: ActivityItem[] = [];
  let lastTurnId: string | undefined;
  let lastTurnStatus: TurnStatus = "idle";

  for (const { turn } of turns) {
    lastTurnId = stringField(turn, "id") ?? lastTurnId;
    lastTurnStatus = toTurnStatus(stringField(turn, "status"));
    const startedAtMs = secondsToMs(numberField(turn, "startedAt"));
    const completedAtMs = secondsToMs(numberField(turn, "completedAt"));
    const createdAt = startedAtMs ?? completedAtMs ?? Date.now();

    for (const item of arrayField(turn, "items")) {
      if (!isRecord(item)) {
        continue;
      }
      const message = mapHistoryMessage(item, createdAt);
      if (message) {
        messages.push(message);
        continue;
      }
      const activity = mapHistoryActivity(item, startedAtMs, completedAtMs);
      if (activity) {
        activities.push(activity);
      }
    }
  }

  return {
    threadId,
    turnId: lastTurnId,
    turnStatus: turns.length > 0 ? lastTurnStatus : "idle",
    messages,
    activities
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

function mapHistoryMessage(item: Record<string, unknown>, createdAt: number): ConversationMessage | null {
  const itemType = stringField(item, "type");
  if (itemType === "userMessage") {
    return {
      id: stringField(item, "id") ?? cryptoSafeId("user"),
      role: "user",
      text: extractUserText(arrayField(item, "content")),
      createdAt
    };
  }
  if (itemType === "agentMessage") {
    return {
      id: stringField(item, "id") ?? cryptoSafeId("assistant"),
      role: "assistant",
      text: stringField(item, "text") ?? "",
      createdAt
    };
  }
  return null;
}

function mapHistoryActivity(
  item: Record<string, unknown>,
  startedAtMs: number | undefined,
  completedAtMs: number | undefined
): ActivityItem | null {
  const itemType = stringField(item, "type");
  const completed = completedAtMs !== undefined || stringField(item, "status") !== "inProgress";
  if (itemType === "commandExecution") {
    return {
      id: stringField(item, "id") ?? cryptoSafeId("command"),
      kind: "command",
      title: stringField(item, "command") ?? "Command",
      status: toActivityStatus(stringField(item, "status"), completed),
      cwd: stringField(item, "cwd"),
      output: stringField(item, "aggregatedOutput"),
      startedAt: startedAtMs,
      completedAt: completedAtMs,
      durationMs: numberField(item, "durationMs")
    };
  }
  if (itemType === "fileChange") {
    const changes = arrayField(item, "changes");
    return {
      id: stringField(item, "id") ?? cryptoSafeId("file"),
      kind: "file",
      title: `${changes.length} file change${changes.length === 1 ? "" : "s"}`,
      status: toActivityStatus(stringField(item, "status"), completed),
      detail: changes.map((change) => (isRecord(change) ? stringField(change, "path") : undefined)).filter(Boolean).join("\n"),
      startedAt: startedAtMs,
      completedAt: completedAtMs
    };
  }
  if (itemType === "mcpToolCall" || itemType === "dynamicToolCall") {
    return {
      id: stringField(item, "id") ?? cryptoSafeId("tool"),
      kind: "tool",
      title: stringField(item, "tool") ?? stringField(item, "server") ?? "Tool call",
      status: toActivityStatus(stringField(item, "status"), completed),
      detail: stringifyCompact(item.arguments),
      startedAt: startedAtMs,
      completedAt: completedAtMs,
      durationMs: numberField(item, "durationMs")
    };
  }
  if (itemType === "plan") {
    return {
      id: stringField(item, "id") ?? cryptoSafeId("status"),
      kind: "status",
      title: "Plan updated",
      status: completed ? "completed" : "running",
      detail: stringField(item, "text"),
      startedAt: startedAtMs,
      completedAt: completedAtMs
    };
  }
  if (itemType === "reasoning") {
    return {
      id: stringField(item, "id") ?? cryptoSafeId("status"),
      kind: "status",
      title: "Reasoning",
      status: completed ? "completed" : "running",
      detail: arrayField(item, "summary").filter((part): part is string => typeof part === "string").join("\n"),
      startedAt: startedAtMs,
      completedAt: completedAtMs
    };
  }
  return null;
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

function nonemptyStringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = stringField(record, key)?.trim();
  return value ? value : undefined;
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
    workspacePath: "",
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
    files.set(path, { workspacePath: "", path, status: "modified" });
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
      if (stringField(item, "type") === "image") {
        return "[Image]";
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function toTurnStatus(status: string | undefined): TurnStatus {
  if (status === "inProgress") {
    return "running";
  }
  if (status === "failed" || status === "interrupted" || status === "completed") {
    return status;
  }
  return "idle";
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

function turnSortKey(turn: Record<string, unknown>, index: number): number {
  return secondsToMs(numberField(turn, "startedAt") ?? numberField(turn, "completedAt")) ?? index;
}

function secondsToMs(value: number | undefined): number | undefined {
  return value === undefined ? undefined : value * 1000;
}

function cryptoSafeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
