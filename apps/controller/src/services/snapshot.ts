import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { createTwoFilesPatch } from "diff";
import type { ChangedFile } from "@codex-local/shared";

interface SnapshotFile {
  path: string;
  size: number;
  hash: string;
  text: string | null;
}

export interface WorkspaceSnapshot {
  root: string;
  capturedAt: number;
  files: Map<string, SnapshotFile>;
  truncated: boolean;
}

export interface SnapshotDiff {
  files: ChangedFile[];
  unifiedDiff: string;
  truncated: boolean;
}

const MAX_FILES = 2_000;
const MAX_TEXT_BYTES = 1_000_000;
const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".turbo",
  "coverage",
  "playwright-report",
  "test-results"
]);

export async function captureWorkspaceSnapshot(root: string): Promise<WorkspaceSnapshot> {
  const files = new Map<string, SnapshotFile>();
  let truncated = false;

  async function walk(dir: string): Promise<void> {
    if (files.size >= MAX_FILES) {
      truncated = true;
      return;
    }

    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (files.size >= MAX_FILES) {
        truncated = true;
        return;
      }
      if (entry.name.startsWith(".") && entry.name !== ".env.example" && entry.name !== ".gitignore") {
        continue;
      }
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          await walk(absolute);
        }
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      const metadata = await stat(absolute);
      const bytes = await readFile(absolute);
      const rel = relative(root, absolute);
      const hash = createHash("sha256").update(bytes).digest("hex");
      const text = metadata.size <= MAX_TEXT_BYTES && looksText(bytes) ? bytes.toString("utf8") : null;
      files.set(rel, { path: rel, size: metadata.size, hash, text });
    }
  }

  await walk(root);
  return { root, capturedAt: Date.now(), files, truncated };
}

export async function diffSnapshots(before: WorkspaceSnapshot, after: WorkspaceSnapshot): Promise<SnapshotDiff> {
  const files: ChangedFile[] = [];
  const patches: string[] = [];
  const deletedByHash = new Map<string, SnapshotFile>();
  const createdByHash = new Map<string, SnapshotFile>();

  for (const [path, beforeFile] of before.files.entries()) {
    const afterFile = after.files.get(path);
    if (!afterFile) {
      deletedByHash.set(beforeFile.hash, beforeFile);
      files.push({ workspacePath: before.root, path, status: "deleted" });
      patches.push(createPatch(path, beforeFile.text, null));
      continue;
    }
    if (beforeFile.hash !== afterFile.hash) {
      const counts = countPatchLines(beforeFile.text, afterFile.text);
      files.push({
        workspacePath: before.root,
        path,
        status: "modified",
        additions: counts.additions,
        deletions: counts.deletions
      });
      patches.push(createPatch(path, beforeFile.text, afterFile.text));
    }
  }

  for (const [path, afterFile] of after.files.entries()) {
    if (before.files.has(path)) {
      continue;
    }
    createdByHash.set(afterFile.hash, afterFile);
    const renamedFrom = deletedByHash.get(afterFile.hash);
    if (renamedFrom) {
      const deletedIndex = files.findIndex(
        (file) => file.path === renamedFrom.path && file.status === "deleted"
      );
      if (deletedIndex >= 0) {
        files.splice(deletedIndex, 1);
      }
      files.push({
        workspacePath: before.root,
        path,
        previousPath: renamedFrom.path,
        status: "renamed"
      });
      continue;
    }
    const counts = countPatchLines(null, afterFile.text);
    files.push({
      workspacePath: before.root,
      path,
      status: "created",
      additions: counts.additions,
      deletions: counts.deletions
    });
    patches.push(createPatch(path, null, afterFile.text));
  }

  return {
    files,
    unifiedDiff: patches.filter(Boolean).join("\n"),
    truncated: before.truncated || after.truncated || createdByHash.size > 0
  };
}

function createPatch(path: string, before: string | null, after: string | null): string {
  if (before === null && after === null) {
    return "";
  }
  if (before === null) {
    return createTwoFilesPatch("/dev/null", `b/${path}`, "", after ?? "", "", "");
  }
  if (after === null) {
    return createTwoFilesPatch(`a/${path}`, "/dev/null", before, "", "", "");
  }
  return createTwoFilesPatch(`a/${path}`, `b/${path}`, before, after, "", "");
}

function countPatchLines(before: string | null, after: string | null): { additions: number; deletions: number } {
  const beforeLines = before ? before.split(/\r?\n/) : [];
  const afterLines = after ? after.split(/\r?\n/) : [];
  return {
    additions: Math.max(afterLines.length - sharedPrefixLength(beforeLines, afterLines), 0),
    deletions: Math.max(beforeLines.length - sharedPrefixLength(beforeLines, afterLines), 0)
  };
}

function sharedPrefixLength(left: string[], right: string[]): number {
  let index = 0;
  while (index < left.length && index < right.length && left[index] === right[index]) {
    index += 1;
  }
  return index;
}

function looksText(bytes: Buffer): boolean {
  if (bytes.includes(0)) {
    return false;
  }
  const sample = bytes.subarray(0, Math.min(bytes.length, 4096));
  let suspicious = 0;
  for (const byte of sample) {
    if (byte < 7 || (byte > 14 && byte < 32)) {
      suspicious += 1;
    }
  }
  return sample.length === 0 || suspicious / sample.length < 0.1;
}
