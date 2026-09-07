import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ControllerEvent } from "@codex-local/shared";
import { afterEach, describe, expect, it } from "vitest";
import { CodexProcess } from "./codexProcess.js";

const running: CodexProcess[] = [];

afterEach(() => {
  for (const codex of running.splice(0)) {
    codex.stop();
  }
});

describe("CodexProcess stored conversation handling", () => {
  it("reads full history without resuming the thread", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-history-read-"));
    const fake = await createFakeCodex(workspace);
    const codex = track(new CodexProcess(fake.command));
    codex.setRunMode("super-straight-through");

    const history = await codex.readThread("thread-history", workspace);

    expect(history).toMatchObject({
      threadId: "thread-history",
      turnStatus: "completed",
      messages: [
        { role: "user", text: "Stored prompt" },
        { role: "assistant", text: "Stored answer" }
      ]
    });
    expect((await fake.requests()).map((request) => request.method)).toContain("thread/read");
    expect((await fake.requests()).map((request) => request.method)).not.toContain("thread/resume");
  });

  it("rejects history whose canonical workspace differs from the selected workspace", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-history-selected-"));
    const otherWorkspace = await mkdtemp(join(tmpdir(), "clw-history-other-"));
    const fake = await createFakeCodex(otherWorkspace);
    const codex = track(new CodexProcess(fake.command));
    codex.setRunMode("super-straight-through");

    await expect(codex.readThread("thread-history", workspace)).rejects.toThrow(
      "does not belong to the selected workspace"
    );
  });

  it("lazily resumes a read-only history before starting its next turn", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-history-resume-"));
    const fake = await createFakeCodex(workspace);
    const codex = track(new CodexProcess(fake.command));
    codex.setRunMode("super-straight-through");

    await codex.readThread("thread-history", workspace);
    await codex.startTurn({
      workspaceSet: {
        primary: {
          path: workspace,
          displayName: "primary",
          isGitRepository: false
        },
        linked: []
      },
      threadId: "thread-history",
      prompt: "Continue",
      permissionMode: "read-only"
    });

    const requests = await fake.requests();
    const methods = requests.map((request) => request.method);
    expect(methods.indexOf("thread/read")).toBeLessThan(methods.indexOf("thread/resume"));
    expect(methods.indexOf("thread/resume")).toBeLessThan(methods.indexOf("turn/start"));
    expect(requests.find((request) => request.method === "thread/resume")?.params).toMatchObject({
      approvalPolicy: "on-request",
      approvalsReviewer: "user",
      sandbox: "workspace-write",
      developerInstructions: expect.stringContaining("request_user_input")
    });
  });

  it("keeps the primary cwd and grants every selected root to a workspace-write turn", async () => {
    const primary = await mkdtemp(join(tmpdir(), "clw-multi-primary-"));
    const linked = await mkdtemp(join(tmpdir(), "clw-multi-linked-"));
    const fake = await createFakeCodex(primary);
    const codex = track(new CodexProcess(fake.command));
    codex.setRunMode("approval-driven");

    const started = await codex.startTurn({
      workspaceSet: {
        primary: { path: primary, displayName: "primary", isGitRepository: false },
        linked: [{ path: linked, displayName: "linked", isGitRepository: false }]
      },
      prompt: "Compare both workspaces",
      permissionMode: "workspace-write"
    });

    const requests = await fake.requests();
    expect(requests.find((request) => request.method === "thread/start")?.params).toMatchObject({
      cwd: primary,
      developerInstructions: expect.stringContaining("request_user_input")
    });
    expect(requests.find((request) => request.method === "turn/start")?.params).toMatchObject({
      cwd: primary,
      sandboxPolicy: {
        type: "workspaceWrite",
        writableRoots: [primary, linked],
        networkAccess: false
      }
    });
    expect(codex.hasActiveTurn(started.threadId)).toBe(true);
    await codex.interruptTurn(started.threadId, started.turnId);
    expect(codex.hasActiveTurn(started.threadId)).toBe(false);
  });

  it("returns validated structured answers to a pending user input request", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-user-input-"));
    const fake = await createFakeCodex(workspace, true);
    const codex = track(new CodexProcess(fake.command));
    codex.setRunMode("approval-driven");
    const events: ControllerEvent[] = [];
    codex.subscribe((event) => events.push(event));

    await codex.startTurn({
      workspaceSet: {
        primary: { path: workspace, displayName: "primary", isGitRepository: false },
        linked: []
      },
      prompt: "Ask me first",
      permissionMode: "workspace-write"
    });
    await waitFor(() => events.some((event) => event.type === "user_input_requested"));

    expect(() =>
      codex.respondToUserInput("900", { scope: { answers: ["Unknown"] } })
    ).toThrow("did not match an available choice");

    codex.respondToUserInput("900", { scope: { answers: ["Focused"] } });
    await waitFor(async () =>
      (await fake.requests()).some(
        (request) => request.id === 900 && request.result !== undefined
      )
    );

    expect((await fake.requests()).find((request) => request.id === 900)?.result).toEqual({
      answers: { scope: { answers: ["Focused"] } }
    });
    expect(events).toContainEqual({
      type: "user_input_resolved",
      requestId: "900",
      status: "answered"
    });
    expect(events).toContainEqual({
      type: "turn_state",
      threadId: "thread-new",
      turnId: "turn-next",
      status: "running"
    });
  });

  it("dismisses a pending question when app-server resolves it first", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "clw-user-input-resolved-"));
    const fake = await createFakeCodex(workspace, true, true);
    const codex = track(new CodexProcess(fake.command));
    codex.setRunMode("approval-driven");
    const events: ControllerEvent[] = [];
    codex.subscribe((event) => events.push(event));

    await codex.startTurn({
      workspaceSet: {
        primary: { path: workspace, displayName: "primary", isGitRepository: false },
        linked: []
      },
      prompt: "Ask me first",
      permissionMode: "workspace-write"
    });
    await waitFor(() =>
      events.some(
        (event) => event.type === "user_input_resolved" && event.status === "dismissed"
      )
    );

    expect(events).toContainEqual({
      type: "turn_state",
      threadId: "thread-new",
      turnId: "turn-next",
      status: "waiting-for-input"
    });
    expect(events).toContainEqual({
      type: "user_input_resolved",
      requestId: "900",
      status: "dismissed"
    });
    expect(events).toContainEqual({
      type: "turn_state",
      threadId: "thread-new",
      turnId: "turn-next",
      status: "running"
    });
    expect((await fake.requests()).some((request) => request.id === 900)).toBe(false);
  });
});

