import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Folder,
  FolderOpen,
  History,
  Loader2,
  Moon,
  PauseCircle,
  Play,
  RefreshCw,
  Send,
  Settings,
  Shield,
  Square,
  Sun,
  Terminal,
  X
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { StatusPill } from "@codex-local/ui";
import type {
  ActivityItem,
  ApprovalRequestView,
  BootstrapPayload,
  ChangedFile,
  ClientCommand,
  ConversationMessage,
  ConversationSummary,
  ControllerEvent,
  DiagnosticsEntry,
  ModelOption,
  PermissionMode,
  PromptTemplate,
  RunMode,
  TurnStatus,
  UserInputAnswers,
  UserInputRequestView,
  WorkspaceInfo,
  WorkspaceSet
} from "@codex-local/shared";
import { renderTemplate } from "@codex-local/shared";

type View = "conversation" | "templates" | "settings" | "diagnostics";

interface HistoryLoadState {
  requestId: string;
  threadId: string;
  title: string;
  status: "loading" | "failed";
  message?: string | undefined;
}

interface AppState {
  bootstrap: BootstrapPayload | null;
  wsState: "connecting" | "connected" | "disconnected";
  activeWorkspace: WorkspaceInfo | null;
  linkedWorkspaces: WorkspaceInfo[];
  workspaceInput: string;
  conversations: ConversationSummary[];
  historyLoad: HistoryLoadState | null;
  activeThreadId: string | null;
  activeTurnId: string | null;
  turnStatus: TurnStatus;
  models: ModelOption[];
  modelsLoading: boolean;
  modelError: string | null;
  selectedModel: string | null;
  interactiveAvailable: boolean;
  messages: ConversationMessage[];
  activities: ActivityItem[];
  approvals: ApprovalRequestView[];
  userInputRequests: UserInputRequestView[];
  changedFiles: ChangedFile[];
  unifiedDiff: string;
  prompt: string;
  steerPrompt: string;
  permissionMode: PermissionMode;
  runMode: RunMode | null;
  runModeSelecting: boolean;
  runModeError: string | null;
  view: View;
  diagnostics: DiagnosticsEntry[];
  error: string | null;
}

const initialState: AppState = {
  bootstrap: null,
  wsState: "connecting",
  activeWorkspace: null,
  linkedWorkspaces: [],
  workspaceInput: "",
  conversations: [],
  historyLoad: null,
  activeThreadId: null,
  activeTurnId: null,
  turnStatus: "idle",
  models: [],
  modelsLoading: false,
  modelError: null,
  selectedModel: null,
  interactiveAvailable: false,
  messages: [],
  activities: [],
  approvals: [],
  userInputRequests: [],
  changedFiles: [],
  unifiedDiff: "",
  prompt: "",
  steerPrompt: "",
  permissionMode: "workspace-write",
  runMode: null,
  runModeSelecting: false,
  runModeError: null,
  view: "conversation",
  diagnostics: [],
  error: null
};

