import { execFile } from "node:child_process";
import { access, realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import type { WorkspaceInfo } from "@codex-local/shared";

const execFileAsync = promisify(execFile);

const SKIP_OPEN_ERROR =
  "The selected path is outside the active workspace. Choose the workspace explicitly before opening files from it.";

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

