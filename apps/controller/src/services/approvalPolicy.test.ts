import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  approvalProtocolSettings,
  classifyStraightThroughApproval,
  effectivePermissionMode,
  isLocalExecutionApprovalMethod
} from "./approvalPolicy.js";

describe("straight-through approval policy", () => {
  it("requires a decision for malformed file targets or grant roots", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-approval-malformed-"));
    await expect(classifyStraightThroughApproval("item/fileChange/requestApproval", {}, workspace, "workspace-write", [""])).resolves.toMatchObject({ action: "require-user" });
    await expect(classifyStraightThroughApproval("item/fileChange/requestApproval", { grantRoot: 42 }, workspace, "workspace-write", [join(workspace, "new.txt")])).resolves.toMatchObject({ action: "require-user" });
  });
  it("keeps Codex approval routing under controller and user control", () => {
    expect(approvalProtocolSettings("straight-through")).toEqual({
      approvalPolicy: "on-request",
      approvalsReviewer: "user"
    });
    expect(approvalProtocolSettings("approval-driven")).toEqual({
      approvalPolicy: "on-request",
      approvalsReviewer: "user"
    });
  });

  it("uses the stable app-server approval policy in super-straight-through", () => {
    expect(approvalProtocolSettings("super-straight-through")).toEqual({
      approvalPolicy: "on-request",
      approvalsReviewer: "user"
    });
  });

  it("forces workspace-write only for super-straight-through", () => {
    expect(effectivePermissionMode("super-straight-through", "read-only")).toBe("workspace-write");
    expect(effectivePermissionMode("straight-through", "read-only")).toBe("read-only");
    expect(effectivePermissionMode("approval-driven", "workspace-write")).toBe("workspace-write");
  });

  it("identifies local execution approval methods separately from connector requests", () => {
    expect(isLocalExecutionApprovalMethod("item/commandExecution/requestApproval")).toBe(true);
    expect(isLocalExecutionApprovalMethod("item/fileChange/requestApproval")).toBe(true);
    expect(isLocalExecutionApprovalMethod("item/permissions/requestApproval")).toBe(true);
    expect(isLocalExecutionApprovalMethod("execCommandApproval")).toBe(true);
    expect(isLocalExecutionApprovalMethod("applyPatchApproval")).toBe(true);
    expect(isLocalExecutionApprovalMethod("mcpServer/elicitation/request")).toBe(false);
    expect(isLocalExecutionApprovalMethod("item/tool/call")).toBe(false);
  });

  it("never auto-approves command escalations", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-approval-workspace-"));
    await expect(
      classifyStraightThroughApproval(
        "item/commandExecution/requestApproval",
        { cwd: workspace, command: "npm install" },
        workspace
      )
    ).resolves.toMatchObject({ action: "require-user" });
  });

  it("auto-approves a verified file root inside the workspace", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-approval-workspace-"));
    await expect(
      classifyStraightThroughApproval(
        "item/fileChange/requestApproval",
        { grantRoot: workspace },
        workspace,
        "workspace-write",
        [join(workspace, "new-file.txt")]
      )
    ).resolves.toMatchObject({ action: "auto-approve" });
  });

  it("auto-approves correlated in-workspace file changes without a grant root", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-approval-workspace-"));
    await expect(
      classifyStraightThroughApproval(
        "item/fileChange/requestApproval",
        {},
        workspace,
        "workspace-write",
        [join(workspace, "new-file.txt")]
      )
    ).resolves.toMatchObject({ action: "auto-approve" });
  });

  it("accepts verified changes and permissions in any selected workspace root", async () => {
    const primary = await mkdtemp(join(tmpdir(), "clw-approval-primary-"));
    const linked = await mkdtemp(join(tmpdir(), "clw-approval-linked-"));
    const linkedFile = join(linked, "linked.txt");
    await writeFile(linkedFile, "linked\n");

    await expect(
      classifyStraightThroughApproval(
        "item/fileChange/requestApproval",
        { grantRoot: linked },
        [primary, linked],
        "workspace-write",
        [join(linked, "new-file.txt")]
      )
    ).resolves.toMatchObject({ action: "auto-approve" });

    await expect(
      classifyStraightThroughApproval(
        "item/permissions/requestApproval",
        { permissions: { network: null, fileSystem: { read: [linkedFile], write: null } } },
        [primary, linked]
      )
    ).resolves.toMatchObject({ action: "auto-approve" });
  });

  it("does not expand a read-only run into filesystem writes", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-approval-workspace-"));
    await expect(
      classifyStraightThroughApproval(
        "item/fileChange/requestApproval",
        { grantRoot: workspace },
        workspace,
        "read-only",
        [join(workspace, "new-file.txt")]
      )
    ).resolves.toMatchObject({ action: "require-user" });

    await expect(
      classifyStraightThroughApproval(
        "item/permissions/requestApproval",
        {
          permissions: {
            network: null,
            fileSystem: { read: null, write: [workspace] }
          }
        },
        workspace,
        "read-only"
      )
    ).resolves.toMatchObject({ action: "require-user" });
  });

  it("requires the user for file roots outside the workspace", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-approval-workspace-"));
    const outside = await mkdtemp(join(tmpdir(), "clw-approval-outside-"));
    await expect(
      classifyStraightThroughApproval(
        "item/fileChange/requestApproval",
        { grantRoot: outside },
        workspace,
        "workspace-write",
        [join(outside, "new-file.txt")]
      )
    ).resolves.toMatchObject({ action: "require-user" });
  });

  it("requires the user for protected workspace metadata", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-approval-workspace-"));
    const gitDirectory = join(workspace, ".git");
    await mkdir(gitDirectory);
    await expect(
      classifyStraightThroughApproval(
        "item/fileChange/requestApproval",
        { grantRoot: gitDirectory },
        workspace,
        "workspace-write",
        [join(gitDirectory, "config")]
      )
    ).resolves.toMatchObject({ action: "require-user" });
  });

  it("requires correlation with concrete file-change targets", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-approval-workspace-"));
    await expect(
      classifyStraightThroughApproval(
        "item/fileChange/requestApproval",
        { grantRoot: workspace },
        workspace
      )
    ).resolves.toMatchObject({ action: "require-user" });
  });

  it("requires the user for network access", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-approval-workspace-"));
    await expect(
      classifyStraightThroughApproval(
        "item/permissions/requestApproval",
        {
          permissions: {
            network: { enabled: true },
            fileSystem: null
          }
        },
        workspace
      )
    ).resolves.toMatchObject({ action: "require-user", detail: expect.stringContaining("Network") });
  });

  it("auto-approves explicit filesystem paths contained by the workspace", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-approval-workspace-"));
    await expect(
      classifyStraightThroughApproval(
        "item/permissions/requestApproval",
        {
          permissions: {
            network: null,
            fileSystem: {
              read: [workspace],
              write: [workspace],
              entries: [{ path: { type: "path", path: workspace }, access: "write" }]
            }
          }
        },
        workspace
      )
    ).resolves.toMatchObject({ action: "auto-approve" });
  });

  it("requires the user for symlink escapes and non-literal paths", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-approval-workspace-"));
    const outside = await mkdtemp(join(tmpdir(), "clw-approval-outside-"));
    const link = join(workspace, "outside-link");
    await symlink(await realpath(outside), link);

    await expect(
      classifyStraightThroughApproval(
        "item/permissions/requestApproval",
        {
          permissions: {
            network: null,
            fileSystem: { read: [link], write: null }
          }
        },
        workspace
      )
    ).resolves.toMatchObject({ action: "require-user" });

    await expect(
      classifyStraightThroughApproval(
        "item/fileChange/requestApproval",
        { grantRoot: workspace },
        workspace,
        "workspace-write",
        [join(link, "new-file.txt")]
      )
    ).resolves.toMatchObject({ action: "require-user" });

    await expect(
      classifyStraightThroughApproval(
        "item/permissions/requestApproval",
        {
          permissions: {
            network: null,
            fileSystem: {
              entries: [{ path: { type: "glob_pattern", pattern: `${workspace}/**` }, access: "read" }]
            }
          }
        },
        workspace
      )
    ).resolves.toMatchObject({ action: "require-user" });
  });
});
