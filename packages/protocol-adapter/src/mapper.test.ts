import { describe, expect, it } from "vitest";
import { mapServerNotification, mapServerRequest, mapThreadHistory } from "./mapper.js";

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

  it("maps resumed thread turns into conversation history", () => {
    const history = mapThreadHistory({
      id: "thread-1",
      turns: [
        {
          id: "turn-1",
          status: "completed",
          startedAt: 10,
          completedAt: 12,
          items: [
            {
              type: "userMessage",
              id: "user-1",
              content: [{ type: "text", text: "What changed?", text_elements: [] }]
            },
            {
              type: "commandExecution",
              id: "cmd-1",
              command: "rg --files",
              cwd: "/tmp/work",
              status: "completed",
              aggregatedOutput: "README.md",
              durationMs: 25
            },
            {
              type: "agentMessage",
              id: "assistant-1",
              text: "The workspace contains a README."
            }
          ]
        }
      ]
    });

    expect(history).toMatchObject({
      threadId: "thread-1",
      turnId: "turn-1",
      turnStatus: "completed",
      messages: [
        { id: "user-1", role: "user", text: "What changed?" },
        { id: "assistant-1", role: "assistant", text: "The workspace contains a README." }
      ],
      activities: [
        {
          id: "cmd-1",
          kind: "command",
          title: "rg --files",
          status: "completed",
          output: "README.md"
        }
      ]
    });
  });
});
