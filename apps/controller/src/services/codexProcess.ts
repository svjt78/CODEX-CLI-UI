import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { isAbsolute, relative } from "node:path";
import { promisify } from "node:util";
import {
  mapServerNotification,
  mapCollaborationMode,
  mapServerRequest,
  mapThreadHistory,
  mapUserInputRequest
} from "@codex-local/protocol-adapter";
import {
  type ConversationHistory,
  type CollaborationMode,
  type ChangedFile,
  encodeJsonl,
  JsonlBuffer,
  redactText,
  type ControllerEvent,
  type ModelOption,
  type PermissionMode,
  type RunMode,
  type TurnStatus,
  type UserInputAnswers,
  type UserInputRequestView,
  type WorkspaceSet
} from "@codex-local/shared";
import {
  approvalProtocolSettings,
  classifyStraightThroughApproval,
  effectivePermissionMode,
} from "./approvalPolicy.js";
import { captureWorkspaceSnapshot, diffSnapshots, type WorkspaceSnapshot } from "./snapshot.js";
import { canonicalDirectory } from "./workspace.js";
import { secureId } from "../util/ids.js";
import type { ReasoningEffort } from "@codex-local/protocol-generated/ReasoningEffort";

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

interface PendingUserInput {
  request: UserInputRequestView;
}

interface ActiveTurnSnapshot {
  workspaceSet: WorkspaceSet;
  snapshots: WorkspaceSnapshot[];
}

interface ThreadApprovalContext {
  workspacePaths: string[];
  permissionMode: PermissionMode;
}

interface ThreadStartResult {
  model?: string;
  reasoningEffort?: ReasoningEffort | null;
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

const interactiveQuestionInstructions = [
  "Whenever you need user input to choose, clarify, or continue, use the request_user_input tool. This app enables it during implementation as well as planning.",
  "Wait for the user's answers before dependent work. Never claim that questions were submitted if the tool failed or was unavailable.",
  "Offer 2-3 meaningful, mutually exclusive choices for every question and ask no more than 3 short questions per request.",
  "Use the tool's Other option only when a custom answer is genuinely useful.",
  "Do not ask a question only in assistant prose. If request_user_input is unavailable, explain that limitation without posing a plain-text question."
].join(" ");

export type CodexEventListener = (event: ControllerEvent) => void;

export class CodexProcess {
  #collaborationModes: CollaborationMode[] | null = null;
  #threadModels = new Map<string, { model: string; effort: ReasoningEffort | null }>();

