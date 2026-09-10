import type { PermissionMode, RunMode } from "@codex-local/shared";
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { canonicalDirectory, resolveExistingPathInWorkspace } from "./workspace.js";

export interface ApprovalRoutingDecision {
  action: "auto-approve" | "require-user";
  detail: string;
}

interface ApprovalProtocolSettings {
  approvalPolicy: "on-request";
  approvalsReviewer: "user";
}

export function approvalProtocolSettings(_runMode: RunMode): ApprovalProtocolSettings {
  // The reviewer intentionally remains the user in every mode. Codex auto-review
  // is global and could approve network or outside-workspace exceptions without
  // consent. The controller approves only verified workspace-scoped requests;
  // broader or unverified requests are presented to the user.
  return {
    approvalPolicy: "on-request",
    approvalsReviewer: "user"
  };
}

export function effectivePermissionMode(
  runMode: RunMode,
  requestedMode: PermissionMode
): PermissionMode {
  return runMode === "super-straight-through" ? "workspace-write" : requestedMode;
}

export function isLocalExecutionApprovalMethod(method: string): boolean {
  return (
    method === "item/commandExecution/requestApproval" ||
    method === "item/fileChange/requestApproval" ||
    method === "item/permissions/requestApproval" ||
    method === "execCommandApproval" ||
    method === "applyPatchApproval"
  );
}

export async function classifyStraightThroughApproval(
  method: string,
  params: Record<string, unknown>,
  workspacePaths: string | string[] | undefined,
  permissionMode: PermissionMode | undefined = "workspace-write",
  fileChangePaths: string[] | undefined = undefined
): Promise<ApprovalRoutingDecision> {
  const selectedWorkspacePaths = normalizeWorkspacePaths(workspacePaths);
  if (selectedWorkspacePaths.length === 0) {
    return requireUser("The controller could not prove which workspaces own this request.");
  }

  if (method === "item/commandExecution/requestApproval") {
    return requireUser(
      "Command escalations can exceed filesystem or network boundaries and always require explicit approval."
    );
  }

  if (method === "item/fileChange/requestApproval") {
    if (permissionMode !== "workspace-write") {
      return requireUser("File writes are outside the selected read-only permission mode.");
    }
    if (!fileChangePaths || fileChangePaths.length === 0) {
      return requireUser("The requested file changes could not be correlated with verified paths.");
    }
    if (params.grantRoot != null && (typeof params.grantRoot !== "string" || !params.grantRoot.trim())) {
      return requireUser("The requested file-write root was malformed.");
    }
    const grantRoot = stringValue(params.grantRoot);
    if (grantRoot && !(await isProspectivePathInsideWorkspaces(selectedWorkspacePaths, grantRoot))) {
      return requireUser("The requested file-write root is outside the selected workspaces or could not be verified.");
    }
    for (const path of fileChangePaths) {
      if (!path.trim()) return requireUser("A file change target was empty.");
      if (!(await isProspectivePathInsideWorkspaces(selectedWorkspacePaths, path))) {
        return requireUser(`File change target ${path} is outside the selected workspaces or could not be verified.`);
      }
    }
    return autoApprove("Verified file-write access remains inside the selected workspaces.");
  }

  if (method === "item/permissions/requestApproval") {
    const permissions = recordValue(params.permissions);
    if (!permissions) {
      return requireUser("The requested permission profile was missing or malformed.");
    }

    const rawNetwork = permissions.network;
    const network = recordValue(rawNetwork);
    if (rawNetwork !== null && rawNetwork !== undefined && !network) {
      return requireUser("The requested network permission was malformed.");
    }
    if (network?.enabled === true) {
      return requireUser("Network access always requires explicit approval.");
    }
    if (network && network.enabled !== false && network.enabled !== null) {
      return requireUser("The requested network permission was ambiguous.");
    }

    const rawFileSystem = permissions.fileSystem;
    const fileSystem = recordValue(rawFileSystem);
    if (rawFileSystem !== null && rawFileSystem !== undefined && !fileSystem) {
      return requireUser("The requested filesystem permission was malformed.");
    }
    if (!fileSystem) {
      return autoApprove("The request does not add network or filesystem access.");
    }

    const paths = collectExplicitFilesystemPaths(fileSystem);
    if (!paths.ok) {
      return requireUser(paths.detail);
    }
    if (paths.requestsWrite && permissionMode !== "workspace-write") {
      return requireUser("Filesystem writes are outside the selected read-only permission mode.");
    }
    for (const path of paths.values) {
      if (!(await isExistingPathInsideWorkspaces(selectedWorkspacePaths, path))) {
        return requireUser(
          `Filesystem access to ${path} is outside the selected workspaces or could not be verified.`
        );
      }
    }
    return autoApprove("Verified additional filesystem access remains inside the selected workspaces.");
  }

  return requireUser("This approval category is not safe to resolve automatically.");
}

