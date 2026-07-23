import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { promisify } from "node:util";
import { mapServerNotification, mapServerRequest, mapThreadHistory } from "@codex-local/protocol-adapter";
import {
  type ConversationHistory,
  encodeJsonl,
  JsonlBuffer,
  redactText,
  type ControllerEvent,
  type ModelOption,
  type PermissionMode,
  type RunMode
} from "@codex-local/shared";
import {
  approvalProtocolSettings,
  classifyStraightThroughApproval
} from "./approvalPolicy.js";
import { captureWorkspaceSnapshot, diffSnapshots, type WorkspaceSnapshot } from "./snapshot.js";
import { secureId } from "../util/ids.js";

const execFileAsync = promisify(execFile);

type RequestId = number;
type CodexState = "starting" | "initializing" | "ready" | "unavailable" | "crashed" | "auth-required";

interface PendingRequest {
  method: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}

interface PendingApproval {
  id: string;
  protocolRequestId: string | number;
  method: string;
  rawParams: Record<string, unknown>;
  threadId?: string | undefined;
  turnId?: string | undefined;
}

interface ActiveTurnSnapshot {
  workspacePath: string;
  snapshot: WorkspaceSnapshot;
}

interface ThreadApprovalContext {
  workspacePath: string;
  permissionMode: PermissionMode;
}

interface ThreadStartResult {
  thread: {
    id: string;
    cwd: string;
    preview?: string;
    name?: string | null;
    updatedAt?: number;
  };
}

interface TurnStartResult {
  turn: {
    id: string;
  };
}

interface ThreadListResult {
  data: Array<{
    id: string;
    cwd: string;
    preview?: string;
    name?: string | null;
    updatedAt?: number;
  }>;
}

interface ModelListResult {
  data: Array<Record<string, unknown>>;
  nextCursor: string | null;
}

export type CodexEventListener = (event: ControllerEvent) => void;

export class CodexProcess {
  #child: ChildProcessWithoutNullStreams | null = null;
  #jsonl = new JsonlBuffer();
  #nextRequestId = 1;
  #pending = new Map<RequestId, PendingRequest>();
  #pendingApprovals = new Map<string, PendingApproval>();
  #listeners = new Set<CodexEventListener>();
  #activeSnapshots = new Map<string, ActiveTurnSnapshot>();
  #threadApprovalContexts = new Map<string, ThreadApprovalContext>();
  #fileChangePaths = new Map<string, string[]>();
  #runMode: RunMode | null = null;
  #state: CodexState = "unavailable";
  #codexVersion: string | null = null;
  #initializePromise: Promise<void> | null = null;

  get state() {
    return this.#state;
  }

  get codexVersion() {
    return this.#codexVersion;
  }

  get runMode() {
    return this.#runMode;
  }

  setRunMode(runMode: RunMode): void {
    if (this.#runMode && this.#runMode !== runMode) {
      throw new Error("Run mode is locked until the controller restarts.");
    }
    this.#runMode = runMode;
  }