  async listCollaborationModes(): Promise<CollaborationMode[]> {
    await this.ensureStarted();
    if (this.#collaborationModes) return this.#collaborationModes;
    try {
      const result = await this.#request("collaborationMode/list", {}, 10_000);
      if (!isRecord(result) || !Array.isArray(result.data)) return [];
      this.#collaborationModes = [...new Set(result.data.flatMap((entry: unknown) =>
        isRecord(entry) && (entry.mode === "plan" || entry.mode === "default") ? [entry.mode] : []
      ))] as CollaborationMode[];
      return this.#collaborationModes;
    } catch {
      return [];
    }
  }
  readonly #command: string;
  #child: ChildProcessWithoutNullStreams | null = null;
  #jsonl = new JsonlBuffer();
  #nextRequestId = 1;
  #pending = new Map<RequestId, PendingRequest>();
  #pendingApprovals = new Map<string, PendingApproval>();
  #pendingUserInputs = new Map<string, PendingUserInput>();
  #listeners = new Set<CodexEventListener>();
  #activeSnapshots = new Map<string, ActiveTurnSnapshot>();
  #activeTurnThreads = new Map<string, string>();
  #threadApprovalContexts = new Map<string, ThreadApprovalContext>();
  #fileChangePaths = new Map<string, string[]>();
  #loadedThreadIds = new Set<string>();
  #runMode: RunMode | null = null;
  #state: CodexState = "unavailable";
  #codexVersion: string | null = null;
  #initializePromise: Promise<void> | null = null;

  constructor(command = "codex") {
    this.#command = command;
  }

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
      const { stdout } = await execFileAsync(this.#command, ["--version"], {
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
    workspaceSet: WorkspaceSet,
    permissionMode: PermissionMode,
    selectedModel?: string | null | undefined
  ): Promise<ConversationHistory> {
    await this.ensureStarted();
    const effectiveMode = this.#effectivePermissionMode(permissionMode);
    const thread = await this.#resumeThread(threadId, workspaceSet, effectiveMode, selectedModel);
    const history = mapThreadHistory(thread);
    if (!history) {
      throw new Error("Codex returned an unexpected conversation history response.");
    }
    return history;
  }

  async readThread(threadId: string, workspacePath: string): Promise<ConversationHistory> {
    await this.ensureStarted();
    const result = await this.#request("thread/read", {
      threadId,
      includeTurns: true
    });
    const thread = asThreadStartResult(result).thread;
    if (thread.id !== threadId) {
      throw new Error("Codex returned a different conversation than the one requested.");
    }
    if (typeof thread.cwd !== "string" || thread.cwd.length === 0) {
      throw new Error("Codex did not identify the conversation workspace.");
    }
    const [threadWorkspace, selectedWorkspace] = await Promise.all([
      canonicalDirectory(thread.cwd),
      canonicalDirectory(workspacePath)
    ]);
    if (threadWorkspace !== selectedWorkspace) {
      throw new Error("This conversation does not belong to the selected workspace.");
    }
    const history = mapThreadHistory(thread);
    if (!history) {
      throw new Error("Codex returned an unexpected conversation history response.");
    }
    return history;
  }

  async startTurn(input: {
    workspaceSet: WorkspaceSet;
    threadId?: string | undefined;
    prompt: string;
    permissionMode: PermissionMode;
    selectedModel?: string | null | undefined;
    collaborationMode?: CollaborationMode | undefined;
  }): Promise<{ threadId: string; turnId: string }> {
    await this.ensureStarted();
    if (input.threadId && this.hasActiveTurn(input.threadId)) {
      throw new Error("Wait for the active turn to finish before starting another turn.");
    }
    const mode = "default";
    const supportedModes = await this.listCollaborationModes();
    if (!supportedModes.includes("default")) {
      throw new Error("Interactive implementation is unavailable in this Codex installation.");
    }
    const approvalSettings = this.#approvalSettings();
    const effectiveMode = this.#effectivePermissionMode(input.permissionMode);
    let threadId = input.threadId;
    if (threadId && !this.#loadedThreadIds.has(threadId)) {
      const thread = await this.#resumeThread(
        threadId,
        input.workspaceSet,
        effectiveMode,
        input.selectedModel
      );
      threadId = thread.id;
    } else if (threadId) {
      const currentPrimary = this.#threadApprovalContexts.get(threadId)?.workspacePaths[0];
      if (currentPrimary && currentPrimary !== input.workspaceSet.primary.path) {
        throw new Error("The primary workspace cannot change after a conversation is created.");
      }
    }
    threadId ??= await this.#startThread(input.workspaceSet, effectiveMode, input.selectedModel);
    const settings = this.#threadModels.get(threadId);
    const model = normalizeSelectedModel(input.selectedModel) ?? settings?.model;
    const collaboration = mapCollaborationMode(mode, model ?? "", settings?.effort ?? null);
    this.#threadApprovalContexts.set(threadId, {
      workspacePaths: workspacePaths(input.workspaceSet),
      permissionMode: effectiveMode
    });
    const before = await Promise.all(
      workspacePaths(input.workspaceSet).map(captureWorkspaceSnapshot)
    );
    const result = await this.#request("turn/start", {
      threadId,
      clientUserMessageId: secureId("user_msg"),
      input: [{ type: "text", text: input.prompt, text_elements: [] }],
      model: normalizeSelectedModel(input.selectedModel),
      ...(collaboration ? { collaborationMode: collaboration } : {}),
      cwd: input.workspaceSet.primary.path,
      ...approvalSettings,
      sandboxPolicy: sandboxPolicy(effectiveMode, workspacePaths(input.workspaceSet))
    });
    const turnId = asTurnStartResult(result).turn.id;
    if (collaboration) this.#threadModels.set(threadId, {
      model: collaboration.settings.model, effort: collaboration.settings.reasoning_effort
    });
    this.#activeSnapshots.set(turnId, {
      workspaceSet: input.workspaceSet,
      snapshots: before
    });
    this.#activeTurnThreads.set(turnId, threadId);
    return { threadId, turnId };
  }

  hasActiveTurn(threadId: string): boolean {
    return [...this.#activeTurnThreads.values()].some((activeThreadId) => activeThreadId === threadId) ||
      [...this.#pendingUserInputs.values()].some(({ request }) => request.threadId === threadId) ||
      [...this.#pendingApprovals.values()].some((request) => request.threadId === threadId);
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
    this.#activeTurnThreads.delete(turnId);
    await this.#finalizeTurnSnapshot(turnId);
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
      status: decision === "cancel"
        ? "interrupted"
        : this.#blockingTurnStatus(pending.threadId, pending.turnId)
    });
    if (decision === "cancel" && pending.turnId) {
      this.#activeTurnThreads.delete(pending.turnId);
      await this.#finalizeTurnSnapshot(pending.turnId);
    }
  }

  respondToUserInput(requestId: string, answers: UserInputAnswers): void {
    const pending = this.#pendingUserInputs.get(requestId);
    if (!pending) {
      throw new Error("User input request is no longer pending.");
    }
    const validatedAnswers = validateUserInputAnswers(pending.request, answers);
    this.#pendingUserInputs.delete(requestId);
    this.#respond(pending.request.protocolRequestId, { answers: validatedAnswers });
    this.#emit({ type: "user_input_resolved", requestId, status: "answered" });
    this.#emit({
      type: "turn_state",
      threadId: pending.request.threadId,
      turnId: pending.request.turnId,
      status: this.#blockingTurnStatus(pending.request.threadId, pending.request.turnId)
    });
  }

  stop(): void {
    this.#loadedThreadIds.clear();
    this.#activeSnapshots.clear();
    this.#activeTurnThreads.clear();
    this.#threadApprovalContexts.clear();
    this.#fileChangePaths.clear();
    this.#pendingApprovals.clear();
    this.#pendingUserInputs.clear();
    if (this.#child && !this.#child.killed) {
      this.#child.kill("SIGTERM");
    }
  }

  async #start(): Promise<void> {
    this.#collaborationModes = null;
    this.#threadModels.clear();
    await this.detectVersion();
    this.#setState("starting");
    this.#jsonl = new JsonlBuffer();
    this.#loadedThreadIds.clear();
    this.#child = spawn(this.#command, ["app-server", "--stdio", "--enable", "default_mode_request_user_input"], {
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
      this.#loadedThreadIds.clear();
      this.#activeTurnThreads.clear();
      this.#activeSnapshots.clear();
      this.#fileChangePaths.clear();
      this.#threadApprovalContexts.clear();
      this.#pendingApprovals.clear();
      this.#pendingUserInputs.clear();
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
            experimentalApi: true,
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
    workspaceSet: WorkspaceSet,
    permissionMode: PermissionMode,
    selectedModel?: string | null | undefined
  ): Promise<string> {
    const approvalSettings = this.#approvalSettings();
    const result = await this.#request("thread/start", {
      model: normalizeSelectedModel(selectedModel),
      cwd: workspaceSet.primary.path,
      ...approvalSettings,
      sandbox: permissionMode,
      developerInstructions: interactiveQuestionInstructions,
      threadSource: "appServer"
    });
    const thread = asThreadStartResult(result).thread;
    this.#rememberThreadSettings(result, thread.id);
    await assertThreadPrimaryWorkspace(thread, workspaceSet.primary.path);
    const threadId = thread.id;
    this.#loadedThreadIds.add(threadId);
    this.#threadApprovalContexts.set(threadId, {
      workspacePaths: workspacePaths(workspaceSet),
      permissionMode
    });
    return threadId;
  }

  async #resumeThread(
    threadId: string,
    workspaceSet: WorkspaceSet,
    permissionMode: PermissionMode,
    selectedModel?: string | null | undefined
  ): Promise<ThreadStartResult["thread"]> {
    const approvalSettings = this.#approvalSettings();
    const result = await this.#request("thread/resume", {
      threadId,
      model: normalizeSelectedModel(selectedModel),
      cwd: workspaceSet.primary.path,
      ...approvalSettings,
      sandbox: permissionMode,
      developerInstructions: interactiveQuestionInstructions
    });
    const thread = asThreadStartResult(result).thread;
    this.#rememberThreadSettings(result, thread.id);
    await assertThreadPrimaryWorkspace(thread, workspaceSet.primary.path);
    this.#loadedThreadIds.add(thread.id);
    this.#threadApprovalContexts.set(thread.id, {
      workspacePaths: workspacePaths(workspaceSet),
      permissionMode
    });
    return thread;
  }

  #rememberThreadSettings(result: unknown, threadId: string): void {
    const response = asThreadStartResult(result);
    if (response.model) this.#threadModels.set(threadId, {
      model: response.model, effort: response.reasoningEffort ?? null
    });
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
      if (message.method === "thread/settings/updated" && isRecord(message.params)) {
        const { threadId, threadSettings } = message.params;
        if (typeof threadId === "string" && isRecord(threadSettings) && typeof threadSettings.model === "string") {
          this.#threadModels.set(threadId, {
            model: threadSettings.model,
            effort: typeof threadSettings.effort === "string" ? threadSettings.effort : null
          });
        }
      }
      if (message.method === "serverRequest/resolved") {
        this.#handleServerRequestResolved(message);
        return;
      }
      this.#trackFileChangePaths(message);
      const events = mapServerNotification(message);
      for (const event of events) {
        if (
          event.type === "turn_state" &&
          event.turnId &&
          ["completed", "failed", "interrupted"].includes(event.status)
        ) {
          this.#activeTurnThreads.delete(event.turnId);
          for (const key of this.#fileChangePaths.keys()) {
            const [threadId, turnId] = JSON.parse(key) as string[];
            if (threadId === event.threadId && turnId === event.turnId) this.#fileChangePaths.delete(key);
          }
        }
      }
      for (const event of this.#attachWorkspacePaths(events)) {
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
    if (method === "item/tool/requestUserInput") {
      const request = mapUserInputRequest(message);
      if (!request) {
        this.#respondError(id, -32602, "Invalid multiple-choice user input request.");
        this.#emit({
          type: "diagnostic",
          entry: {
            id: secureId("user-input"),
            level: "error",
            message: "Codex sent an invalid user input request",
            detail: "Questions must have unique ids and at least two unique, non-empty choices.",
            createdAt: Date.now()
          }
        });
        return;
      }
      this.#pendingUserInputs.set(request.id, { request });
      this.#emit({ type: "user_input_requested", request });
      this.#emit({
        type: "turn_state",
        threadId: request.threadId,
        turnId: request.turnId,
        status: "waiting-for-input"
      });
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

    if (this.#runMode === "straight-through" || this.#runMode === "super-straight-through") {
      const context = approval.threadId
        ? this.#threadApprovalContexts.get(approval.threadId)
        : undefined;
      const routing = await classifyStraightThroughApproval(
        method,
        rawParams,
        context?.workspacePaths,
        context?.permissionMode,
        this.#fileChangePaths.get(JSON.stringify([approval.threadId, approval.turnId, approval.itemId]))
      );
      if (routing.action === "auto-approve") {
        this.#sendApprovalDecision(pending, "approve");
        this.#emit({
          type: "activity",
          item: {
            id: `auto-approval-${approval.id}`,
            kind: "approval",
            title: this.#runMode === "super-straight-through" ? "Super-straight-through approval" : "Straight-through approval",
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

  #handleServerRequestResolved(message: Record<string, unknown>): void {
    const params = isRecord(message.params) ? message.params : {};
    const requestId = String(params.requestId ?? "");
    if (!requestId) {
      return;
    }

    const pendingInput = this.#pendingUserInputs.get(requestId);
    if (pendingInput) {
      this.#pendingUserInputs.delete(requestId);
      this.#emit({ type: "user_input_resolved", requestId, status: "dismissed" });
      this.#emitActiveBlockingTurnState(pendingInput.request.threadId, pendingInput.request.turnId);
      return;
    }

    const pendingApproval = this.#pendingApprovals.get(requestId);
    if (pendingApproval) {
      this.#pendingApprovals.delete(requestId);
      this.#emit({ type: "approval_resolved", approvalId: requestId, status: "cancelled" });
      this.#emitActiveBlockingTurnState(pendingApproval.threadId, pendingApproval.turnId);
    }
  }

  async #maybeSnapshotCompletedTurn(events: ControllerEvent[]): Promise<void> {
    for (const event of events) {
      if (
        event.type !== "turn_state" ||
        !["completed", "failed", "interrupted"].includes(event.status) ||
        !event.turnId
      ) {
        continue;
      }
      await this.#finalizeTurnSnapshot(event.turnId);
    }
  }

  async #finalizeTurnSnapshot(turnId: string): Promise<void> {
    const active = this.#activeSnapshots.get(turnId);
    if (!active) {
      return;
    }
    this.#activeSnapshots.delete(turnId);
    try {
      const after = await Promise.all(
        active.snapshots.map((snapshot) => captureWorkspaceSnapshot(snapshot.root))
      );
      const diffs = await Promise.all(
        active.snapshots.map((snapshot, index) => diffSnapshots(snapshot, after[index]!))
      );
      const files = diffs.flatMap((diff) => diff.files);
      const unifiedDiff = diffs
        .map((diff, index) =>
          diff.unifiedDiff.length > 0
            ? `# Workspace: ${active.snapshots[index]!.root}\n${diff.unifiedDiff}`
            : ""
        )
        .filter(Boolean)
        .join("\n");
      if (files.length > 0) {
        this.#emit({ type: "changed_files", turnId, files, unifiedDiff });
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

  #setState(state: CodexState, detail?: string): void {
    this.#state = state;
    this.#emit({ type: "connection", state, detail });
  }

  #attachWorkspacePaths(events: ControllerEvent[]): ControllerEvent[] {
    return events.map((event) => {
      const turnId = event.type === "changed_files"
        ? event.turnId
        : event.type === "diff_updated"
          ? event.diff.turnId
          : null;
      const active = turnId ? this.#activeSnapshots.get(turnId) : undefined;
      if (!active || (event.type !== "changed_files" && event.type !== "diff_updated")) {
        return event;
      }
      if (event.type === "changed_files") {
        return {
          ...event,
          files: event.files.map((file) => identifyChangedFileWorkspace(file, active.workspaceSet))
        };
      }
      return {
        ...event,
        diff: {
          ...event.diff,
          files: event.diff.files.map((file) => identifyChangedFileWorkspace(file, active.workspaceSet))
        }
      };
    });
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
    if (typeof params.threadId !== "string" || !params.threadId ||
        typeof params.turnId !== "string" || !params.turnId || !item.id) {
      return;
    }
    const key = JSON.stringify([params.threadId, params.turnId, item.id]);
    if (method === "item/completed") {
      this.#fileChangePaths.delete(key);
      return;
    }
    if (method === "item/started") this.#fileChangePaths.delete(key);
    if (method !== "item/started" || !Array.isArray(item.changes)) {
      return;
    }
    const paths: string[] = [];
    for (const change of item.changes) {
      if (!isRecord(change) || typeof change.path !== "string" || !change.path.trim() || !isRecord(change.kind)) {
        return;
      }
      const kind = change.kind;
      if (kind.type !== "add" && kind.type !== "delete" && kind.type !== "update") {
        return;
      }
      paths.push(change.path);
      if (kind.type === "update" && kind.move_path !== null && kind.move_path !== undefined) {
        if (typeof kind.move_path !== "string" || !kind.move_path.trim()) {
          return;
        }
        paths.push(kind.move_path);
      }
    }
    if (paths.length > 0) {
      this.#fileChangePaths.set(key, paths);
    }
  }

  #approvalSettings(): ReturnType<typeof approvalProtocolSettings> {
    if (!this.#runMode) {
      throw new Error("Choose a run mode before starting or resuming Codex work.");
    }
    return approvalProtocolSettings(this.#runMode);
  }

  #effectivePermissionMode(requestedMode: PermissionMode): PermissionMode {
    if (!this.#runMode) {
      throw new Error("Choose a run mode before starting or resuming Codex work.");
    }
    return effectivePermissionMode(this.#runMode, requestedMode);
  }

  #blockingTurnStatus(threadId?: string, turnId?: string): TurnStatus {
    const matchesTurn = (candidateThreadId?: string, candidateTurnId?: string) =>
      (turnId ? candidateTurnId === turnId : threadId ? candidateThreadId === threadId : true);
    if (
      [...this.#pendingApprovals.values()].some((pending) =>
        matchesTurn(pending.threadId, pending.turnId)
      )
    ) {
      return "waiting-for-approval";
    }
    if (
      [...this.#pendingUserInputs.values()].some((pending) =>
        matchesTurn(pending.request.threadId, pending.request.turnId)
      )
    ) {
      return "waiting-for-input";
    }
    return "running";
  }

  #emitActiveBlockingTurnState(threadId?: string, turnId?: string): void {
    if (turnId && !this.#activeTurnThreads.has(turnId)) {
      return;
    }
    this.#emit({
      type: "turn_state",
      threadId,
      turnId,
      status: this.#blockingTurnStatus(threadId, turnId)
    });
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
    if (pending.method === "execCommandApproval" || pending.method === "applyPatchApproval") {
      this.#respond(pending.protocolRequestId, {
        decision: decision === "approve" ? "approved" : decision === "cancel" ? "abort" : "denied"
      });
      return;
    }
    this.#respondError(pending.protocolRequestId, -32000, "Request declined by local UI.");
  }
}