export function App() {
  const [state, setState] = useState<AppState>(initialState);
  const wsRef = useRef<WebSocket | null>(null);
  const historyRequestCounterRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      try {
        const response = await fetch("/api/bootstrap", { credentials: "same-origin" });
        if (!response.ok) {
          throw new Error(await response.text());
        }
        const payload = (await response.json()) as BootstrapPayload;
        if (cancelled) {
          return;
        }
        setState((current) => ({
          ...current,
          bootstrap: payload,
          permissionMode: payload.preferences.permissionMode,
          selectedModel: payload.preferences.selectedModel ?? null,
          runMode: payload.runMode,
          diagnostics: payload.diagnostics
        }));
        if (payload.runMode) {
          void loadModels();
          connectWebSocket();
        }
      } catch (error) {
        setState((current) => ({
          ...current,
          wsState: "disconnected",
          error: error instanceof Error ? error.message : "Bootstrap failed"
        }));
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
      wsRef.current?.close();
    };
  }, []);

  useEffect(() => {
    const theme = state.bootstrap?.preferences.theme ?? "system";
    document.documentElement.dataset.theme = theme;
  }, [state.bootstrap?.preferences.theme]);

  const pendingApproval = state.approvals.find((approval) => approval.status === "pending");
  const pendingUserInputRequests = state.userInputRequests.filter((request) => request.status === "pending");
  const displayedPermissionMode = effectivePermissionMode(state.runMode, state.permissionMode);
  const connectionTone = state.wsState === "connected" ? "good" : state.wsState === "connecting" ? "active" : "danger";
  const codexTone =
    state.bootstrap?.codexConnectionState === "ready"
      ? "good"
      : state.bootstrap?.codexConnectionState === "auth-required"
        ? "warning"
        : "neutral";

  function connectWebSocket() {
    if (
      wsRef.current?.readyState === WebSocket.CONNECTING ||
      wsRef.current?.readyState === WebSocket.OPEN
    ) {
      return;
    }
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${protocol}://${window.location.host}/ws`);
    wsRef.current = ws;
    ws.addEventListener("open", () => {
      setState((current) => ({ ...current, wsState: "connected" }));
    });
    ws.addEventListener("close", () => {
      setState((current) => ({
        ...current,
        wsState: "disconnected",
        historyLoad:
          current.historyLoad?.status === "loading"
            ? {
                ...current.historyLoad,
                status: "failed",
                message: "The controller disconnected while loading this conversation."
              }
            : current.historyLoad
      }));
    });
    ws.addEventListener("message", (event) => {
      const parsed = JSON.parse(String(event.data)) as ControllerEvent;
      setState((current) => reduceEvent(current, parsed));
    });
  }

  function sendCommand(command: ClientCommand): boolean {
    if (wsRef.current?.readyState !== WebSocket.OPEN) {
      setState((current) => ({ ...current, error: "Controller connection is not open." }));
      return false;
    }
    wsRef.current.send(JSON.stringify(command));
    return true;
  }

  async function selectRunMode(runMode: RunMode) {
    if (state.runMode || state.runModeSelecting) {
      return;
    }
    setState((current) => ({
      ...current,
      runModeSelecting: true,
      runModeError: null
    }));
    try {
      const response = await fetch("/api/run-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ runMode })
      });
      if (!response.ok) {
        throw new Error(await awaitSafeText(response));
      }
      const payload = (await response.json()) as { runMode: RunMode };
      setState((current) => ({
        ...current,
        runMode: payload.runMode,
        runModeSelecting: false,
        runModeError: null,
        bootstrap: current.bootstrap
          ? { ...current.bootstrap, runMode: payload.runMode }
          : current.bootstrap
      }));
      void loadModels();
      connectWebSocket();
    } catch (error) {
      setState((current) => ({
        ...current,
        runModeSelecting: false,
        runModeError: error instanceof Error ? error.message : "Could not select a run mode."
      }));
    }
  }

  async function validateWorkspace(path: string) {
    const response = await fetch("/api/workspaces/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ path })
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    const workspace = (await response.json()) as WorkspaceInfo;
    setState((current) => ({
      ...current,
      bootstrap: current.bootstrap
        ? {
            ...current.bootstrap,
            recentWorkspaces: upsertWorkspace(current.bootstrap.recentWorkspaces, workspace)
          }
        : current.bootstrap,
      activeWorkspace: workspace,
      linkedWorkspaces: [],
      workspaceInput: workspace.path,
      error: null,
      changedFiles: [],
      unifiedDiff: "",
      activeThreadId: null,
      activeTurnId: null,
      historyLoad: null,
      turnStatus: "idle",
      messages: [],
      activities: [],
      approvals: [],
      userInputRequests: []
    }));
    await loadConversations(workspace.path);
  }

  async function pickWorkspace() {
    const response = await fetch("/api/workspaces/pick", {
      method: "POST",
      credentials: "same-origin"
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    const payload = (await response.json()) as { cancelled: boolean; workspace?: WorkspaceInfo };
    if (payload.workspace) {
      setState((current) => ({
        ...current,
        bootstrap: current.bootstrap
          ? {
              ...current.bootstrap,
              recentWorkspaces: upsertWorkspace(current.bootstrap.recentWorkspaces, payload.workspace!)
            }
          : current.bootstrap,
        activeWorkspace: payload.workspace ?? null,
        linkedWorkspaces: [],
        workspaceInput: payload.workspace?.path ?? current.workspaceInput,
        activeThreadId: null,
        activeTurnId: null,
        historyLoad: null,
        turnStatus: "idle",
        messages: [],
        activities: [],
        approvals: [],
        userInputRequests: [],
        changedFiles: [],
        unifiedDiff: "",
        error: null
      }));
      await loadConversations(payload.workspace.path);
    }
  }

  async function addLinkedWorkspace() {
    if (!state.activeWorkspace) {
      return;
    }
    if (isTurnActive(state.turnStatus)) {
      setState((current) => ({
        ...current,
        error: "Wait for the active turn to finish before changing workspaces."
      }));
      return;
    }
    const response = await fetch("/api/workspaces/pick", {
      method: "POST",
      credentials: "same-origin"
    });
    if (!response.ok) {
      throw new Error(await awaitSafeText(response));
    }
    const payload = (await response.json()) as { cancelled: boolean; workspace?: WorkspaceInfo };
    if (!payload.workspace) {
      return;
    }
    await updateWorkspaceSet([
      ...state.linkedWorkspaces.map((workspace) => workspace.path),
      payload.workspace.path
    ]);
  }

  async function removeLinkedWorkspace(path: string) {
    if (isTurnActive(state.turnStatus)) {
      setState((current) => ({
        ...current,
        error: "Wait for the active turn to finish before changing workspaces."
      }));
      return;
    }
    await updateWorkspaceSet(
      state.linkedWorkspaces
        .filter((workspace) => workspace.path !== path)
        .map((workspace) => workspace.path)
    );
  }

  async function updateWorkspaceSet(linkedWorkspacePaths: string[]) {
    if (!state.activeWorkspace) {
      return;
    }
    const endpoint = state.activeThreadId
      ? `/api/conversations/${encodeURIComponent(state.activeThreadId)}/workspaces`
      : "/api/workspace-sets/validate";
    const response = await fetch(endpoint, {
      method: state.activeThreadId ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        primaryWorkspacePath: state.activeWorkspace.path,
        linkedWorkspacePaths
      })
    });
    if (!response.ok) {
      throw new Error(await awaitSafeText(response));
    }
    const payload = (await response.json()) as { workspaceSet: WorkspaceSet };
    setState((current) => ({
      ...current,
      activeWorkspace: payload.workspaceSet.primary,
      linkedWorkspaces: payload.workspaceSet.linked,
      bootstrap: current.bootstrap
        ? {
            ...current.bootstrap,
            recentWorkspaces: [
              payload.workspaceSet.primary,
              ...payload.workspaceSet.linked,
              ...current.bootstrap.recentWorkspaces.filter(
                (recent) =>
                  recent.path !== payload.workspaceSet.primary.path &&
                  !payload.workspaceSet.linked.some((linked) => linked.path === recent.path)
              )
            ].slice(0, 20)
          }
        : current.bootstrap,
      error: null
    }));
  }

  async function removeRecentWorkspace(path: string) {
    const response = await fetch("/api/workspaces/recent", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ path })
    });
    if (!response.ok) {
      const message = await awaitSafeText(response);
      setState((current) => ({ ...current, error: message }));
      return;
    }
    setState((current) =>
      current.bootstrap
        ? {
            ...current,
            bootstrap: {
              ...current.bootstrap,
              recentWorkspaces: current.bootstrap.recentWorkspaces.filter((workspace) => workspace.path !== path)
            }
          }
        : current
    );
  }

  async function loadConversations(workspacePath: string) {
    const response = await fetch(`/api/conversations?workspacePath=${encodeURIComponent(workspacePath)}`, {
      credentials: "same-origin"
    });
    if (!response.ok) {
      setState((current) => ({ ...current, conversations: [] }));
      return;
    }
    const payload = (await response.json()) as { conversations: ConversationSummary[] };
    setState((current) => ({ ...current, conversations: payload.conversations }));
  }

  async function loadModels() {
    void fetch("/api/collaboration-modes", { credentials: "same-origin" })
      .then(async (response) => response.ok ? await response.json() as { modes: string[] } : { modes: [] })
      .then((payload) => setState((current) => ({ ...current, interactiveAvailable: payload.modes.includes("default") })))
      .catch(() => setState((current) => ({ ...current, interactiveAvailable: false })));
    setState((current) => ({ ...current, modelsLoading: true, modelError: null }));
    try {
      const response = await fetch("/api/models", { credentials: "same-origin" });
      if (!response.ok) {
        throw new Error(await awaitSafeText(response));
      }
      const payload = (await response.json()) as { models: ModelOption[] };
      setState((current) => ({
        ...current,
        models: payload.models,
        modelsLoading: false,
        modelError: null
      }));
    } catch (error) {
      setState((current) => ({
        ...current,
        modelsLoading: false,
        modelError: error instanceof Error ? error.message : "Could not load model list."
      }));
    }
  }

  async function updateTheme(theme: "system" | "light" | "dark") {
    const response = await fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ theme })
    });
    if (response.ok) {
      const payload = (await response.json()) as { preferences: BootstrapPayload["preferences"] };
      setState((current) =>
        current.bootstrap
          ? { ...current, bootstrap: { ...current.bootstrap, preferences: payload.preferences } }
          : current
      );
    }
  }

  async function updateSelectedModel(selectedModel: string | null) {
    setState((current) => ({ ...current, selectedModel, modelError: null }));
    const response = await fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ selectedModel })
    });
    if (response.ok) {
      const payload = (await response.json()) as { preferences: BootstrapPayload["preferences"] };
      setState((current) =>
        current.bootstrap
          ? {
              ...current,
              selectedModel: payload.preferences.selectedModel ?? null,
              bootstrap: { ...current.bootstrap, preferences: payload.preferences }
            }
          : { ...current, selectedModel: payload.preferences.selectedModel ?? null }
      );
      return;
    }
    setState((current) => ({
      ...current,
      modelError: "Model preference was not saved."
    }));
  }

  function startTurn() {
    if (!state.interactiveAvailable || isTurnActive(state.turnStatus) || pendingApproval || pendingUserInputRequests.length > 0) return;
    if (!state.activeWorkspace || state.prompt.trim().length === 0) {
      return;
    }
    const prompt = state.prompt;
    setState((current) => ({
      ...current,
      prompt: "",
      turnStatus: "running",
      messages: [
        ...current.messages,
        { id: `local-${Date.now()}`, role: "user", text: prompt, createdAt: Date.now() }
      ]
    }));
    const sent = sendCommand({
      type: "start_turn",
      collaborationMode: "default",
      primaryWorkspacePath: state.activeWorkspace.path,
      linkedWorkspacePaths: state.linkedWorkspaces.map((workspace) => workspace.path),
      threadId: state.activeThreadId ?? undefined,
      prompt,
      permissionMode: displayedPermissionMode,
      selectedModel: state.selectedModel
    });
    if (!sent) {
      setState((current) => ({ ...current, turnStatus: "failed" }));
    }
  }

  function loadConversation(conversation: ConversationSummary) {
    if (!state.activeWorkspace) {
      return;
    }
    const requestId = `history-${Date.now()}-${++historyRequestCounterRef.current}`;
    setState((current) => ({
      ...current,
      view: "conversation",
      historyLoad: {
        requestId,
        threadId: conversation.id,
        title: conversation.title,
        status: "loading"
      }
    }));
    const sent = sendCommand({
      type: "read_thread",
      requestId,
      primaryWorkspacePath: state.activeWorkspace.path,
      threadId: conversation.id
    });
    if (!sent) {
      setState((current) =>
        current.historyLoad?.requestId === requestId
          ? {
              ...current,
              historyLoad: {
                ...current.historyLoad,
                status: "failed",
                message: "Controller connection is not open."
              }
            }
          : current
      );
    }
  }

  function retryHistoryLoad() {
    const conversation = state.historyLoad
      ? state.conversations.find((item) => item.id === state.historyLoad?.threadId)
      : undefined;
    if (conversation) {
      loadConversation(conversation);
    }
  }

  function steerTurn() {
    if (!state.activeThreadId || !state.activeTurnId || state.steerPrompt.trim().length === 0) {
      return;
    }
    const prompt = state.steerPrompt;
    setState((current) => ({ ...current, steerPrompt: "" }));
    sendCommand({ type: "steer_turn", threadId: state.activeThreadId, turnId: state.activeTurnId, prompt });
  }

  function interruptTurn() {
    if (!state.activeThreadId || !state.activeTurnId) {
      return;
    }
    sendCommand({ type: "interrupt_turn", threadId: state.activeThreadId, turnId: state.activeTurnId });
  }

  function decideApproval(approval: ApprovalRequestView, decision: "approve" | "reject" | "cancel") {
    sendCommand({ type: "approval_decision", approvalId: approval.id, decision });
  }

  function respondToUserInput(request: UserInputRequestView, answers: UserInputAnswers): boolean {
    return sendCommand({ type: "user_input_response", requestId: request.id, answers });
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <Code2 aria-hidden="true" />
          <div>
            <strong>Codex Local</strong>
            <span>Workspace</span>
          </div>
        </div>

        <section className="workspace-section">
          <label htmlFor="workspace-path">Workspace path</label>
          <div className="workspace-input">
            <input
              id="workspace-path"
              type="text"
              value={state.workspaceInput}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setState((current) => ({ ...current, workspaceInput: value }));
              }}
              placeholder="Type or paste a local folder path"
            />
            <button
              type="button"
              className="icon-button"
              title="Choose folder"
              onClick={() => void pickWorkspace().catch((error: unknown) => setState((current) => ({ ...current, error: String(error) })))}
            >
              <FolderOpen aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            className="full-button"
            onClick={() => void validateWorkspace(state.workspaceInput).catch((error: unknown) => setState((current) => ({ ...current, error: String(error) })))}
          >
            <Folder aria-hidden="true" />
            Use path
          </button>
          {state.activeWorkspace ? (
            <div className="workspace-current">
              <span>{state.activeWorkspace.path}</span>
              {!state.activeWorkspace.isGitRepository ? <small>{state.activeWorkspace.warning}</small> : null}
            </div>
          ) : null}
          {state.bootstrap?.recentWorkspaces.length ? (
            <div className="recent-workspaces" aria-label="Recent workspaces">
              <div className="section-title">Recent</div>
              {state.bootstrap.recentWorkspaces.map((workspace) => (
                <div className="recent-workspace-row" key={workspace.path}>
                  <button
                    type="button"
                    title={workspace.path}
                    onClick={() => void validateWorkspace(workspace.path).catch((error: unknown) => setState((current) => ({ ...current, error: String(error) })))}
                  >
                    <span>{workspace.displayName}</span>
                    <small>{workspace.path}</small>
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    title="Remove recent workspace"
                    onClick={() => void removeRecentWorkspace(workspace.path)}
                  >
                    <X aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        <nav className="sidebar-nav" aria-label="Primary">
          <button type="button" className={state.view === "conversation" ? "selected" : ""} onClick={() => setState((current) => ({ ...current, view: "conversation" }))}>
            <History aria-hidden="true" />
            Conversations
          </button>
          <button type="button" className={state.view === "templates" ? "selected" : ""} onClick={() => setState((current) => ({ ...current, view: "templates" }))}>
            <Terminal aria-hidden="true" />
            Templates
          </button>
          <button type="button" className={state.view === "settings" ? "selected" : ""} onClick={() => setState((current) => ({ ...current, view: "settings" }))}>
            <Settings aria-hidden="true" />
            Settings
          </button>
          <button type="button" className={state.view === "diagnostics" ? "selected" : ""} onClick={() => setState((current) => ({ ...current, view: "diagnostics" }))}>
            <Shield aria-hidden="true" />
            Diagnostics
          </button>
        </nav>

        <section className="conversation-list">
          <div className="section-title">History</div>
          <button
            type="button"
            className="full-button"
            onClick={() =>
              setState((current) => ({
                ...current,
                activeThreadId: null,
                activeTurnId: null,
                linkedWorkspaces: [],
                historyLoad: null,
                messages: [],
                activities: [],
                approvals: [],
                userInputRequests: [],
                changedFiles: [],
                unifiedDiff: "",
                turnStatus: "idle"
              }))
            }
          >
            <Play aria-hidden="true" />
            New
          </button>
          {state.conversations.map((conversation) => (
            <button
              key={conversation.id}
              type="button"
              className={`conversation-row ${state.activeThreadId === conversation.id ? "selected" : ""} ${state.historyLoad?.threadId === conversation.id ? `history-${state.historyLoad.status}` : ""}`}
              aria-busy={
                state.historyLoad?.threadId === conversation.id && state.historyLoad.status === "loading"
              }
              onClick={() => loadConversation(conversation)}
            >
              <span className="conversation-title">
                {state.historyLoad?.threadId === conversation.id && state.historyLoad.status === "loading" ? (
                  <Loader2 aria-hidden="true" className="spin" />
                ) : null}
                {conversation.title}
              </span>
              <small>{conversation.preview}</small>
            </button>
          ))}
        </section>
      </aside>

      <main className="main-pane">
        <header className="topbar">
          <div className="workspace-heading">
            <h1>{state.activeWorkspace?.displayName ?? "No workspace selected"}</h1>
            <p>{state.activeWorkspace?.path ?? "Select a folder to start local Codex work."}</p>
            {state.activeWorkspace ? (
              <div className="workspace-set" aria-label="Conversation workspaces">
                <span className="workspace-chip workspace-chip-primary" title={state.activeWorkspace.path}>
                  <strong>{state.activeWorkspace.displayName}</strong>
                  <small>Primary</small>
                </span>
                {state.linkedWorkspaces.map((workspace) => (
                  <span className="workspace-chip" title={workspace.path} key={workspace.path}>
                    <strong>{workspace.displayName}</strong>
                    <button
                      type="button"
                      aria-label={`Remove ${workspace.displayName}`}
                      title={
                        isTurnActive(state.turnStatus)
                          ? "Wait for the active turn to finish before removing a workspace"
                          : `Remove ${workspace.path}`
                      }
                      disabled={isTurnActive(state.turnStatus)}
                      onClick={() =>
                        void removeLinkedWorkspace(workspace.path).catch((error: unknown) =>
                          setState((current) => ({ ...current, error: String(error) }))
                        )
                      }
                    >
                      <X aria-hidden="true" />
                    </button>
                  </span>
                ))}
                <button
                  type="button"
                  className="workspace-add-button"
                  disabled={isTurnActive(state.turnStatus) || state.linkedWorkspaces.length >= 9}
                  title={
                    isTurnActive(state.turnStatus)
                      ? "Wait for the active turn to finish before adding a workspace"
                      : state.linkedWorkspaces.length >= 9
                        ? "A conversation can use at most 10 workspaces"
                        : "Add a workspace to this conversation"
                  }
                  onClick={() =>
                    void addLinkedWorkspace().catch((error: unknown) =>
                      setState((current) => ({ ...current, error: String(error) }))
                    )
                  }
                >
                  <FolderOpen aria-hidden="true" />
                  Add workspace
                </button>
              </div>
            ) : null}
          </div>
          <div className="status-row">
            <ModelPicker
              models={state.models}
              selectedModel={state.selectedModel}
              loading={state.modelsLoading}
              error={state.modelError}
              onChange={(selectedModel) => void updateSelectedModel(selectedModel)}
            />
            {state.runMode ? (
              <StatusPill tone={runModeTone(state.runMode)}>
                {runModeLabel(state.runMode)}
              </StatusPill>
            ) : null}
            <StatusPill tone={connectionTone}>UI {state.wsState}</StatusPill>
            <StatusPill tone={codexTone}>Codex {state.bootstrap?.codexConnectionState ?? "unknown"}</StatusPill>
            <StatusPill tone="neutral">{displayedPermissionMode}</StatusPill>
            <StatusPill tone={state.turnStatus === "running" ? "active" : state.turnStatus === "failed" ? "danger" : "neutral"}>
              {state.turnStatus}
            </StatusPill>
          </div>
        </header>

        {state.error ? (
          <div className="error-banner">
            <AlertTriangle aria-hidden="true" />
            <span>{state.error}</span>
            <button type="button" className="icon-button" onClick={() => setState((current) => ({ ...current, error: null }))}>
              <X aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {state.view === "conversation" ? (
          <ConversationView
            interactiveAvailable={state.interactiveAvailable}
            messages={state.messages}
            activities={state.activities}
            approvals={state.approvals}
            pendingApproval={pendingApproval}
            pendingUserInputRequests={pendingUserInputRequests}
            prompt={state.prompt}
            steerPrompt={state.steerPrompt}
            turnStatus={state.turnStatus}
            historyLoad={state.historyLoad}
            canSend={
              Boolean(state.activeWorkspace) && state.wsState === "connected" && state.historyLoad === null && !isTurnActive(state.turnStatus) && state.interactiveAvailable
            }
            onPromptChange={(prompt) => setState((current) => ({ ...current, prompt }))}
            onSteerChange={(steerPrompt) => setState((current) => ({ ...current, steerPrompt }))}
            onSend={startTurn}
            onSteer={steerTurn}
            onInterrupt={interruptTurn}
            onDecision={decideApproval}
            onUserInput={respondToUserInput}
            onRetryHistory={retryHistoryLoad}
            onDismissHistory={() => setState((current) => ({ ...current, historyLoad: null }))}
          />
        ) : null}

        {state.view === "templates" ? (
          <TemplatesView
            templates={state.bootstrap?.templates ?? []}
            workspaceName={workspaceSetDisplayName(state.activeWorkspace, state.linkedWorkspaces)}
            onUse={(template) =>
              setState((current) => ({
                ...current,
                view: "conversation",
                prompt: renderTemplate(template, {
                  workspaceName: workspaceSetDisplayName(
                    current.activeWorkspace,
                    current.linkedWorkspaces
                  ),
                  objective: "",
                  constraints: "",
                  outputFormat: "Markdown",
                  fileName: ""
                })
              }))
            }
          />
        ) : null}

        {state.view === "settings" ? (
          <SettingsView
            permissionMode={displayedPermissionMode}
            permissionModeLocked={state.runMode === "super-straight-through"}
            runMode={state.runMode}
            onPermissionMode={(permissionMode) => setState((current) => ({ ...current, permissionMode }))}
            theme={state.bootstrap?.preferences.theme ?? "system"}
            onTheme={(theme) => void updateTheme(theme)}
            models={state.models}
            selectedModel={state.selectedModel}
            modelsLoading={state.modelsLoading}
            modelError={state.modelError}
            onModelChange={(selectedModel) => void updateSelectedModel(selectedModel)}
          />
        ) : null}

        {state.view === "diagnostics" ? (
          <DiagnosticsView diagnostics={state.diagnostics} bootstrap={state.bootstrap} />
        ) : null}
      </main>
      {state.bootstrap && !state.runMode ? (
        <RunModeDialog
          selecting={state.runModeSelecting}
          error={state.runModeError}
          onSelect={(runMode) => void selectRunMode(runMode)}
        />
      ) : null}
    </div>
  );
}

function RunModeDialog(props: {
  selecting: boolean;
  error: string | null;
  onSelect: (runMode: RunMode) => void;
}) {
  return (
    <div className="run-mode-backdrop">
      <section
        className="run-mode-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="run-mode-title"
        aria-describedby="run-mode-description"
      >
        <div className="run-mode-heading">
          <Shield aria-hidden="true" />
          <div>
            <span>Controller launch</span>
            <h2 id="run-mode-title">Choose how this run handles approvals</h2>
          </div>
        </div>
        <p id="run-mode-description">
          This choice is locked until the local controller restarts. Refreshing the browser keeps the selected mode.
        </p>
        <div className="run-mode-options">
          <button
            type="button"
            className="run-mode-option"
            disabled={props.selecting}
            onClick={() => props.onSelect("straight-through")}
          >
            <Play aria-hidden="true" />
            <span>
              <strong>Straight-through</strong>
              <small>
                Automatically continues verified in-workspace work. Network, outside-workspace, command escalation, and ambiguous requests still require you.
              </small>
            </span>
          </button>
          <button
            type="button"
            className="run-mode-option"
            disabled={props.selecting}
            onClick={() => props.onSelect("approval-driven")}
          >
            <Shield aria-hidden="true" />
            <span>
              <strong>Approval driven</strong>
              <small>Pauses for every approval request, preserving the current behavior.</small>
            </span>
          </button>
          <button
            type="button"
            className="run-mode-option run-mode-option-warning"
            disabled={props.selecting}
            onClick={() => props.onSelect("super-straight-through")}
          >
            <AlertTriangle aria-hidden="true" />
            <span>
              <strong>Super-straight-through</strong>
              <small>
                Enables workspace-write and automatically approves verified workspace writes. Broader or unverified access asks for your approval.
              </small>
            </span>
          </button>
        </div>
        {props.selecting ? (
          <div className="run-mode-progress">
            <Loader2 aria-hidden="true" className="spin" />
            Locking run mode…
          </div>
        ) : null}
        {props.error ? <div className="run-mode-error">{props.error}</div> : null}
      </section>
    </div>
  );
}

function ConversationView(props: {
  interactiveAvailable: boolean;
  messages: ConversationMessage[];
  activities: ActivityItem[];
  approvals: ApprovalRequestView[];
  pendingApproval: ApprovalRequestView | undefined;
  pendingUserInputRequests: UserInputRequestView[];
  prompt: string;
  steerPrompt: string;
  turnStatus: TurnStatus;
  historyLoad: HistoryLoadState | null;
  canSend: boolean;
  onPromptChange: (value: string) => void;
  onSteerChange: (value: string) => void;
  onSend: () => void;
  onSteer: () => void;
  onInterrupt: () => void;
  onDecision: (approval: ApprovalRequestView, decision: "approve" | "reject" | "cancel") => void;
  onUserInput: (request: UserInputRequestView, answers: UserInputAnswers) => boolean;
  onRetryHistory: () => void;
  onDismissHistory: () => void;
}) {
  const latestUser = useMemo(
    () => [...props.messages].reverse().find((message) => message.role === "user"),
    [props.messages]
  );
  const latestAssistant = useMemo(
    () => [...props.messages].reverse().find((message) => message.role === "assistant"),
    [props.messages]
  );
  const hasAssistantText = Boolean(latestAssistant?.text.trim());
  const waitingForQuestions = props.pendingUserInputRequests.length > 0;
  const pendingQuestionKey = JSON.stringify(props.pendingUserInputRequests.map((request) => request.id));

  return (
    <div className={`conversation-layout turn-${props.turnStatus}${waitingForQuestions ? " has-pending-questions" : ""}`}>
      <section className="answer-stage" aria-label="Codex response">
        {props.historyLoad ? (
          <div
            className={`history-load-banner history-load-${props.historyLoad.status}`}
            role={props.historyLoad.status === "failed" ? "alert" : "status"}
          >
            {props.historyLoad.status === "loading" ? (
              <Loader2 aria-hidden="true" className="spin" />
            ) : (
              <AlertTriangle aria-hidden="true" />
            )}
            <div>
              <strong>
                {props.historyLoad.status === "loading"
                  ? `Loading ${props.historyLoad.title}…`
                  : `Could not load ${props.historyLoad.title}`}
              </strong>
              <span>
                {props.historyLoad.status === "loading"
                  ? "The current conversation will remain visible until loading finishes."
                  : (props.historyLoad.message ?? "The conversation could not be read.")}
              </span>
            </div>
            {props.historyLoad.status === "failed" ? (
              <div className="history-load-actions">
                <button type="button" onClick={props.onRetryHistory}>Retry</button>
                <button type="button" onClick={props.onDismissHistory}>Dismiss</button>
              </div>
            ) : null}
          </div>
        ) : null}
        <TurnStatusBanner status={props.turnStatus} hasAssistantText={hasAssistantText} />
        {latestUser && !waitingForQuestions ? (
          <article className="message message-user last-instruction">
            <div className="message-role">Instruction</div>
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{latestUser.text}</ReactMarkdown>
          </article>
        ) : null}
        {props.pendingApproval ? (
          <ApprovalCard approval={props.pendingApproval} onDecision={props.onDecision} />
        ) : null}
        {props.pendingUserInputRequests.map((request) => (
          <UserInputCard key={request.id} request={request} onSubmit={props.onUserInput} />
        ))}
        {!waitingForQuestions ? <article className="final-response-panel message-assistant">
          <div className="final-response-header">
            <div>
              <span>{finalResponseLabel(props.turnStatus, hasAssistantText)}</span>
              <strong>{finalResponseTitle(props.turnStatus, hasAssistantText)}</strong>
            </div>
            {props.turnStatus === "running" ? <Loader2 aria-hidden="true" className="spin" /> : null}
          </div>
          <div className="final-response-body">
            {hasAssistantText && latestAssistant ? (
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{latestAssistant.text}</ReactMarkdown>
            ) : (
              <p className="muted">{emptyResponseText(props.turnStatus)}</p>
            )}
          </div>
        </article> : null}
      </section>
      <section className={`composer ${props.turnStatus === "completed" ? "composer-compact" : ""}`}>
        <span className="muted">Interactive questions enabled · planning and implementation</span>
        {!props.interactiveAvailable ? <p role="alert">Interactive implementation is unavailable. Check the Codex connection and installed CLI support before sending a request.</p> : null}
        {waitingForQuestions ? <button type="button" className="danger" onClick={props.onInterrupt}>
          <PauseCircle aria-hidden="true" /> Stop
        </button> : null}
        {isTurnActive(props.turnStatus) && !waitingForQuestions ? (
          <div className="steer-row">
            <textarea
              value={props.steerPrompt}
              onChange={(event) => props.onSteerChange(event.target.value)}
              placeholder="Steer active turn"
            />
            <button type="button" className="icon-button" title="Send steering instruction" onClick={props.onSteer}>
              <RefreshCw aria-hidden="true" />
            </button>
            <button type="button" className="icon-button danger" title="Interrupt turn" onClick={props.onInterrupt}>
              <PauseCircle aria-hidden="true" />
            </button>
          </div>
        ) : null}
        {!waitingForQuestions ? <div className="prompt-row">
          <textarea
            value={props.prompt}
            onChange={(event) => props.onPromptChange(event.target.value)}
            placeholder="Send instructions to Codex"
          />
          <button type="button" className="send-button" disabled={!props.canSend || props.prompt.trim().length === 0} onClick={props.onSend}>
            {props.turnStatus === "running" ? <Loader2 aria-hidden="true" className="spin" /> : <Send aria-hidden="true" />}
            Send
          </button>
        </div> : null}
      </section>
      <ActivityDrawer activities={props.activities} approvals={props.approvals} turnStatus={props.turnStatus}
        pendingQuestionKey={pendingQuestionKey} waitingForQuestions={waitingForQuestions} />
    </div>
  );
}

function TurnStatusBanner(props: { status: TurnStatus; hasAssistantText: boolean }) {
  const statusCopy = statusBannerCopy(props.status, props.hasAssistantText);
  return (
    <div className={`turn-status-banner turn-status-${props.status}`}>
      <div>
        <span>{statusCopy.kicker}</span>
        <strong>{statusCopy.title}</strong>
      </div>
      <p>{statusCopy.detail}</p>
    </div>
  );
}

function statusBannerCopy(status: TurnStatus, hasAssistantText: boolean): { kicker: string; title: string; detail: string } {
  if (status === "running") {
    return {
      kicker: "Running",
      title: "Codex is working",
      detail: hasAssistantText ? "The response below is still streaming." : "Waiting for the first assistant output."
    };
  }
  if (status === "waiting-for-approval") {
    return {
      kicker: "Action needed",
      title: "Waiting for approval",
      detail: "Review the approval request before Codex can continue."
    };
  }
  if (status === "waiting-for-input") {
    return {
      kicker: "Answer needed",
      title: "Codex needs your input",
      detail: "Choose one option for each question before Codex can continue."
    };
  }
  if (status === "completed") {
    return {
      kicker: "Done",
      title: "Completed",
      detail: hasAssistantText ? "The final response is ready." : "Codex finished without returning assistant text."
    };
  }
  if (status === "failed") {
    return {
      kicker: "Stopped",
      title: "Failed",
      detail: "Check Activity for the failing step."
    };
  }
  if (status === "interrupted") {
    return {
      kicker: "Stopped",
      title: "Interrupted",
      detail: "The turn was interrupted before completion."
    };
  }
  return {
    kicker: "Ready",
    title: "No active turn",
    detail: "Send an instruction when you are ready to start."
  };
}

function finalResponseLabel(status: TurnStatus, hasAssistantText: boolean): string {
  if (status === "completed") {
    return "Final response";
  }
  if (status === "running" || status === "waiting-for-approval" || status === "waiting-for-input") {
    return hasAssistantText ? "Response in progress" : "Response";
  }
  return "Assistant response";
}

function finalResponseTitle(status: TurnStatus, hasAssistantText: boolean): string {
  if (status === "completed") {
    return hasAssistantText ? "Ready to read" : "No response text";
  }
  if (status === "running") {
    return hasAssistantText ? "Streaming now" : "Waiting for output";
  }
  if (status === "waiting-for-approval") {
    return "Paused for approval";
  }
  if (status === "waiting-for-input") {
    return "Paused for your answers";
  }
  return hasAssistantText ? "Latest answer" : "Nothing yet";
}

function emptyResponseText(status: TurnStatus): string {
  if (status === "running") {
    return "Codex has not returned assistant text yet.";
  }
  if (status === "completed") {
    return "No final response text was returned.";
  }
  return "No assistant response in this conversation yet.";
}

type UserInputSelection =
  | { kind: "option"; value: string }
  | { kind: "other" };

function UserInputCard(props: {
  request: UserInputRequestView;
  onSubmit: (request: UserInputRequestView, answers: UserInputAnswers) => boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.scrollIntoView({ block: "nearest" });
  }, [props.request.id]);
  const [selections, setSelections] = useState<Record<string, UserInputSelection | undefined>>({});
  const [customAnswers, setCustomAnswers] = useState<Record<string, string | undefined>>({});
  const [submitting, setSubmitting] = useState(false);
  const [now, setNow] = useState(Date.now());
  const deadline = props.request.autoResolutionMs === undefined
    ? undefined
    : props.request.createdAt + props.request.autoResolutionMs;

  useEffect(() => {
    if (deadline === undefined) {
      return undefined;
    }
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [deadline]);

  const canSubmit = props.request.questions.every((question) => {
    const selection = selections[question.id];
    return selection?.kind === "option" ||
      (selection?.kind === "other" && Boolean(customAnswers[question.id]?.trim()));
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || submitting) {
      return;
    }
    const answers: UserInputAnswers = {};
    for (const question of props.request.questions) {
      const selection = selections[question.id];
      let value: string | undefined;
      switch (selection?.kind) {
        case "option":
          value = selection.value;
          break;
        case "other":
          value = question.isOther ? customAnswers[question.id]?.trim() : undefined;
          break;
        default:
          return;
      }
      if (!value) {
        return;
      }
      answers[question.id] = { answers: [value] };
    }
    if (props.onSubmit(props.request, answers)) {
      setSubmitting(true);
    }
  }

  return (
    <article className="user-input-card">
      <div className="user-input-heading">
        <div>
          <span>Action needed</span>
          <h2 ref={headingRef} tabIndex={-1} id={`user-input-title-${props.request.id}`}>Codex needs your input</h2>
        </div>
        {deadline !== undefined ? (
          <small className="user-input-deadline">
            {deadline > now
              ? `Suggested response window: ${formatRemainingTime(deadline - now)}`
              : "Suggested response window elapsed. No answer was sent automatically."}
          </small>
        ) : null}
      </div>
      <form aria-labelledby={`user-input-title-${props.request.id}`} onSubmit={submit}>
        {props.request.questions.map((question, questionIndex) => {
          const selection = selections[question.id];
          return (
            <fieldset key={question.id} className="user-input-question">
              <span className="user-input-header">{question.header}</span>
              <legend>{question.question}</legend>
              <div className="user-input-options">
                {question.options.map((option, optionIndex) => {
                  const optionId = `user-input-${props.request.id}-${questionIndex}-${optionIndex}`;
                  return (
                    <label className="user-input-option" htmlFor={optionId} key={option.label}>
                      <input
                        id={optionId}
                        type="radio"
                        name={`user-input-${props.request.id}-${question.id}`}
                        checked={selection?.kind === "option" && selection.value === option.label}
                        disabled={submitting}
                        onChange={() =>
                          setSelections((current) => ({
                            ...current,
                            [question.id]: { kind: "option", value: option.label }
                          }))
                        }
                      />
                      <span>
                        <strong>{option.label}</strong>
                        {option.description ? <small>{option.description}</small> : null}
                      </span>
                    </label>
                  );
                })}
                {question.isOther ? (
                  <div className="user-input-other">
                    <label className="user-input-option" htmlFor={`user-input-other-${props.request.id}-${questionIndex}`}>
                      <input
                        id={`user-input-other-${props.request.id}-${questionIndex}`}
                        type="radio"
                        name={`user-input-${props.request.id}-${question.id}`}
                        checked={selection?.kind === "other"}
                        disabled={submitting}
                        onChange={() =>
                          setSelections((current) => ({
                            ...current,
                            [question.id]: { kind: "other" }
                          }))
                        }
                      />
                      <span>
                        <strong>Other</strong>
                        <small>Enter a custom answer.</small>
                      </span>
                    </label>
                  </div>
                ) : null}
              </div>
              {question.isOther && selection?.kind === "other" ? (
                <CustomAnswerField
                  id={`custom-answer-${props.request.id}-${questionIndex}`}
                  header={question.header}
                  secret={question.isSecret}
                  value={customAnswers[question.id] ?? ""}
                  disabled={submitting}
                  onChange={(value) => setCustomAnswers((current) => ({ ...current, [question.id]: value }))}
                />
              ) : null}
            </fieldset>
          );
        })}
        <div className="user-input-actions">
          {!canSubmit ? <p className="muted" role="status">Answer every question. For Other, enter your answer in the field above.</p> : null}
          <button type="submit" disabled={!canSubmit || submitting}>
            {submitting ? <Loader2 aria-hidden="true" className="spin" /> : <Check aria-hidden="true" />}
            {submitting ? "Submitting…" : "Submit answers"}
          </button>
        </div>
      </form>
    </article>
  );
}

function CustomAnswerField(props: {
  id: string;
  header: string;
  secret: boolean;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const fieldRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  useEffect(() => {
    fieldRef.current?.focus({ preventScroll: true });
    fieldRef.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const attributes = {
    id: props.id,
    className: "user-input-custom",
    "aria-label": `${props.header} custom answer`,
    "aria-describedby": `${props.id}-help`,
    autoComplete: "off",
    placeholder: props.secret ? "Enter your private answer" : "Describe your answer in your own words…",
    value: props.value,
    disabled: props.disabled
  };
  return <div className="custom-answer-field">
    <label htmlFor={props.id}>Your answer</label>
    {props.secret ? (
      <input {...attributes} type="password" ref={(node) => { fieldRef.current = node; }}
        onChange={(event) => props.onChange(event.currentTarget.value)} />
    ) : (
      <textarea {...attributes} rows={4} ref={(node) => { fieldRef.current = node; }}
        onChange={(event) => props.onChange(event.currentTarget.value)} />
    )}
    <small id={`${props.id}-help`} className="muted">Enter a non-empty answer here, then complete any remaining questions to submit.</small>
  </div>;
}

function formatRemainingTime(milliseconds: number): string {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1_000));
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return remainingSeconds > 0 ? `${minutes}m ${remainingSeconds}s` : `${minutes}m`;
}

function ApprovalCard(props: {
  approval: ApprovalRequestView;
  onDecision: (approval: ApprovalRequestView, decision: "approve" | "reject" | "cancel") => void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
    cardRef.current?.scrollIntoView({ block: "nearest" });
  }, [props.approval.id]);
  return (
    <article ref={cardRef} className="approval-card" tabIndex={-1} aria-label="Approval required">
      <div>
        <h2>{props.approval.title}</h2>
        <p>{props.approval.action}</p>
        {props.approval.target ? <code>{props.approval.target}</code> : null}
        {props.approval.reason ? <small>{props.approval.reason}</small> : null}
      </div>
      <div className="approval-actions">
        <button type="button" onClick={() => props.onDecision(props.approval, "approve")}>
          <Check aria-hidden="true" />
          Approve
        </button>
        <button type="button" className="danger" onClick={() => props.onDecision(props.approval, "reject")}>
          <X aria-hidden="true" />
          Reject
        </button>
      </div>
    </article>
  );
}

function ActivityDrawer(props: { activities: ActivityItem[]; approvals: ApprovalRequestView[]; turnStatus: TurnStatus; pendingQuestionKey: string; waitingForQuestions: boolean }) {
  const drawerRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (drawerRef.current) drawerRef.current.open = !props.waitingForQuestions && isTurnActive(props.turnStatus);
  }, [props.turnStatus, props.pendingQuestionKey, props.waitingForQuestions]);
  const visibleItems = useMemo(
    () => props.activities.filter((item) => !isReasoningActivity(item)).slice(-30).reverse(),
    [props.activities]
  );
  const reasoningCount = props.activities.filter(isReasoningActivity).length;
  const runningCount =
    props.activities.filter((item) => item.status === "running" || item.status === "waiting").length +
    props.approvals.filter((approval) => approval.status === "pending").length;
  const activityLabel = runningCount > 0
    ? `${runningCount} active step${runningCount === 1 ? "" : "s"}`
    : `${props.activities.length + props.approvals.length} recorded step${props.activities.length + props.approvals.length === 1 ? "" : "s"}`;
  return (
    <details ref={drawerRef} className="activity-drawer">
      <summary className="activity-summary">
        <div>
          <h2>Activity</h2>
          <span>{activityLabel}</span>
        </div>
        {reasoningCount > 0 ? <small>{reasoningCount} internal update{reasoningCount === 1 ? "" : "s"} hidden</small> : null}
      </summary>
      <div className="activity-list">
        {visibleItems.length === 0 && props.approvals.length === 0 ? <p className="muted">No activity for this turn.</p> : null}
        {visibleItems.map((item) => (
          <details key={item.id} className="activity-item">
            <summary>
              <span>{item.kind}</span>
              <strong title={item.title}>{compactActivityTitle(item.title)}</strong>
              <StatusPill tone={item.status === "failed" || item.status === "rejected" ? "danger" : item.status === "running" ? "active" : "neutral"}>
                {item.status}
              </StatusPill>
            </summary>
            {item.cwd ? <code>{item.cwd}</code> : null}
            {item.detail ? <pre>{item.detail}</pre> : null}
            {item.output ? <pre>{item.output}</pre> : null}
          </details>
        ))}
        {props.approvals.map((approval) => (
          <div key={approval.id} className="activity-item approval-history">
            <span>{approval.kind}</span>
            <strong>{approval.action}</strong>
            <StatusPill tone={approval.status === "approved" ? "good" : approval.status === "pending" ? "warning" : "danger"}>
              {approval.status}
            </StatusPill>
          </div>
        ))}
      </div>
    </details>
  );
}

function isReasoningActivity(item: ActivityItem): boolean {
  return item.title.toLowerCase() === "reasoning";
}

function compactActivityTitle(value: string): string {
  const compact = value.trim().replace(/\s+/g, " ");
  return compact.length > 110 ? `${compact.slice(0, 107)}...` : compact;
}

function ModelPicker(props: {
  models: ModelOption[];
  selectedModel: string | null;
  loading: boolean;
  error: string | null;
  onChange: (selectedModel: string | null) => void;
}) {
  const selectedModelIsListed = props.models.some((model) => model.value === props.selectedModel);
  return (
    <label className="model-picker" title={props.error ?? undefined}>
      <span>Model</span>
      <select
        aria-label="Model"
        value={props.selectedModel ?? ""}
        onChange={(event) => props.onChange(event.currentTarget.value || null)}
        disabled={props.loading && props.models.length === 0}
      >
        <option value="">{props.loading && props.models.length === 0 ? "Loading models..." : "Use Codex default"}</option>
        {props.selectedModel && !selectedModelIsListed ? (
          <option value={props.selectedModel}>{props.selectedModel}</option>
        ) : null}
        {props.models.map((model) => (
          <option key={model.id || model.value} value={model.value}>
            {model.displayName}{model.isDefault ? " · default" : ""}
          </option>
        ))}
      </select>
      {props.error ? <small>Model list unavailable</small> : null}
    </label>
  );
}

function TemplatesView(props: {
  templates: PromptTemplate[];
  workspaceName: string;
  onUse: (template: PromptTemplate) => void;
}) {
  return (
    <section className="template-grid">
      {props.templates.map((template) => (
        <article key={template.id} className="template-card">
          <h2>{template.name}</h2>
          <p>{template.description}</p>
          <button type="button" onClick={() => props.onUse(template)} disabled={!props.workspaceName}>
            Use
          </button>
        </article>
      ))}
    </section>
  );
}

function SettingsView(props: {
  permissionMode: PermissionMode;
  permissionModeLocked: boolean;
  runMode: RunMode | null;
  onPermissionMode: (mode: PermissionMode) => void;
  theme: "system" | "light" | "dark";
  onTheme: (theme: "system" | "light" | "dark") => void;
  models: ModelOption[];
  selectedModel: string | null;
  modelsLoading: boolean;
  modelError: string | null;
  onModelChange: (selectedModel: string | null) => void;
}) {
  return (
    <section className="settings-grid">
      <div className="setting-row">
        <h2>Run mode</h2>
        <StatusPill tone={props.runMode ? runModeTone(props.runMode) : "warning"}>
          {props.runMode ? runModeLabel(props.runMode) : "Not selected"}
        </StatusPill>
        <p className="muted">Locked until the local controller restarts.</p>
      </div>
      <div className="setting-row">
        <h2>Model</h2>
        <ModelPicker
          models={props.models}
          selectedModel={props.selectedModel}
          loading={props.modelsLoading}
          error={props.modelError}
          onChange={props.onModelChange}
        />
      </div>
      <div className="setting-row">
        <h2>Permissions</h2>
        <div className="segmented">
          <button type="button" disabled={props.permissionModeLocked} className={props.permissionMode === "workspace-write" ? "selected" : ""} onClick={() => props.onPermissionMode("workspace-write")}>
            workspace-write
          </button>
          <button type="button" disabled={props.permissionModeLocked} className={props.permissionMode === "read-only" ? "selected" : ""} onClick={() => props.onPermissionMode("read-only")}>
            read-only
          </button>
        </div>
        {props.permissionModeLocked ? (
          <p className="muted">Super-straight-through locks workspace-write for this controller launch without changing your saved preference.</p>
        ) : null}
      </div>
      <div className="setting-row">
        <h2>Theme</h2>
        <div className="segmented">
          <button type="button" className={props.theme === "system" ? "selected" : ""} onClick={() => props.onTheme("system")}>
            <Square aria-hidden="true" />
            System
          </button>
          <button type="button" className={props.theme === "light" ? "selected" : ""} onClick={() => props.onTheme("light")}>
            <Sun aria-hidden="true" />
            Light
          </button>
          <button type="button" className={props.theme === "dark" ? "selected" : ""} onClick={() => props.onTheme("dark")}>
            <Moon aria-hidden="true" />
            Dark
          </button>
        </div>
      </div>
    </section>
  );
}

function DiagnosticsView(props: { diagnostics: DiagnosticsEntry[]; bootstrap: BootstrapPayload | null }) {
  return (
    <section className="diagnostics">
      <div className="diagnostic-summary">
        <div>
          <span>Version</span>
          <strong>{props.bootstrap?.appVersion ?? "unknown"}</strong>
        </div>
        <div>
          <span>Codex</span>
          <strong>{props.bootstrap?.codexVersion ?? "missing"}</strong>
        </div>
        <div>
          <span>Controller</span>
          <strong>{props.bootstrap?.controllerHost ?? "unknown"}</strong>
        </div>
      </div>
      {props.diagnostics.map((entry) => (
        <article key={entry.id} className={`diagnostic diagnostic-${entry.level}`}>
          <strong>{entry.message}</strong>
          {entry.detail ? <pre>{entry.detail}</pre> : null}
        </article>
      ))}
    </section>
  );
}

function reduceEvent(state: AppState, event: ControllerEvent): AppState {
  if (event.type === "connection") {
    return state.bootstrap
      ? {
          ...state,
          bootstrap: { ...state.bootstrap, codexConnectionState: event.state }
        }
      : state;
  }
  if (event.type === "thread_started") {
    return {
      ...state,
      activeThreadId: event.conversation.id,
      conversations: upsertConversation(state.conversations, event.conversation)
    };
  }
  if (event.type === "conversation_loaded") {
    return {
      ...state,
      activeWorkspace: event.history.workspaceSet?.primary ?? state.activeWorkspace,
      linkedWorkspaces: event.history.workspaceSet?.linked ?? state.linkedWorkspaces,
      workspaceInput: event.history.workspaceSet?.primary.path ?? state.workspaceInput,
      activeThreadId: event.history.threadId,
      activeTurnId: event.history.turnId ?? null,
      turnStatus: event.history.turnStatus,
      messages: event.history.messages,
      activities: event.history.activities,
      approvals: [],
      userInputRequests: [],
      changedFiles: [],
      unifiedDiff: ""
    };
  }
  if (event.type === "history_loaded") {
    if (
      state.historyLoad?.requestId !== event.requestId ||
      state.historyLoad.threadId !== event.history.threadId
    ) {
      return state;
    }
    return {
      ...state,
      historyLoad: null,
      error: null,
      activeWorkspace: event.history.workspaceSet?.primary ?? state.activeWorkspace,
      linkedWorkspaces: event.history.workspaceSet?.linked ?? [],
      workspaceInput: event.history.workspaceSet?.primary.path ?? state.workspaceInput,
      activeThreadId: event.history.threadId,
      activeTurnId: event.history.turnId ?? null,
      turnStatus: event.history.turnStatus,
      messages: event.history.messages,
      activities: event.history.activities,
      approvals: [],
      userInputRequests: [],
      changedFiles: [],
      unifiedDiff: ""
    };
  }
  if (event.type === "history_load_failed") {
    if (
      state.historyLoad?.requestId !== event.requestId ||
      state.historyLoad.threadId !== event.threadId
    ) {
      return state;
    }
    return {
      ...state,
      historyLoad: {
        ...state.historyLoad,
        status: "failed",
        message: event.message
      }
    };
  }
  if (event.type === "turn_state") {
    return {
      ...state,
      activeThreadId: event.threadId ?? state.activeThreadId,
      activeTurnId: event.turnId ?? state.activeTurnId,
      turnStatus: event.status,
      error: event.status === "failed" && event.detail ? event.detail : state.error
    };
  }
  if (event.type === "message") {
    return { ...state, messages: upsertMessage(state.messages, event.message) };
  }
  if (event.type === "message_delta") {
    return { ...state, messages: appendMessageDelta(state.messages, event.id, event.delta) };
  }
  if (event.type === "activity") {
    return { ...state, activities: upsertActivity(state.activities, event.item) };
  }
  if (event.type === "activity_output") {
    return { ...state, activities: appendActivityOutput(state.activities, event.id, event.delta) };
  }
  if (event.type === "approval_requested") {
    return {
      ...state,
      turnStatus: "waiting-for-approval",
      approvals: upsertApproval(state.approvals, event.approval)
    };
  }
  if (event.type === "approval_resolved") {
    return {
      ...state,
      approvals: state.approvals.map((approval) =>
        approval.id === event.approvalId ? { ...approval, status: event.status } : approval
      )
    };
  }
  if (event.type === "user_input_requested") {
    return {
      ...state,
      turnStatus: "waiting-for-input",
      userInputRequests: upsertUserInputRequest(state.userInputRequests, event.request)
    };
  }
  if (event.type === "user_input_resolved") {
    return {
      ...state,
      userInputRequests: state.userInputRequests.map((request) =>
        request.id === event.requestId ? { ...request, status: event.status } : request
      )
    };
  }
  if (event.type === "diff_updated") {
    return { ...state, unifiedDiff: event.diff.unifiedDiff, changedFiles: event.diff.files };
  }
  if (event.type === "changed_files") {
    return {
      ...state,
      changedFiles: event.files,
      unifiedDiff: event.unifiedDiff ?? state.unifiedDiff
    };
  }
  if (event.type === "diagnostic") {
    return { ...state, diagnostics: [...state.diagnostics, event.entry].slice(-100) };
  }
  return state;
}

function upsertConversation(conversations: ConversationSummary[], next: ConversationSummary): ConversationSummary[] {
  return [next, ...conversations.filter((conversation) => conversation.id !== next.id)];
}

function upsertWorkspace(workspaces: WorkspaceInfo[], next: WorkspaceInfo): WorkspaceInfo[] {
  return [next, ...workspaces.filter((workspace) => workspace.path !== next.path)].slice(0, 20);
}

function upsertMessage(messages: ConversationMessage[], next: ConversationMessage): ConversationMessage[] {
  const index = messages.findIndex((message) => message.id === next.id);
  if (index < 0) {
    if (next.role === "user") {
      const optimisticIndex = messages.findIndex(
        (message) =>
          message.id.startsWith("local-") &&
          message.role === "user" &&
          normalizeMessageText(message.text) === normalizeMessageText(next.text)
      );
      if (optimisticIndex >= 0) {
        const copy = [...messages];
        copy[optimisticIndex] = next;
        return copy;
      }
    }
    return [...messages, next];
  }
  const copy = [...messages];
  copy[index] = next;
  return copy;
}

function normalizeMessageText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function appendMessageDelta(messages: ConversationMessage[], id: string, delta: string): ConversationMessage[] {
  const index = messages.findIndex((message) => message.id === id);
  if (index < 0) {
    return [...messages, { id, role: "assistant", text: delta, createdAt: Date.now(), streaming: true }];
  }
  return messages.map((message) =>
    message.id === id ? { ...message, text: `${message.text}${delta}`, streaming: true } : message
  );
}

function upsertActivity(activities: ActivityItem[], next: ActivityItem): ActivityItem[] {
  const index = activities.findIndex((activity) => activity.id === next.id);
  if (index < 0) {
    return [...activities, next];
  }
  const copy = [...activities];
  copy[index] = { ...copy[index], ...next, output: next.output ?? copy[index]?.output };
  return copy;
}

function appendActivityOutput(activities: ActivityItem[], id: string, delta: string): ActivityItem[] {
  return activities.map((activity) =>
    activity.id === id ? { ...activity, output: `${activity.output ?? ""}${delta}` } : activity
  );
}

function upsertApproval(approvals: ApprovalRequestView[], next: ApprovalRequestView): ApprovalRequestView[] {
  const index = approvals.findIndex((approval) => approval.id === next.id);
  if (index < 0) {
    return [next, ...approvals];
  }
  const copy = [...approvals];
  copy[index] = next;
  return copy;
}

function upsertUserInputRequest(
  requests: UserInputRequestView[],
  next: UserInputRequestView
): UserInputRequestView[] {
  const index = requests.findIndex((request) => request.id === next.id);
  if (index < 0) {
    return [...requests, next];
  }
  const copy = [...requests];
  copy[index] = next;
  return copy;
}

async function awaitSafeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return response.statusText;
  }
}

function runModeLabel(runMode: RunMode): string {
  if (runMode === "super-straight-through") {
    return "Super-straight-through";
  }
  return runMode === "straight-through" ? "Straight-through" : "Approval driven";
}

function runModeTone(runMode: RunMode): "active" | "warning" {
  return runMode === "straight-through" ? "active" : "warning";
}

function effectivePermissionMode(
  runMode: RunMode | null,
  requestedMode: PermissionMode
): PermissionMode {
  return runMode === "super-straight-through" ? "workspace-write" : requestedMode;
}

function isTurnActive(status: TurnStatus): boolean {
  return status === "running" || status === "waiting-for-approval" || status === "waiting-for-input";
}

function workspaceSetDisplayName(
  primary: WorkspaceInfo | null,
  linked: WorkspaceInfo[]
): string {
  if (!primary) {
    return "";
  }
  return [primary.displayName, ...linked.map((workspace) => workspace.displayName)].join(", ");
}
