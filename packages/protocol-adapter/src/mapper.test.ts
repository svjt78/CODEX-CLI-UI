import { describe, expect, it } from "vitest";
import { mapServerNotification, mapServerRequest, mapThreadHistory, mapUserInputRequest } from "./mapper.js";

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

  it("maps structured multiple-choice user input requests", () => {
    expect(
      mapUserInputRequest({
        id: 43,
        method: "item/tool/requestUserInput",
        params: {
          threadId: "t1",
          turnId: "u1",
          itemId: "i2",
          autoResolutionMs: 30_000,
          questions: [
            {
              id: "scope",
              header: "Scope",
              question: "Which scope should be used?",
              isOther: true,
              isSecret: false,
              options: [
                { label: "Focused", description: "Change only this feature." },
                { label: "Broad", description: "Update adjacent behavior too." }
              ]
            }
          ]
        }
      })
    ).toMatchObject({
      id: "43",
      protocolRequestId: 43,
      threadId: "t1",
      turnId: "u1",
      itemId: "i2",
      autoResolutionMs: 30_000,
      questions: [
        {
          id: "scope",
          isOther: true,
          isSecret: false,
          options: [{ label: "Focused" }, { label: "Broad" }]
        }
      ],
      status: "pending"
    });
  });

  it("rejects user input requests without multiple unique choices", () => {
    expect(
      mapUserInputRequest({
        id: 44,
        method: "item/tool/requestUserInput",
        params: {
          threadId: "t1",
          turnId: "u1",
          itemId: "i3",
          questions: [
            {
              id: "scope",
              header: "Scope",
              question: "Which scope should be used?",
              options: [{ label: "Focused", description: "Only one choice." }]
            }
          ]
        }
      })
    ).toBeNull();

    expect(
      mapUserInputRequest({
        id: 45,
        method: "item/tool/requestUserInput",
        params: {
          threadId: "t1",
          turnId: "u1",
          itemId: "i4",
          questions: [
            {
              id: "scope",
              header: "Scope",
              question: "Which scope should be used?",
              options: [
                { label: "Same", description: "First." },
                { label: "Same", description: "Duplicate." }
              ]
            }
          ]
        }
      })
    ).toBeNull();
  });

  it("does not reinterpret server request cleanup as an approved action", () => {
    expect(
      mapServerNotification({
        method: "serverRequest/resolved",
        params: { threadId: "t1", requestId: 43 }
      })
    ).toEqual([]);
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
