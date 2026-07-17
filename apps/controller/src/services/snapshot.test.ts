import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { captureWorkspaceSnapshot, diffSnapshots } from "./snapshot.js";

describe("workspace snapshots", () => {
  it("detects created and modified files", async () => {
    const root = await mkdtemp(join(tmpdir(), "clw-snapshot-"));
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "a.txt"), "before\n");
    const before = await captureWorkspaceSnapshot(root);
    await writeFile(join(root, "src", "a.txt"), "after\n");
    await writeFile(join(root, "src", "b.txt"), "new\n");
    const after = await captureWorkspaceSnapshot(root);

    const diff = await diffSnapshots(before, after);
    expect(diff.files.map((file) => [file.path, file.status])).toEqual([
      ["src/a.txt", "modified"],
      ["src/b.txt", "created"]
    ]);
    expect(diff.unifiedDiff).toContain("src/a.txt");
    expect(diff.unifiedDiff).toContain("src/b.txt");
  });
});