function track(codex: CodexProcess): CodexProcess {
  running.push(codex);
  return codex;
}

async function createFakeCodex(
  threadWorkspace: string,
  emitUserInput = false,
  resolveUserInput = false
): Promise<{
  command: string;
  requests: () => Promise<Array<{
    id?: number;
    method?: string;
    params?: Record<string, unknown>;
    result?: unknown;
    error?: unknown;
  }>>;
}> {
  const directory = await mkdtemp(join(tmpdir(), "clw-fake-codex-"));
  const command = join(directory, "codex-fake.mjs");
  const logPath = join(directory, "requests.jsonl");
  const script = `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const logPath = ${JSON.stringify(logPath)};
const threadWorkspace = ${JSON.stringify(threadWorkspace)};
const emitUserInput = ${JSON.stringify(emitUserInput)};
const resolveUserInput = ${JSON.stringify(resolveUserInput)};

if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli fake\\n");
  process.exit(0);
}

const reader = createInterface({ input: process.stdin });
reader.on("line", (line) => {
  const request = JSON.parse(line);
  appendFileSync(logPath, JSON.stringify(request) + "\\n");
  if (typeof request.id !== "number" || typeof request.method !== "string") {
    return;
  }
  let result = {};
  if (request.method === "thread/read" || request.method === "thread/resume") {
    result = {
      thread: {
        id: request.params.threadId,
        cwd: threadWorkspace,
        turns: [{
          id: "turn-history",
          status: "completed",
          startedAt: 1,
          completedAt: 2,
          items: [
            { type: "userMessage", id: "user-history", content: [{ type: "text", text: "Stored prompt" }] },
            { type: "agentMessage", id: "assistant-history", text: "Stored answer" }
          ]
        }]
      }
    };
  } else if (request.method === "thread/start") {
    result = { thread: { id: "thread-new", cwd: threadWorkspace, turns: [] } };
  } else if (request.method === "turn/start") {
    result = { turn: { id: "turn-next" } };
  }
  process.stdout.write(JSON.stringify({ id: request.id, result }) + "\\n");
  if (request.method === "turn/start" && emitUserInput) {
    process.stdout.write(JSON.stringify({
      id: 900,
      method: "item/tool/requestUserInput",
      params: {
        threadId: "thread-new",
        turnId: "turn-next",
        itemId: "question-item",
        autoResolutionMs: 30000,
        questions: [{
          id: "scope",
          header: "Scope",
          question: "Which scope should be used?",
          options: [
            { label: "Focused", description: "Change only this feature." },
            { label: "Broad", description: "Update adjacent behavior too." }
          ]
        }]
      }
    }) + "\\n");
    if (resolveUserInput) {
      setTimeout(() => {
        process.stdout.write(JSON.stringify({
          method: "serverRequest/resolved",
          params: { threadId: "thread-new", requestId: 900 }
        }) + "\\n");
      }, 25);
    }
  }
});
`;
  await writeFile(command, script, { mode: 0o700 });
  await chmod(command, 0o700);
  return {
    command,
    async requests() {
      const text = await readFile(logPath, "utf8").catch(() => "");
      return text
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as {
          id?: number;
          method?: string;
          params?: Record<string, unknown>;
          result?: unknown;
          error?: unknown;
        });
    }
  };
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for condition.");
}
