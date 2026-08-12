import { execFile } from "node:child_process";
import { access, realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import type { WorkspaceInfo, WorkspaceSet } from "@codex-local/shared";

const execFileAsync = promisify(execFile);

const SKIP_OPEN_ERROR =
  "The selected path is outside the active workspace. Choose the workspace explicitly before opening files from it.";

export const MAX_CONVERSATION_WORKSPACES = 10;

export class WorkspaceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceValidationError";
  }
}

export async function validateWorkspace(inputPath: string): Promise<WorkspaceInfo> {
  const canonicalPath = await canonicalDirectory(inputPath);
  const git = await isGitRepository(canonicalPath);
  const info: WorkspaceInfo = {
    path: canonicalPath,
    displayName: basename(canonicalPath) || canonicalPath,
    isGitRepository: git
  };
  if (!git) {
    return {
      ...info,
      warning: "This folder is not a Git repository. Diffs will use workspace snapshots."
    };
  }
  return info;
}

export async function validateWorkspaceSet(
  primaryWorkspacePath: string,
  linkedWorkspacePaths: string[]
): Promise<WorkspaceSet> {
  if (1 + linkedWorkspacePaths.length > MAX_CONVERSATION_WORKSPACES) {
    throw new WorkspaceValidationError(
      `A conversation can use at most ${MAX_CONVERSATION_WORKSPACES} workspaces.`
    );
  }

  const [primary, ...linked] = await Promise.all(
    [primaryWorkspacePath, ...linkedWorkspacePaths].map(validateWorkspace)
  );
  if (!primary) {
    throw new WorkspaceValidationError("Choose a primary workspace.");
  }

  const roots = [primary, ...linked];
  const seen = new Set<string>();
  for (const workspace of roots) {
    if (seen.has(workspace.path)) {
      throw new WorkspaceValidationError(
        `Workspace ${workspace.path} is already part of this conversation.`
      );
    }
    seen.add(workspace.path);
  }

  for (let leftIndex = 0; leftIndex < roots.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < roots.length; rightIndex += 1) {
      const left = roots[leftIndex];
      const right = roots[rightIndex];
      if (left && right && (containsPath(left.path, right.path) || containsPath(right.path, left.path))) {
        throw new WorkspaceValidationError(
          `Workspace roots cannot overlap: ${left.path} and ${right.path}.`
        );
      }
    }
  }

  return { primary, linked };
}

export async function canonicalDirectory(inputPath: string): Promise<string> {
  if (!inputPath || inputPath.trim().length === 0) {
    throw new WorkspaceValidationError("Enter a workspace folder path.");
  }
  const resolved = resolve(inputPath);
  const canonical = await realpath(resolved);
  const stats = await stat(canonical);
  if (!stats.isDirectory()) {
    throw new WorkspaceValidationError("The selected path is not a folder.");
  }
  return canonical;
}

export async function resolveExistingPathInWorkspace(
  workspacePath: string,
  requestedPath: string
): Promise<string> {
  const workspace = await canonicalDirectory(workspacePath);
  const candidate = isAbsolute(requestedPath)
    ? resolve(requestedPath)
    : resolve(join(workspace, requestedPath));
  const canonical = await realpath(candidate);
  assertContained(workspace, canonical, SKIP_OPEN_ERROR);
  return canonical;
}

export function assertContained(workspacePath: string, targetPath: string, message?: string): void {
  const rel = relative(workspacePath, targetPath);
  if (rel === "") {
    return;
  }
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new WorkspaceValidationError(message ?? "Path escapes the active workspace.");
  }
}

function containsPath(parentPath: string, candidatePath: string): boolean {
  const rel = relative(parentPath, candidatePath);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

export async function isGitRepository(workspacePath: string): Promise<boolean> {
  try {
    await access(join(workspacePath, ".git"));
    return true;
  } catch {
    return false;
  }
}

export async function pickFolderNative(): Promise<string | null> {
  const script = [
    "set selectedFolder to choose folder with prompt \"Choose a Codex workspace folder\"",
    "POSIX path of selectedFolder"
  ].join("\n");

  try {
    const { stdout } = await execFileAsync("/usr/bin/osascript", ["-e", script], {
      shell: false,
      timeout: 120_000,
      maxBuffer: 1024 * 1024
    });
    const selected = stdout.trim();
    return selected.length > 0 ? selected : null;
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
    if (code === "1") {
      return null;
    }
    throw new WorkspaceValidationError("Native folder picker is unavailable. Enter the path manually.");
  }
}

export async function openDefault(workspacePath: string, filePath: string): Promise<void> {
  const target = await resolveExistingPathInWorkspace(workspacePath, filePath);
  await execFileAsync("/usr/bin/open", [target], { shell: false });
}

export async function revealInFinder(workspacePath: string, filePath: string): Promise<void> {
  const target = await resolveExistingPathInWorkspace(workspacePath, filePath);
  await execFileAsync("/usr/bin/open", ["-R", target], { shell: false });
}

export async function openInVSCode(workspacePath: string, filePath?: string): Promise<void> {
  const target = filePath
    ? await resolveExistingPathInWorkspace(workspacePath, filePath)
    : await canonicalDirectory(workspacePath);
  try {
    await execFileAsync("code", [target], { shell: false });
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
    if (code === "ENOENT") {
      throw new WorkspaceValidationError(
        "VS Code's `code` command is unavailable. Install it from VS Code: Shell Command: Install 'code' command in PATH."
      );
    }
    throw error;
  }
}
