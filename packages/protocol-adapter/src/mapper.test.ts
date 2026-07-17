import { describe, expect, it } from "vitest";
import { mapServerNotification, mapServerRequest } from "./mapper.js";

describe("protocol adapter", () => {
  it("maps agent deltas", () => {
    expect(
      mapServerNotification({
        method: "item/agentMessage/delta",
        params: { threadId: "t1", turnId: "u1", itemId: "m1", delta: "hello" }
      })
    ).toEqual([{ type: "message_delta", id: "m1", threadId: "t1", turnId: "u1", delta: "hello" }]);
  });

  it("maps command approvals", () => {
    const approval = mapServerRequest({
      id: 42,
      method: "item/commandExecution/requestApproval",
      params: {
        threadId: "t1",
        turnId: "u1",
        itemId: "i1",
        startedAtMs: 123,
        command: "npm test",
        cwd: "/tmp/work",
        reason: "Needs to run tests"
      }
    });

    expect(approval).toMatchObject({
      id: "42",
      kind: "command",
      action: "npm test",
      target: "/tmp/work",
      status: "pending"
    });
  });
});