function validateUserInputAnswers(
  request: UserInputRequestView,
  answers: UserInputAnswers
): UserInputAnswers {
  const questionIds = new Set(request.questions.map((question) => question.id));
  const answerIds = Object.keys(answers);
  if (answerIds.length !== questionIds.size || answerIds.some((id) => !questionIds.has(id))) {
    throw new Error("Every user input question must have exactly one answer.");
  }

  const validated: UserInputAnswers = {};
  for (const question of request.questions) {
    const values = answers[question.id]?.answers;
    if (!Array.isArray(values) || values.length !== 1 || typeof values[0] !== "string") {
      throw new Error("Every user input question must have exactly one answer.");
    }
    const value = values[0].trim();
    if (!value) {
      throw new Error("User input answers cannot be empty.");
    }
    const isKnownOption = question.options.some((option) => option.label === value);
    if (!isKnownOption && !question.isOther) {
      throw new Error("A user input answer did not match an available choice.");
    }
    validated[question.id] = { answers: [value] };
  }
  return validated;
}

function sandboxPolicy(mode: PermissionMode, selectedWorkspacePaths: string[]): Record<string, unknown> {
  if (mode === "read-only") {
    return { type: "readOnly", networkAccess: false };
  }
  return {
    type: "workspaceWrite",
    writableRoots: selectedWorkspacePaths,
    networkAccess: false,
    excludeTmpdirEnvVar: false,
    excludeSlashTmp: false
  };
}