  subscribe(listener: CodexEventListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async detectVersion(): Promise<string | null> {
    try {
      const { stdout } = await execFileAsync("codex", ["--version"], {
        shell: false,
        timeout: 10_000,
        maxBuffer: 1024 * 1024
      });
      this.#codexVersion = stdout.trim();
      return this.#codexVersion;
    } catch {
      this.#codexVersion = null;
      this.#setState("unavailable", "Codex CLI was not found or could not start.");
      return null;
    }
  }

  async ensureStarted(): Promise<void> {
    if (this.#state === "ready") {
      return;
    }
    if (this.#initializePromise) {
      return this.#initializePromise;
    }
    this.#initializePromise = this.#start();
    try {
      await this.#initializePromise;
    } finally {
      this.#initializePromise = null;
    }
  }

  async listThreads(workspacePath: string): Promise<ThreadListResult> {
    await this.ensureStarted();
    const result = await this.#request("thread/list", {
      cwd: workspacePath,
      limit: 50,
      sortKey: "updated_at",
      sortDirection: "desc",
      archived: false
    });
    return asThreadListResult(result);
  }

  async listModels(): Promise<ModelOption[]> {
    await this.ensureStarted();
    const models: ModelOption[] = [];
    let cursor: string | null = null;
    do {
      const result = await this.#request("model/list", {
        cursor,
        limit: 100,
        includeHidden: false
      });
      const page = asModelListResult(result);
      models.push(...page.data.map(mapModelOption).filter((model) => model.value.length > 0));
      cursor = page.nextCursor;
    } while (cursor);
    return models;
  }

  async resumeThread(
    threadId: string,
    workspacePath: string,
    permissionMode: PermissionMode,
    selectedModel?: string | null | undefined
  ): Promise<ConversationHistory> {
    await this.ensureStarted();
    const approvalSettings = this.#approvalSettings();
    const result = await this.#request("thread/resume", {
      threadId,
      model: normalizeSelectedModel(selectedModel),
      cwd: workspacePath,
      ...approvalSettings,
      sandbox: permissionMode
    });
    const thread = asThreadStartResult(result).thread;
    this.#threadApprovalContexts.set(thread.id, { workspacePath, permissionMode });
    const history = mapThreadHistory(thread);
    if (!history) {
      throw new Error("Codex returned an unexpected conversation history response.");
    }
    return history;
  }

  async startTurn(input: {
    workspacePath: string;
    threadId?: string | undefined;
    prompt: string;
    permissionMode: PermissionMode;
    selectedModel?: string | null | undefined;
  }): Promise<{ threadId: string; turnId: string }> {
    await this.ensureStarted();
    const approvalSettings = this.#approvalSettings();
    const threadId =
      input.threadId ??
      (await this.#startThread(input.workspacePath, input.permissionMode, input.selectedModel));
    this.#threadApprovalContexts.set(threadId, {
      workspacePath: input.workspacePath,
      permissionMode: input.permissionMode
    });
    const before = await captureWorkspaceSnapshot(input.workspacePath);
    const result = await this.#request("turn/start", {
      threadId,
      clientUserMessageId: secureId("user_msg"),
      input: [{ type: "text", text: input.prompt, text_elements: [] }],
      model: normalizeSelectedModel(input.selectedModel),
      cwd: input.workspacePath,
      ...approvalSettings,
      sandboxPolicy: sandboxPolicy(input.permissionMode, input.workspacePath)
    });
    const turnId = asTurnStartResult(result).turn.id;
    this.#activeSnapshots.set(turnId, { workspacePath: input.workspacePath, snapshot: before });
    return { threadId, turnId };
  }

  async steerTurn(threadId: string, turnId: string, prompt: string): Promise<void> {
    await this.ensureStarted();
    await this.#request("turn/steer", {
      threadId,
      expectedTurnId: turnId,
      clientUserMessageId: secureId("steer_msg"),
      input: [{ type: "text", text: prompt, text_elements: [] }]
    });
  }

  async interruptTurn(threadId: string, turnId: string): Promise<void> {
    await this.ensureStarted();
    await this.#request("turn/interrupt", { threadId, turnId });
  }

  async respondToApproval(approvalId: string, decision: "approve" | "reject" | "cancel"): Promise<void> {
    const pending = this.#pendingApprovals.get(approvalId);
    if (!pending) {
      throw new Error("Approval request is no longer pending.");
    }
    this.#pendingApprovals.delete(approvalId);

    this.#sendApprovalDecision(pending, decision);

    this.#emit({
      type: "approval_resolved",
      approvalId,
      status: decision === "approve" ? "approved" : decision === "cancel" ? "cancelled" : "rejected"
    });
    this.#emit({
      type: "turn_state",
      threadId: pending.threadId,
      turnId: pending.turnId,
      status: decision === "cancel" ? "interrupted" : "running"
    });
  }

  stop(): void {
    if (this.#child && !this.#child.killed) {
      this.#child.kill("SIGTERM");
    }
  }

  async #start(): Promise<void> {
    await this.detectVersion();
    this.#setState("starting");
    this.#jsonl = new JsonlBuffer();
    this.#child = spawn("codex", ["app-server", "--stdio"], {
      stdio: ["pipe", "pipe", "pipe"],
      shell: false
    });

    this.#child.stdout.on("data", (chunk: Buffer) => this.#handleStdout(chunk));
    this.#child.stderr.on("data", (chunk: Buffer) => {
      const detail = redactText(chunk.toString("utf8"));
      if (detail.trim().length > 0) {
        this.#emit({
          type: "diagnostic",
          entry: {
            id: secureId("stderr"),
            level: detail.includes("authentication") ? "warning" : "info",
            message: "Codex app-server output",
            detail,
            createdAt: Date.now()
          }
        });
      }
    });
    this.#child.on("exit", (code, signal) => {
      const message = `Codex app-server exited${code === null ? "" : ` with code ${code}`}${signal ? ` (${signal})` : ""}.`;
      this.#rejectAll(new Error(message));
      if (this.#state !== "unavailable") {
        this.#setState(code === 0 ? "unavailable" : "crashed", message);
      }
      this.#child = null;
    });

    this.#setState("initializing");
    try {
      await this.#request(
        "initialize",
        {
          clientInfo: {
            name: "codex-local-workspace",
            title: "Codex Local Workspace",
            version: "0.1.0"
          },
          capabilities: {
            experimentalApi: false,
            requestAttestation: false,
            optOutNotificationMethods: []
          }
        },
        30_000
      );
      this.#notify({ method: "initialized" });
      this.#setState("ready");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Codex app-server failed to initialize.";
      if (message.toLowerCase().includes("auth") || message.toLowerCase().includes("unauthorized")) {
        this.#setState("auth-required", "Run `codex login` in Terminal, then restart this app.");
      } else {
        this.#setState("unavailable", message);
      }
      throw error;
    }
  }

  async #startThread(
    workspacePath: string,
    permissionMode: PermissionMode,
    selectedModel?: string | null | undefined
  ): Promise<string> {
    const approvalSettings = this.#approvalSettings();
    const result = await this.#request("thread/start", {
      model: normalizeSelectedModel(selectedModel),
      cwd: workspacePath,
      ...approvalSettings,
      sandbox: permissionMode,
      threadSource: "appServer"
    });
    const threadId = asThreadStartResult(result).thread.id;
    this.#threadApprovalContexts.set(threadId, { workspacePath, permissionMode });
    return threadId;
  }

  #request(method: string, params: unknown, timeoutMs = 120_000): Promise<unknown> {
    const child = this.#child;
    if (!child || child.killed || !child.stdin.writable) {
      return Promise.reject(new Error("Codex app-server is not running."));
    }

    const id = this.#nextRequestId++;
    const payload = { id, method, params };
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`Codex request timed out: ${method}`));
      }, timeoutMs);
      this.#pending.set(id, { method, resolve, reject, timeout });
      child.stdin.write(encodeJsonl(payload), "utf8");
    });
  }

  #notify(payload: Record<string, unknown>): void {
    const child = this.#child;
    if (!child || child.killed || !child.stdin.writable) {
      return;
    }
    child.stdin.write(encodeJsonl(payload), "utf8");
  }

  #respond(id: string | number, result: unknown): void {
    this.#notify({ id, result });
  }

  #respondError(id: string | number, code: number, message: string): void {
    this.#notify({ id, error: { code, message } });
  }

  #handleStdout(chunk: Buffer): void {
    const result = this.#jsonl.push(chunk.toString("utf8"));
    for (const error of result.errors) {
      this.#emit({
        type: "diagnostic",
        entry: {
          id: secureId("jsonl"),
          level: "error",
          message: "Malformed Codex app-server JSONL",
          detail: error,
          createdAt: Date.now()
        }
      });
    }
    for (const value of result.values) {
      void this.#handleMessage(value);
    }
  }

  async #handleMessage(message: unknown): Promise<void> {
    if (!isRecord(message)) {
      return;
    }
    if ("id" in message && ("result" in message || "error" in message) && !("method" in message)) {
      this.#handleResponse(message);
      return;
    }
    if ("id" in message && typeof message.method === "string") {
      await this.#handleServerRequest(message);
      return;
    }
    if (typeof message.method === "string") {
      this.#trackFileChangePaths(message);
      const events = mapServerNotification(message);
      for (const event of events) {
        this.#emit(event);
      }
      await this.#maybeSnapshotCompletedTurn(events);
    }
  }

  #handleResponse(message: Record<string, unknown>): void {
    const id = typeof message.id === "number" ? message.id : Number(message.id);
    const pending = this.#pending.get(id);
    if (!pending) {
      return;
    }
    clearTimeout(pending.timeout);
    this.#pending.delete(id);
    if ("error" in message) {
      const error = isRecord(message.error) ? message.error : {};
      const text = typeof error.message === "string" ? error.message : `Codex request failed: ${pending.method}`;
      pending.reject(new Error(redactText(text)));
      return;
    }
    pending.resolve(message.result);
  }

  async #handleServerRequest(message: Record<string, unknown>): Promise<void> {
    const method = String(message.method);
    const id = message.id;
    if (typeof id !== "string" && typeof id !== "number") {
      return;
    }
    if (method === "account/chatgptAuthTokens/refresh") {
      this.#setState("auth-required", "Codex authentication must be refreshed. Run `codex login` in Terminal.");
      this.#respondError(id, -32001, "Authentication refresh is not exposed to the browser.");
      return;
    }
    const approval = mapServerRequest(message);
    if (!approval) {
      this.#respondError(id, -32601, "Unsupported server request.");
      return;
    }
    const rawParams = isRecord(message.params) ? message.params : {};
    const pending: PendingApproval = {
      id: approval.id,
      protocolRequestId: approval.protocolRequestId,
      method,
      rawParams,
      threadId: approval.threadId,
      turnId: approval.turnId
    };

    if (this.#runMode === "straight-through") {
      const context = approval.threadId
        ? this.#threadApprovalContexts.get(approval.threadId)
        : undefined;
      const routing = await classifyStraightThroughApproval(
        method,
        rawParams,
        context?.workspacePath,
        context?.permissionMode,
        approval.itemId ? this.#fileChangePaths.get(approval.itemId) : undefined
      );
      if (routing.action === "auto-approve") {
        this.#sendApprovalDecision(pending, "approve");
        this.#emit({
          type: "activity",
          item: {
            id: `auto-approval-${approval.id}`,
            kind: "approval",
            title: "Straight-through approval",
            status: "completed",
            detail: routing.detail,
            completedAt: Date.now()
          }
        });
        return;
      }
      approval.title = "Explicit approval required";
      approval.reason = [routing.detail, approval.reason].filter(Boolean).join("\n");
    }

    this.#pendingApprovals.set(approval.id, pending);
    this.#emit({ type: "approval_requested", approval });
    this.#emit({
      type: "turn_state",
      threadId: approval.threadId,
      turnId: approval.turnId,
      status: "waiting-for-approval"
    });
  }

  async #maybeSnapshotCompletedTurn(events: ControllerEvent[]): Promise<void> {
    for (const event of events) {
      if (event.type !== "turn_state" || event.status !== "completed" || !event.turnId) {
        continue;
      }
      const active = this.#activeSnapshots.get(event.turnId);
      if (!active) {
        continue;
      }
      this.#activeSnapshots.delete(event.turnId);
      try {
        const after = await captureWorkspaceSnapshot(active.workspacePath);
        const diff = await diffSnapshots(active.snapshot, after);
        if (diff.files.length > 0) {
          this.#emit({
            type: "changed_files",
            turnId: event.turnId,
            files: diff.files,
            unifiedDiff: diff.unifiedDiff
          });
        }
      } catch (error) {
        this.#emit({
          type: "diagnostic",
          entry: {
            id: secureId("snapshot"),
            level: "warning",
            message: "Could not compare workspace snapshots",
            detail: error instanceof Error ? error.message : "Unknown snapshot error",
            createdAt: Date.now()
          }
        });
      }
    }
  }

  #setState(state: CodexState, detail?: string): void {
    this.#state = state;
    this.#emit({ type: "connection", state, detail });
  }

  #emit(event: ControllerEvent): void {
    for (const listener of this.#listeners) {
      listener(event);
    }
  }

  #rejectAll(error: Error): void {
    for (const [id, pending] of this.#pending.entries()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
      this.#pending.delete(id);
    }
  }

  #trackFileChangePaths(message: Record<string, unknown>): void {
    const method = typeof message.method === "string" ? message.method : "";
    const params = isRecord(message.params) ? message.params : {};
    const item = isRecord(params.item) ? params.item : null;
    if (!item || item.type !== "fileChange" || typeof item.id !== "string") {
      return;
    }
    if (method === "item/completed") {
      this.#fileChangePaths.delete(item.id);
      return;
    }
    if (method !== "item/started" || !Array.isArray(item.changes)) {
      return;
    }
    const paths: string[] = [];
    for (const change of item.changes) {
      if (!isRecord(change) || typeof change.path !== "string" || !isRecord(change.kind)) {
        return;
      }
      const kind = change.kind;
      if (kind.type !== "add" && kind.type !== "delete" && kind.type !== "update") {
        return;
      }
      paths.push(change.path);
      if (kind.type === "update" && kind.move_path !== null && kind.move_path !== undefined) {
        if (typeof kind.move_path !== "string") {
          return;
        }
        paths.push(kind.move_path);
      }
    }
    if (paths.length > 0) {
      this.#fileChangePaths.set(item.id, paths);
    }
  }

  #approvalSettings(): ReturnType<typeof approvalProtocolSettings> {
    if (!this.#runMode) {
      throw new Error("Choose a run mode before starting or resuming Codex work.");
    }
    return approvalProtocolSettings(this.#runMode);
  }

  #sendApprovalDecision(
    pending: PendingApproval,
    decision: "approve" | "reject" | "cancel"
  ): void {
    if (pending.method === "item/commandExecution/requestApproval") {
      this.#respond(pending.protocolRequestId, {
        decision: decision === "approve" ? "accept" : decision === "cancel" ? "cancel" : "decline"
      });
      return;
    }
    if (pending.method === "item/fileChange/requestApproval") {
      this.#respond(pending.protocolRequestId, {
        decision: decision === "approve" ? "accept" : decision === "cancel" ? "cancel" : "decline"
      });
      return;
    }
    if (pending.method === "item/permissions/requestApproval") {
      const requested = pending.rawParams.permissions;
      this.#respond(pending.protocolRequestId, {
        permissions: decision === "approve" && isRecord(requested) ? requested : {},
        scope: "turn",
        strictAutoReview: decision !== "approve"
      });
      return;
    }
    this.#respondError(pending.protocolRequestId, -32000, "Request declined by local UI.");
  }
}

