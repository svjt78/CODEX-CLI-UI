import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { StateStore } from "./stateStore.js";

describe("thread workspace-set persistence", () => {
  it("migrates saved Plan and legacy conversations to the single implementation workflow", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "clw-modes-"));
    const store = new StateStore(dataDir);
    await store.setThreadCollaborationMode("planning", "plan");
    await store.setThreadCollaborationMode("implementing", "default");
    const reloaded = new StateStore(dataDir);
    await expect(reloaded.getThreadCollaborationMode("planning")).resolves.toBe("default");
    await expect(reloaded.getThreadCollaborationMode("implementing")).resolves.toBe("default");
    await expect(reloaded.getThreadCollaborationMode("legacy")).resolves.toBe("default");
  });
  it("persists linked roots and prevents changing the primary root", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "clw-state-"));
    const primary = { path: "/tmp/primary", displayName: "primary", isGitRepository: true };
    const linked = { path: "/tmp/linked", displayName: "linked", isGitRepository: false };
    const store = new StateStore(dataDir);

    await store.setThreadWorkspaceSet("thread-1", { primary, linked: [linked] });

    const reloaded = new StateStore(dataDir);
    await expect(reloaded.getThreadWorkspaceSet("thread-1")).resolves.toEqual({
      primary,
      linked: [linked]
    });
    await expect(
      reloaded.setThreadWorkspaceSet("thread-1", {
        primary: { ...primary, path: "/tmp/other" },
        linked: []
      })
    ).rejects.toThrow("primary workspace cannot change");
  });

  it("loads legacy state without workspace-set metadata", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "clw-state-legacy-"));
    const store = new StateStore(dataDir);

    await expect(store.getThreadWorkspaceSet("legacy-thread")).resolves.toBeNull();
  });
});
