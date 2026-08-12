import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertContained,
  resolveExistingPathInWorkspace,
  validateWorkspace,
  validateWorkspaceSet,
  WorkspaceValidationError
} from "./workspace.js";

describe("workspace validation", () => {
  it("validates a real folder", async () => {
    const dir = await mkdtemp(join(tmpdir(), "clw-workspace-"));
    const info = await validateWorkspace(dir);
    expect(info.path).toBe(await realpath(dir));
  });

  it("rejects traversal outside workspace", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-workspace-"));
    const outside = await mkdtemp(join(tmpdir(), "clw-outside-"));
    await expect(resolveExistingPathInWorkspace(workspace, join(outside, "x"))).rejects.toThrow();
  });

  it("rejects symlink escape", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-workspace-"));
    const outside = await mkdtemp(join(tmpdir(), "clw-outside-"));
    await writeFile(join(outside, "secret.txt"), "secret");
    await symlink(join(outside, "secret.txt"), join(workspace, "link.txt"));
    await expect(resolveExistingPathInWorkspace(workspace, "link.txt")).rejects.toThrow(
      WorkspaceValidationError
    );
  });

  it("allows contained resolved paths", () => {
    expect(() => assertContained("/tmp/a", "/tmp/a/b")).not.toThrow();
  });

  it("validates a primary workspace with distinct linked roots", async () => {
    const primary = await mkdtemp(join(tmpdir(), "clw-primary-"));
    const linked = await mkdtemp(join(tmpdir(), "clw-linked-"));
    const workspaceSet = await validateWorkspaceSet(primary, [linked]);

    expect(workspaceSet.primary.path).toBe(await realpath(primary));
    expect(workspaceSet.linked.map((workspace) => workspace.path)).toEqual([
      await realpath(linked)
    ]);
  });

  it("rejects duplicate, overlapping, and oversized workspace sets", async () => {
    const primary = await mkdtemp(join(tmpdir(), "clw-primary-"));
    const nested = join(primary, "nested");
    await mkdir(nested);

    await expect(validateWorkspaceSet(primary, [primary])).rejects.toThrow("already part");
    await expect(validateWorkspaceSet(primary, [nested])).rejects.toThrow("cannot overlap");
    await expect(
      validateWorkspaceSet(primary, Array.from({ length: 10 }, () => primary))
    ).rejects.toThrow("at most 10");
  });
});