function sandboxPolicy(mode: PermissionMode, workspacePath: string): Record<string, unknown> {
  if (mode === "read-only") {
    return { type: "readOnly", networkAccess: false };
  }
  return {
    type: "workspaceWrite",
    writableRoots: [workspacePath],
    networkAccess: false,
    excludeTmpdirEnvVar: false,
    excludeSlashTmp: false
  };
}

function asThreadStartResult(value: unknown): ThreadStartResult {
  if (!isRecord(value) || !isRecord(value.thread) || typeof value.thread.id !== "string") {
    throw new Error("Codex returned an unexpected thread response.");
  }
  return value as unknown as ThreadStartResult;
}

function asTurnStartResult(value: unknown): TurnStartResult {
  if (!isRecord(value) || !isRecord(value.turn) || typeof value.turn.id !== "string") {
    throw new Error("Codex returned an unexpected turn response.");
  }
  return value as unknown as TurnStartResult;
}

function asThreadListResult(value: unknown): ThreadListResult {
  if (!isRecord(value) || !Array.isArray(value.data)) {
    throw new Error("Codex returned an unexpected conversation list response.");
  }
  return value as unknown as ThreadListResult;
}

function asModelListResult(value: unknown): ModelListResult {
  if (!isRecord(value) || !Array.isArray(value.data)) {
    throw new Error("Codex returned an unexpected model list response.");
  }
  return {
    data: value.data.filter((model): model is Record<string, unknown> => isRecord(model)),
    nextCursor: typeof value.nextCursor === "string" ? value.nextCursor : null
  };
}

function mapModelOption(model: Record<string, unknown>): ModelOption {
  const id = stringValue(model.id) ?? stringValue(model.model) ?? "";
  const value = stringValue(model.model) ?? id;
  const displayName = stringValue(model.displayName) ?? value;
  const description = stringValue(model.description) ?? "";
  return {
    id,
    value,
    displayName,
    description,
    isDefault: model.isDefault === true,
    hidden: model.hidden === true,
    supportsPersonality: model.supportsPersonality === true,
    supportedReasoningEfforts: Array.isArray(model.supportedReasoningEfforts)
      ? model.supportedReasoningEfforts
          .map((effort) => (isRecord(effort) ? stringValue(effort.reasoningEffort) : null))
          .filter((effort): effort is string => Boolean(effort))
      : []
  };
}

function normalizeSelectedModel(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
