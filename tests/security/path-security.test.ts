import { mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveExistingPathInWorkspace } from "../../apps/controller/src/services/workspace.js";

describe("path security", () => {
  it("blocks encoded traversal once decoded by the HTTP layer", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-sec-workspace-"));
    await expect(resolveExistingPathInWorkspace(workspace, decodeURIComponent("..%2Fsecret"))).rejects.toThrow();
  });

  it("blocks symlink escape from an allowed workspace", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-sec-workspace-"));
    const outside = await mkdtemp(join(tmpdir(), "clw-sec-outside-"));
    await writeFile(join(outside, "token.txt"), "secret");
    await symlink(join(outside, "token.txt"), join(workspace, "token-link.txt"));
    await expect(resolveExistingPathInWorkspace(workspace, "token-link.txt")).rejects.toThrow();
  });
});

