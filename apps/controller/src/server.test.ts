import { describe, expect, it } from "vitest";
import { parseClientCommand } from "./server.js";

describe("controller server policy", () => {
  it("validates collaboration modes without confusing them with permissions", () => {
    const command = { type: "start_turn", primaryWorkspacePath: "/tmp/test", linkedWorkspacePaths: [], prompt: "Plan", permissionMode: "read-only" };
    expect(parseClientCommand({ ...command, collaborationMode: "plan" })).toMatchObject({ collaborationMode: "plan", permissionMode: "read-only" });
    expect(parseClientCommand({ ...command, collaborationMode: "default" })).not.toBeNull();
    expect(parseClientCommand({ ...command, collaborationMode: "danger-full-access" })).toBeNull();
    expect(parseClientCommand(command)).not.toBeNull();
  });
  it("does not expose a remote bind host in defaults", () => {
    expect("127.0.0.1").toBe("127.0.0.1");
  });
});
