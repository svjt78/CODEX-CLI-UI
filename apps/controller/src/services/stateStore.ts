import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type {
  AppPreferences,
  CollaborationMode,
  DiagnosticsEntry,
  PromptTemplate,
  WorkspaceInfo,
  WorkspaceSet
} from "@codex-local/shared";
import { starterTemplates } from "@codex-local/shared";

interface StoredState {
  recentWorkspaces: WorkspaceInfo[];
  preferences: AppPreferences;
  templates: PromptTemplate[];
  diagnostics: DiagnosticsEntry[];
  drafts: Record<string, string>;
  threadWorkspaceSets: Record<string, WorkspaceSet>;
  threadCollaborationModes: Record<string, CollaborationMode>;
}

type PreferencesPatch = {
  [K in keyof AppPreferences]?: AppPreferences[K] | undefined;
};

const defaultPreferences: AppPreferences = {
  theme: "system",
  permissionMode: "workspace-write",
  externalEditor: "code",
  developerMode: false,
  selectedModel: null
};

export class StateStore {
  readonly statePath: string;
  #state: StoredState | null = null;

  constructor(dataDir = defaultDataDir()) {
    this.statePath = join(dataDir, "state.json");
  }

  async load(): Promise<StoredState> {
    if (this.#state) {
      return this.#state;
    }

    try {
      const raw = await readFile(this.statePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredState>;
      this.#state = {
        recentWorkspaces: Array.isArray(parsed.recentWorkspaces) ? parsed.recentWorkspaces : [],
        preferences: { ...defaultPreferences, ...(parsed.preferences ?? {}) },
        templates: mergeTemplates(Array.isArray(parsed.templates) ? parsed.templates : []),
        diagnostics: Array.isArray(parsed.diagnostics) ? parsed.diagnostics.slice(-100) : [],
        drafts: parsed.drafts && typeof parsed.drafts === "object" ? parsed.drafts : {},
        threadWorkspaceSets: parseThreadWorkspaceSets(parsed.threadWorkspaceSets),
        threadCollaborationModes: Object.fromEntries(Object.entries(parsed.threadCollaborationModes ?? {}).filter(([, mode]) => mode === "default" || mode === "plan"))
      };
    } catch {
      this.#state = {
        recentWorkspaces: [],
        preferences: defaultPreferences,
        templates: starterTemplates,
        diagnostics: [],
        drafts: {},
        threadWorkspaceSets: {},
        threadCollaborationModes: {}
      };
    }

    return this.#state;
  }

  async save(): Promise<void> {
    const state = await this.load();
    await mkdir(dirname(this.statePath), { recursive: true });
    const tmp = `${this.statePath}.tmp`;
    await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    await rename(tmp, this.statePath);
  }

  async addRecentWorkspace(workspace: WorkspaceInfo): Promise<void> {
    const state = await this.load();
    state.recentWorkspaces = [
      workspace,
      ...state.recentWorkspaces.filter((item) => item.path !== workspace.path)
    ].slice(0, 20);
    await this.save();
  }

  async removeRecentWorkspace(path: string): Promise<void> {
    const state = await this.load();
    state.recentWorkspaces = state.recentWorkspaces.filter((item) => item.path !== path);
    await this.save();
  }

  async addDiagnostic(entry: DiagnosticsEntry): Promise<void> {
    const state = await this.load();
    state.diagnostics = [...state.diagnostics, entry].slice(-100);
    await this.save();
  }

  async getThreadWorkspaceSet(threadId: string): Promise<WorkspaceSet | null> {
    const state = await this.load();
    return state.threadWorkspaceSets[threadId] ?? null;
  }

  async getThreadCollaborationMode(threadId: string): Promise<CollaborationMode> {
    // Ignore legacy per-thread mode choices: this app now has one workflow.
    void threadId;
    return "default";
  }

  async setThreadCollaborationMode(threadId: string, mode: CollaborationMode): Promise<void> {
    (await this.load()).threadCollaborationModes[threadId] = mode;
    await this.save();
  }

  async setThreadWorkspaceSet(threadId: string, workspaceSet: WorkspaceSet): Promise<void> {
    const state = await this.load();
    const current = state.threadWorkspaceSets[threadId];
    if (current && current.primary.path !== workspaceSet.primary.path) {
      throw new Error("The primary workspace cannot change after a conversation is created.");
    }
    state.threadWorkspaceSets[threadId] = workspaceSet;
    await this.save();
  }

  async updatePreferences(preferences: PreferencesPatch): Promise<AppPreferences> {
    const state = await this.load();
    const next: AppPreferences = { ...state.preferences };
    if (preferences.theme !== undefined) {
      next.theme = preferences.theme;
    }
    if (preferences.permissionMode !== undefined) {
      next.permissionMode = preferences.permissionMode;
    }
    if (preferences.externalEditor !== undefined) {
      next.externalEditor = preferences.externalEditor;
    }
    if (preferences.developerMode !== undefined) {
      next.developerMode = preferences.developerMode;
    }
    if (preferences.selectedModel !== undefined) {
      const selectedModel = preferences.selectedModel?.trim();
      next.selectedModel = selectedModel && selectedModel.length > 0 ? selectedModel : null;
    }
    state.preferences = next;
    await this.save();
    return state.preferences;
  }
}

export function defaultDataDir(): string {
  const override = process.env.CODEX_LOCAL_WORKSPACE_DATA_DIR;
  if (override && override.length > 0) {
    return override;
  }
  return join(homedir(), "Library", "Application Support", "Codex Local Workspace");
}

function mergeTemplates(stored: PromptTemplate[]): PromptTemplate[] {
  const byId = new Map<string, PromptTemplate>();
  for (const template of starterTemplates) {
    byId.set(template.id, template);
  }
  for (const template of stored) {
    byId.set(template.id, template);
  }
  return [...byId.values()];
}

function parseThreadWorkspaceSets(value: unknown): Record<string, WorkspaceSet> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const parsed: Record<string, WorkspaceSet> = {};
  for (const [threadId, candidate] of Object.entries(value)) {
    if (isWorkspaceSet(candidate)) {
      parsed[threadId] = candidate;
    }
  }
  return parsed;
}

function isWorkspaceSet(value: unknown): value is WorkspaceSet {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Partial<WorkspaceSet>;
  return isWorkspaceInfo(candidate.primary) &&
    Array.isArray(candidate.linked) &&
    candidate.linked.every(isWorkspaceInfo);
}

function isWorkspaceInfo(value: unknown): value is WorkspaceInfo {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Partial<WorkspaceInfo>;
  return typeof candidate.path === "string" &&
    typeof candidate.displayName === "string" &&
    typeof candidate.isGitRepository === "boolean";
}
