export type PermissionMode = "read-only" | "workspace-write";
export type CollaborationMode = "default" | "plan";

export type RunMode = "approval-driven" | "straight-through" | "super-straight-through";

export type CodexConnectionState =
  | "starting"
  | "initializing"
  | "ready"
  | "unavailable"
  | "crashed"
  | "auth-required";

export type TurnStatus =
  | "idle"
  | "running"
  | "waiting-for-approval"
  | "waiting-for-input"
  | "interrupted"
  | "failed"
  | "completed";

export type ThemePreference = "system" | "light" | "dark";

export interface WorkspaceInfo {
  path: string;
  displayName: string;
  isGitRepository: boolean;
  warning?: string | undefined;
}

export interface WorkspaceSet {
  primary: WorkspaceInfo;
  linked: WorkspaceInfo[];
}

export interface ConversationSummary {
  id: string;
  workspacePath: string;
  title: string;
  preview: string;
  updatedAt: number;
  archived: boolean;
}

export type MessageRole = "user" | "assistant" | "system";

export interface ConversationMessage {
  id: string;
  role: MessageRole;
  text: string;
  createdAt: number;
  streaming?: boolean | undefined;
}

export interface ConversationHistory {
  collaborationMode?: CollaborationMode;
  threadId: string;
  turnId?: string | undefined;
  turnStatus: TurnStatus;
  messages: ConversationMessage[];
  activities: ActivityItem[];
  workspaceSet?: WorkspaceSet | undefined;
}

export type ActivityKind =
  | "status"
  | "command"
  | "tool"
  | "file"
  | "approval"
  | "warning"
  | "error";

export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  title: string;
  status: "pending" | "running" | "waiting" | "completed" | "failed" | "rejected";
  detail?: string | undefined;
  cwd?: string | undefined;
  output?: string | undefined;
  startedAt?: number | undefined;
  completedAt?: number | undefined;
  durationMs?: number | undefined;
}

export type ChangedFileStatus = "created" | "modified" | "renamed" | "deleted";

export interface ChangedFile {
  workspacePath: string;
  path: string;
  previousPath?: string | undefined;
  status: ChangedFileStatus;
  additions?: number | undefined;
  deletions?: number | undefined;
}

export interface TurnDiff {
  turnId: string;
  unifiedDiff: string;
  files: ChangedFile[];
}

export type ApprovalKind = "command" | "file-change" | "permissions" | "tool" | "other";

export interface ApprovalRequestView {
  id: string;
  protocolRequestId: string | number;
  kind: ApprovalKind;
  threadId?: string | undefined;
  turnId?: string | undefined;
  itemId?: string | undefined;
  title: string;
  action: string;
  target?: string | undefined;
  reason?: string | undefined;
  scope?: string | undefined;
  status: "pending" | "approved" | "rejected" | "cancelled";
  raw: unknown;
  createdAt: number;
}

export interface UserInputOptionView {
  label: string;
  description: string;
}

export interface UserInputQuestionView {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  isSecret: boolean;
  options: UserInputOptionView[];
}

export interface UserInputRequestView {
  id: string;
  protocolRequestId: string | number;
  threadId: string;
  turnId: string;
  itemId: string;
  questions: UserInputQuestionView[];
  autoResolutionMs?: number | undefined;
  status: "pending" | "answered" | "dismissed";
  createdAt: number;
}

export type UserInputAnswers = Record<string, { answers: string[] }>;

export interface DiagnosticsEntry {
  id: string;
  level: "info" | "warning" | "error";
  message: string;
  detail?: string | undefined;
  createdAt: number;
}

export interface AppPreferences {
  theme: ThemePreference;
  permissionMode: PermissionMode;
  externalEditor: "code" | "default";
  developerMode: boolean;
  selectedModel: string | null;
}

export interface ModelOption {
  id: string;
  value: string;
  displayName: string;
  description: string;
  isDefault: boolean;
  hidden: boolean;
  supportsPersonality: boolean;
  supportedReasoningEfforts: string[];
}

export interface PromptTemplate {
  id: string;
  name: string;
  description: string;
  body: string;
  variables: string[];
  builtIn: boolean;
  updatedAt: number;
}

export interface BootstrapPayload {
  appVersion: string;
  controllerHost: string;
  codexVersion: string | null;
  codexConnectionState: CodexConnectionState;
  runMode: RunMode | null;
  recentWorkspaces: WorkspaceInfo[];
  preferences: AppPreferences;
  templates: PromptTemplate[];
  diagnostics: DiagnosticsEntry[];
}

export type ControllerEvent =
  | { type: "connection"; state: CodexConnectionState; detail?: string | undefined }
  | { type: "thread_started"; conversation: ConversationSummary }
  | { type: "conversation_loaded"; history: ConversationHistory }
  | { type: "history_loaded"; requestId: string; history: ConversationHistory }
  | { type: "history_load_failed"; requestId: string; threadId: string; message: string }
  | {
      type: "turn_state";
      threadId?: string | undefined;
      turnId?: string | undefined;
      status: TurnStatus;
      detail?: string | undefined;
    }
  | { type: "message"; message: ConversationMessage }
  | {
      type: "message_delta";
      id: string;
      threadId?: string | undefined;
      turnId?: string | undefined;
      delta: string;
    }
  | { type: "activity"; item: ActivityItem }
  | { type: "activity_output"; id: string; delta: string }
  | { type: "approval_requested"; approval: ApprovalRequestView }
  | { type: "approval_resolved"; approvalId: string; status: ApprovalRequestView["status"] }
  | { type: "user_input_requested"; request: UserInputRequestView }
  | {
      type: "user_input_resolved";
      requestId: string;
      status: UserInputRequestView["status"];
    }
  | { type: "diff_updated"; diff: TurnDiff }
  | { type: "changed_files"; turnId: string; files: ChangedFile[]; unifiedDiff?: string }
  | { type: "diagnostic"; entry: DiagnosticsEntry };

export type ClientCommand =
  | {
      type: "start_turn";
      collaborationMode?: CollaborationMode | undefined;
      primaryWorkspacePath: string;
      linkedWorkspacePaths: string[];
      threadId?: string | undefined;
      prompt: string;
      permissionMode: PermissionMode;
      selectedModel?: string | null | undefined;
    }
  | {
      type: "resume_thread";
      primaryWorkspacePath: string;
      linkedWorkspacePaths: string[];
      threadId: string;
      permissionMode: PermissionMode;
      selectedModel?: string | null | undefined;
    }
  | {
      type: "read_thread";
      requestId: string;
      primaryWorkspacePath: string;
      threadId: string;
    }
  | { type: "steer_turn"; threadId: string; turnId: string; prompt: string }
  | { type: "interrupt_turn"; threadId: string; turnId: string }
  | { type: "approval_decision"; approvalId: string; decision: "approve" | "reject" | "cancel" }
  | { type: "user_input_response"; requestId: string; answers: UserInputAnswers };

export interface RedactedDiagnosticReport {
  appVersion: string;
  codexVersion: string | null;
  connectionState: CodexConnectionState;
  workspacePath: string | null;
  diagnostics: DiagnosticsEntry[];
}