function workspacePaths(workspaceSet: WorkspaceSet): string[] {
  return [workspaceSet.primary.path, ...workspaceSet.linked.map((workspace) => workspace.path)];
}

async function assertThreadPrimaryWorkspace(
  thread: ThreadStartResult["thread"],
  primaryWorkspacePath: string
): Promise<void> {
  if (typeof thread.cwd !== "string" || thread.cwd.length === 0) {
    throw new Error("Codex did not identify the conversation workspace.");
  }
  const [threadWorkspace, primaryWorkspace] = await Promise.all([
    canonicalDirectory(thread.cwd),
    canonicalDirectory(primaryWorkspacePath)
  ]);
  if (threadWorkspace !== primaryWorkspace) {
    throw new Error("This conversation does not belong to the selected primary workspace.");
  }
}

function identifyChangedFileWorkspace(file: ChangedFile, workspaceSet: WorkspaceSet): ChangedFile {
  const selectedWorkspacePaths = workspacePaths(workspaceSet);
  if (!isAbsolute(file.path)) {
    return { ...file, workspacePath: file.workspacePath || workspaceSet.primary.path };
  }
  for (const workspacePath of selectedWorkspacePaths) {
    const relativePath = relative(workspacePath, file.path);
    if (!relativePath.startsWith("..") && !isAbsolute(relativePath)) {
      return { ...file, workspacePath, path: relativePath || "." };
    }
  }
  return { ...file, workspacePath: "" };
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