function collectExplicitFilesystemPaths(fileSystem: Record<string, unknown>):
  | { ok: true; values: string[]; requestsWrite: boolean }
  | { ok: false; detail: string } {
  const values: string[] = [];
  let requestsWrite = false;
  for (const key of ["read", "write"] as const) {
    const rawPaths = fileSystem[key];
    if (rawPaths === null || rawPaths === undefined) {
      continue;
    }
    if (!Array.isArray(rawPaths) || rawPaths.some((value) => typeof value !== "string")) {
      return { ok: false, detail: "The requested filesystem paths were malformed." };
    }
    values.push(...rawPaths);
    if (key === "write" && rawPaths.length > 0) {
      requestsWrite = true;
    }
  }

  const entries = fileSystem.entries;
  if (entries !== null && entries !== undefined) {
    if (!Array.isArray(entries)) {
      return { ok: false, detail: "The requested filesystem entries were malformed." };
    }
    for (const entry of entries) {
      const entryRecord = recordValue(entry);
      const pathRecord = entryRecord ? recordValue(entryRecord.path) : null;
      if (!pathRecord || pathRecord.type !== "path" || typeof pathRecord.path !== "string") {
        return {
          ok: false,
          detail: "Glob and special filesystem permissions always require explicit approval."
        };
      }
      if (entryRecord?.access !== "read" && entryRecord?.access !== "write" && entryRecord?.access !== "deny") {
        return { ok: false, detail: "The requested filesystem access mode was malformed." };
      }
      if (entryRecord.access === "write") {
        requestsWrite = true;
      }
      values.push(pathRecord.path);
    }
  }

  return { ok: true, values, requestsWrite };
}

async function isExistingPathInsideWorkspaces(
  workspacePaths: string[],
  requestedPath: string
): Promise<boolean> {
  try {
    if (!isAbsolute(requestedPath)) {
      const primaryWorkspace = workspacePaths[0];
      return primaryWorkspace
        ? isExistingPathInsideWorkspace(primaryWorkspace, requestedPath)
        : false;
    }
    const canonicalTarget = await realpath(resolve(requestedPath));
    const canonicalWorkspaces = await Promise.all(workspacePaths.map(canonicalDirectory));
    return canonicalWorkspaces.some((workspace) => isAllowedCanonicalPath(workspace, canonicalTarget));
  } catch {
    return false;
  }
}

async function isExistingPathInsideWorkspace(
  workspacePath: string,
  requestedPath: string
): Promise<boolean> {
  try {
    const canonicalWorkspace = await canonicalDirectory(workspacePath);
    const canonical = await resolveExistingPathInWorkspace(workspacePath, requestedPath);
    return isAllowedCanonicalPath(canonicalWorkspace, canonical);
  } catch {
    return false;
  }
}

async function isProspectivePathInsideWorkspaces(
  workspacePaths: string[],
  requestedPath: string
): Promise<boolean> {
  if (!isAbsolute(requestedPath)) {
    const primaryWorkspace = workspacePaths[0];
    return primaryWorkspace
      ? isProspectivePathInsideWorkspace(primaryWorkspace, requestedPath)
      : false;
  }
  for (const workspacePath of workspacePaths) {
    if (await isProspectivePathInsideWorkspace(workspacePath, requestedPath)) {
      return true;
    }
  }
  return false;
}

async function isProspectivePathInsideWorkspace(
  workspacePath: string,
  requestedPath: string
): Promise<boolean> {
  try {
    const canonicalWorkspace = await canonicalDirectory(workspacePath);
    const absoluteTarget = isAbsolute(requestedPath)
      ? resolve(requestedPath)
      : resolve(join(canonicalWorkspace, requestedPath));

    let existingAncestor = absoluteTarget;
    let canonicalAncestor: string;
    while (true) {
      try {
        canonicalAncestor = await realpath(existingAncestor);
        break;
      } catch (error) {
        const code = errorCode(error);
        if (code !== "ENOENT" && code !== "ENOTDIR") {
          return false;
        }
        const parent = dirname(existingAncestor);
        if (parent === existingAncestor) {
          return false;
        }
        existingAncestor = parent;
      }
    }

    const canonicalTarget = resolve(
      canonicalAncestor,
      relative(existingAncestor, absoluteTarget)
    );
    return isAllowedCanonicalPath(canonicalWorkspace, canonicalTarget);
  } catch {
    return false;
  }
}

function normalizeWorkspacePaths(workspacePaths: string | string[] | undefined): string[] {
  if (typeof workspacePaths === "string") {
    return workspacePaths.length > 0 ? [workspacePaths] : [];
  }
  return Array.isArray(workspacePaths)
    ? workspacePaths.filter((path) => typeof path === "string" && path.length > 0)
    : [];
}

function isAllowedCanonicalPath(canonicalWorkspace: string, canonicalTarget: string): boolean {
  const relativePath = relative(canonicalWorkspace, canonicalTarget);
  if (relativePath.startsWith("..") || isAbsolute(relativePath)) {
    return false;
  }
  const firstSegment = relativePath.split(/[\\/]/, 1)[0];
  return firstSegment !== ".git" && firstSegment !== ".codex";
}

function autoApprove(detail: string): ApprovalRoutingDecision {
  return { action: "auto-approve", detail };
}

function requireUser(detail: string): ApprovalRoutingDecision {
  return { action: "require-user", detail };
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function errorCode(error: unknown): string | null {
  return error !== null && typeof error === "object" && "code" in error
    ? String(error.code)
    : null;
}
