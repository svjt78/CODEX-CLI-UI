import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

test("loads the PWA shell", async ({ page }) => {
  const workspace = await mkdtemp(join(tmpdir(), "clw-ui-workspace-"));
  await writeFile(join(workspace, "README.md"), "# UI workspace\n");
  const canonicalWorkspace = await realpath(workspace);

  await page.goto("/");
  const launchDialog = page.getByRole("dialog", { name: "Choose how this run handles approvals" });
  if (await launchDialog.isVisible().catch(() => false)) {
    await launchDialog.getByRole("button", { name: /Approval driven/ }).click();
  }
  await expect(page.getByText("Codex Local")).toBeVisible();
  await expect(page.locator(".right-panel")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Files" })).toHaveCount(0);
  await expect(page.getByText("No changed files for this turn.")).toHaveCount(0);
  const workspaceInput = page.getByLabel("Workspace path");
  await expect(workspaceInput).toBeVisible();
  await workspaceInput.fill(workspace);
  await expect(workspaceInput).toHaveValue(workspace);
  await expect(page.getByRole("button", { name: "Use path" })).toBeVisible();
  await page.getByRole("button", { name: "Use path" }).click();
  await expect(page.getByRole("heading", { name: basename(canonicalWorkspace) })).toBeVisible();
  await expect(page.locator(".topbar p")).toContainText(canonicalWorkspace);
  await expect(page.locator(".status-row").getByText("Codex ready")).toBeVisible();

  const selectedModeText = await page.locator(".status-row").textContent();
  const attemptedMode = selectedModeText?.includes("Approval driven")
    ? "straight-through"
    : "approval-driven";
  const changeStatus = await page.evaluate(async (runMode) => {
    const response = await fetch("/api/run-mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ runMode })
    });
    return response.status;
  }, attemptedMode);
  expect(changeStatus).toBe(409);
});

test("requires a launch-scoped run mode before connecting", async ({ page }) => {
  let selectedRunMode: unknown = null;

  await page.addInitScript(() => {
    class FakeWebSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readyState = FakeWebSocket.OPEN;

      constructor(_url: string) {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }

      send() {}

      close() {
        this.readyState = FakeWebSocket.CLOSED;
        this.dispatchEvent(new CloseEvent("close"));
      }
    }

    Object.defineProperty(window, "WebSocket", { value: FakeWebSocket });
  });

  await routeBootstrap(page, null, "read-only");
  await routeModels(page, []);
  await page.route("**/api/run-mode", async (route) => {
    selectedRunMode = route.request().postDataJSON();
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ runMode: "super-straight-through" })
    });
  });

  await page.goto("/");
  const dialog = page.getByRole("dialog", { name: "Choose how this run handles approvals" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Approval driven/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Straight-through/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Super-straight-through/ })).toContainText(
    "Network and outside-workspace access stay blocked"
  );
  await expect(page.getByLabel("Workspace path")).toBeVisible();
  await dialog.getByRole("button", { name: /Super-straight-through/ }).click();

  await expect(dialog).toBeHidden();
  await expect.poll(() => JSON.stringify(selectedRunMode)).toBe('{"runMode":"super-straight-through"}');
  await expect(page.locator(".status-row")).toContainText("Super-straight-through");
  await expect(page.locator(".status-row")).toContainText("workspace-write");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.locator(".settings-grid")).toContainText("Locked until the local controller restarts.");
  await expect(page.locator(".settings-grid")).toContainText(
    "locks workspace-write for this controller launch without changing your saved preference"
  );
  await expect(page.getByRole("button", { name: "workspace-write" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "read-only" })).toBeDisabled();
});

test("loads saved messages when a history row is selected", async ({ page }) => {
  const workspace = await mkdtemp(join(tmpdir(), "clw-ui-history-"));
  const canonicalWorkspace = await realpath(workspace);
  const linkedWorkspace = await realpath(await mkdtemp(join(tmpdir(), "clw-ui-history-linked-")));

  await page.addInitScript((roots) => {
    (window as unknown as { __historyCommands: unknown[] }).__historyCommands = [];
    class FakeWebSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readyState = FakeWebSocket.OPEN;

      constructor(_url: string) {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }

      send(data: string) {
        const command = JSON.parse(data) as { type?: string; requestId?: string; threadId?: string };
        if (command.type !== "read_thread") {
          return;
        }
        (window as unknown as { __historyCommands: unknown[] }).__historyCommands.push(command);
        setTimeout(() => {
          this.dispatchEvent(
            new MessageEvent("message", {
              data: JSON.stringify({
                type: "history_loaded",
                requestId: command.requestId,
                history: {
                  threadId: command.threadId ?? "thread-history",
                  turnId: "turn-history",
                  turnStatus: "completed",
                  messages: [
                    {
                      id: "user-history",
                      role: "user",
                      text: "Review this workspace",
                      createdAt: Date.now()
                    },
                    {
                      id: "assistant-history",
                      role: "assistant",
                      text: "This is the saved answer.",
                      createdAt: Date.now()
                    }
                  ],
                  workspaceSet: {
                    primary: {
                      path: roots.primary,
                      displayName: "History primary",
                      isGitRepository: false
                    },
                    linked: [
                      {
                        path: roots.linked,
                        displayName: "History linked",
                        isGitRepository: false
                      }
                    ]
                  },
                  activities: [
                    {
                      id: "cmd-history",
                      kind: "command",
                      title: "rg --files",
                      status: "completed",
                      output: "README.md"
                    }
                  ]
                }
              })
            })
          );
        }, 75);
      }

      close() {
        this.readyState = FakeWebSocket.CLOSED;
        this.dispatchEvent(new CloseEvent("close"));
      }
    }

    Object.defineProperty(window, "WebSocket", { value: FakeWebSocket });
  }, { primary: canonicalWorkspace, linked: linkedWorkspace });

  await routeBootstrap(page, "super-straight-through");
  await routeWorkspace(page, canonicalWorkspace);
  await page.route("**/api/conversations?**", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        conversations: [
          {
            id: "thread-history",
            workspacePath: canonicalWorkspace,
            title: "Previous analysis",
            preview: "Review this workspace",
            updatedAt: Date.now(),
            archived: false
          }
        ]
      })
    });
  });
  await routeModels(page, []);

  await page.goto("/");
  await page.getByLabel("Workspace path").fill(canonicalWorkspace);
  await page.getByRole("button", { name: "Use path" }).click();
  await page.getByRole("button", { name: /Previous analysis/ }).click();

  await expect(page.getByRole("status")).toContainText("Loading Previous analysis");
  await expect(page.locator(".turn-status-banner")).toContainText("Completed");
  await expect(page.locator(".last-instruction")).toContainText("Review this workspace");
  await expect(page.locator(".final-response-body")).toContainText("This is the saved answer.");
  await expect(page.locator(".activity-summary")).toContainText("1 recorded step");
  await expect(page.getByLabel("Conversation workspaces")).toContainText("History linked");
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.stringify((window as unknown as { __historyCommands: unknown[] }).__historyCommands)
      )
    )
    .toContain('"type":"read_thread"');
});

test("preserves visible history and supports failure, dismiss, retry, and stale responses", async ({ page }) => {
  const workspace = await mkdtemp(join(tmpdir(), "clw-ui-history-recovery-"));
  const canonicalWorkspace = await realpath(workspace);

  await page.addInitScript(() => {
    class FakeWebSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readyState = FakeWebSocket.OPEN;
      targetAttempts = 0;

      constructor(_url: string) {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }

      send(data: string) {
        const command = JSON.parse(data) as { type?: string; requestId?: string; threadId?: string };
        if (command.type !== "read_thread" || !command.requestId || !command.threadId) {
          return;
        }
        const respond = (payload: unknown, delay: number) => {
          setTimeout(() => {
            this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(payload) }));
          }, delay);
        };
        const history = (answer: string) => ({
          threadId: command.threadId,
          turnId: `turn-${command.threadId}`,
          turnStatus: "completed",
          messages: [
            {
              id: `user-${command.threadId}`,
              role: "user",
              text: `Prompt for ${command.threadId}`,
              createdAt: Date.now()
            },
            {
              id: `assistant-${command.threadId}`,
              role: "assistant",
              text: answer,
              createdAt: Date.now()
            }
          ],
          activities: []
        });

        if (command.threadId === "thread-current") {
          respond(
            { type: "history_loaded", requestId: command.requestId, history: history("Current answer") },
            25
          );
          return;
        }

        this.targetAttempts += 1;
        if (this.targetAttempts === 1) {
          respond(
            {
              type: "history_load_failed",
              requestId: command.requestId,
              threadId: command.threadId,
              message: "Stored conversation is temporarily unavailable."
            },
            100
          );
          respond(
            { type: "history_loaded", requestId: command.requestId, history: history("Stale answer") },
            300
          );
          return;
        }
        if (this.targetAttempts === 2) {
          respond(
            {
              type: "history_load_failed",
              requestId: command.requestId,
              threadId: command.threadId,
              message: "Retry the stored conversation."
            },
            50
          );
          return;
        }
        respond(
          { type: "history_loaded", requestId: command.requestId, history: history("Recovered answer") },
          50
        );
      }

      close() {
        this.readyState = FakeWebSocket.CLOSED;
        this.dispatchEvent(new CloseEvent("close"));
      }
    }

    Object.defineProperty(window, "WebSocket", { value: FakeWebSocket });
  });

  await routeBootstrap(page, "super-straight-through");
  await routeWorkspace(page, canonicalWorkspace);
  await page.route("**/api/conversations?**", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        conversations: [
          {
            id: "thread-current",
            workspacePath: canonicalWorkspace,
            title: "Current history",
            preview: "Current",
            updatedAt: Date.now(),
            archived: false
          },
          {
            id: "thread-target",
            workspacePath: canonicalWorkspace,
            title: "Target history",
            preview: "Target",
            updatedAt: Date.now() - 1,
            archived: false
          }
        ]
      })
    });
  });
  await routeModels(page, []);

  await page.goto("/");
  await page.getByLabel("Workspace path").fill(canonicalWorkspace);
  await page.getByRole("button", { name: "Use path" }).click();
  await page.getByRole("button", { name: /Current history/ }).click();
  await expect(page.locator(".final-response-body")).toContainText("Current answer");

  await page.getByRole("button", { name: /Target history/ }).click();
  await expect(page.getByRole("status")).toContainText("Loading Target history");
  await expect(page.locator(".final-response-body")).toContainText("Current answer");
  await expect(page.getByRole("alert")).toContainText("Stored conversation is temporarily unavailable.");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.locator(".history-load-banner")).toHaveCount(0);
  await page.waitForTimeout(350);
  await expect(page.locator(".final-response-body")).toContainText("Current answer");
  await expect(page.locator(".final-response-body")).not.toContainText("Stale answer");

  await page.getByRole("button", { name: /Target history/ }).click();
  await expect(page.getByRole("alert")).toContainText("Retry the stored conversation.");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator(".final-response-body")).toContainText("Recovered answer");
  await expect(page.locator(".history-load-banner")).toHaveCount(0);
});

test("does not duplicate a prompt when Codex echoes the user message", async ({ page }) => {
  const workspace = await mkdtemp(join(tmpdir(), "clw-ui-dedupe-"));
  const canonicalWorkspace = await realpath(workspace);
  const prompt = "Summarize the deck";

  await page.addInitScript(() => {
    class FakeWebSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readyState = FakeWebSocket.OPEN;

      constructor(_url: string) {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }

      send(data: string) {
        const command = JSON.parse(data) as { type?: string; prompt?: string };
        if (command.type === "start_turn" && command.prompt) {
          setTimeout(() => {
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  type: "message",
                  message: {
                    id: "server-confirmed-user-message",
                    role: "user",
                    text: command.prompt,
                    createdAt: Date.now()
                  }
                })
              })
            );
          }, 25);
        }
      }

      close() {
        this.readyState = FakeWebSocket.CLOSED;
        this.dispatchEvent(new CloseEvent("close"));
      }
    }

    Object.defineProperty(window, "WebSocket", { value: FakeWebSocket });
  });

  await page.route("**/api/bootstrap", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        appVersion: "test",
        controllerHost: "127.0.0.1:5174",
        codexVersion: "codex-cli test",
        codexConnectionState: "ready",
        runMode: "approval-driven",
        recentWorkspaces: [],
        preferences: {
          theme: "system",
          permissionMode: "workspace-write",
          externalEditor: "code",
          developerMode: false,
          selectedModel: null
        },
        templates: [],
        diagnostics: []
      })
    });
  });
  await page.route("**/api/workspaces/validate", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        path: canonicalWorkspace,
        displayName: basename(canonicalWorkspace),
        isGitRepository: false,
        warning: "This folder is not a Git repository. Diffs will use workspace snapshots."
      })
    });
  });
  await page.route("**/api/conversations?**", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ conversations: [] })
    });
  });
  await page.route("**/api/models", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ models: [] })
    });
  });

  await page.goto("/");
  await page.getByLabel("Workspace path").fill(canonicalWorkspace);
  await page.getByRole("button", { name: "Use path" }).click();
  await expect(page.getByRole("heading", { name: basename(canonicalWorkspace) })).toBeVisible();
  await page.getByPlaceholder("Send instructions to Codex").fill(prompt);
  await page.getByRole("button", { name: "Send" }).click();

  await expect(page.locator(".message-user")).toHaveCount(1);
  await expect(page.locator(".message-user")).toContainText(prompt);
  await page.waitForTimeout(100);
  await expect(page.locator(".message-user")).toHaveCount(1);
  await expect(page.locator(".message-user")).toContainText(prompt);
});

test("leaves optimistic running state when a turn fails to start", async ({ page }) => {
  const workspace = await mkdtemp(join(tmpdir(), "clw-ui-turn-failure-"));
  const canonicalWorkspace = await realpath(workspace);

  await page.addInitScript(() => {
    class FakeWebSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readyState = FakeWebSocket.OPEN;

      constructor(_url: string) {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }

      send(data: string) {
        const command = JSON.parse(data) as { type?: string };
        if (command.type === "start_turn") {
          setTimeout(() => {
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  type: "turn_state",
                  status: "failed",
                  detail: "The stored conversation could not be resumed."
                })
              })
            );
          }, 25);
        }
      }

      close() {
        this.readyState = FakeWebSocket.CLOSED;
        this.dispatchEvent(new CloseEvent("close"));
      }
    }

    Object.defineProperty(window, "WebSocket", { value: FakeWebSocket });
  });

  await routeBootstrap(page, "super-straight-through");
  await routeWorkspace(page, canonicalWorkspace);
  await routeConversations(page);
  await routeModels(page, []);

  await page.goto("/");
  await page.getByLabel("Workspace path").fill(canonicalWorkspace);
  await page.getByRole("button", { name: "Use path" }).click();
  await page.getByPlaceholder("Send instructions to Codex").fill("Continue the work");
  await page.getByRole("button", { name: "Send" }).click();

  await expect(page.locator(".status-row")).toContainText("failed");
  await expect(page.locator(".error-banner")).toContainText(
    "The stored conversation could not be resumed."
  );
});

test("shows a clear completed final response with activity collapsed", async ({ page }) => {
  const workspace = await mkdtemp(join(tmpdir(), "clw-ui-final-response-"));
  const canonicalWorkspace = await realpath(workspace);
  const prompt = "Summarize the deck";

  await page.addInitScript(() => {
    class FakeWebSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readyState = FakeWebSocket.OPEN;

      constructor(_url: string) {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }

      send(data: string) {
        const command = JSON.parse(data) as { type?: string };
        if (command.type !== "start_turn") {
          return;
        }
        setTimeout(() => {
          this.dispatchEvent(
            new MessageEvent("message", {
              data: JSON.stringify({
                type: "activity",
                item: {
                  id: "reasoning-1",
                  kind: "status",
                  title: "Reasoning",
                  status: "completed",
                  detail: "internal notes",
                  startedAt: Date.now(),
                  completedAt: Date.now()
                }
              })
            })
          );
          this.dispatchEvent(
            new MessageEvent("message", {
              data: JSON.stringify({
                type: "activity",
                item: {
                  id: "command-1",
                  kind: "command",
                  title: "/bin/zsh -lc rg --files",
                  status: "completed",
                  output: "README.md",
                  startedAt: Date.now(),
                  completedAt: Date.now()
                }
              })
            })
          );
          this.dispatchEvent(
            new MessageEvent("message", {
              data: JSON.stringify({
                type: "message_delta",
                id: "assistant-1",
                delta: "# Deck summary\n\nThe deck is a one-slide discovery scope."
              })
            })
          );
        }, 100);
        setTimeout(() => {
          this.dispatchEvent(
            new MessageEvent("message", {
              data: JSON.stringify({
                type: "turn_state",
                threadId: "thread-1",
                turnId: "turn-1",
                status: "completed"
              })
            })
          );
        }, 600);
      }

      close() {
        this.readyState = FakeWebSocket.CLOSED;
        this.dispatchEvent(new CloseEvent("close"));
      }
    }

    Object.defineProperty(window, "WebSocket", { value: FakeWebSocket });
  });

  await routeBootstrap(page);
  await routeWorkspace(page, canonicalWorkspace);
  await routeConversations(page);
  await routeModels(page, []);

  await page.goto("/");
  await page.getByLabel("Workspace path").fill(canonicalWorkspace);
  await page.getByRole("button", { name: "Use path" }).click();
  await page.getByPlaceholder("Send instructions to Codex").fill(prompt);
  await page.getByRole("button", { name: "Send" }).click();

  await expect(page.getByText("Codex is working")).toBeVisible();
  await expect(page.locator(".turn-status-banner")).toContainText("Completed");
  await expect(page.locator(".final-response-header")).toContainText("Final response");
  await expect(page.locator(".final-response-body")).toContainText("The deck is a one-slide discovery scope.");
  await expect(page.locator(".activity-summary")).toContainText("1 internal update hidden");
  await expect(page.locator(".activity-list")).not.toContainText("internal notes");
  await expect
    .poll(async () => page.locator("details.activity-drawer").evaluate((node) => (node as HTMLDetailsElement).open))
    .toBe(false);
});

test("saves selected model and sends it with a new turn", async ({ page }) => {
  const workspace = await mkdtemp(join(tmpdir(), "clw-ui-model-"));
  const canonicalWorkspace = await realpath(workspace);
  let preferencePatch: unknown = null;

  await page.addInitScript(() => {
    (window as unknown as { __lastCommand: unknown }).__lastCommand = null;
    class FakeWebSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readyState = FakeWebSocket.OPEN;

      constructor(_url: string) {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }

      send(data: string) {
        (window as unknown as { __lastCommand: unknown }).__lastCommand = JSON.parse(data) as unknown;
      }

      close() {
        this.readyState = FakeWebSocket.CLOSED;
        this.dispatchEvent(new CloseEvent("close"));
      }
    }

    Object.defineProperty(window, "WebSocket", { value: FakeWebSocket });
  });

  await routeBootstrap(page);
  await routeWorkspace(page, canonicalWorkspace);
  await routeConversations(page);
  await routeModels(page, [
    {
      id: "gpt-5.5",
      value: "gpt-5.5",
      displayName: "GPT 5.5",
      description: "General model",
      isDefault: true,
      hidden: false,
      supportsPersonality: true,
      supportedReasoningEfforts: ["medium"]
    },
    {
      id: "sol",
      value: "sol",
      displayName: "Sol",
      description: "Alternative model",
      isDefault: false,
      hidden: false,
      supportsPersonality: true,
      supportedReasoningEfforts: ["high"]
    }
  ]);
  await page.route("**/api/preferences", async (route) => {
    preferencePatch = route.request().postDataJSON();
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        preferences: {
          theme: "system",
          permissionMode: "workspace-write",
          externalEditor: "code",
          developerMode: false,
          selectedModel: "sol"
        }
      })
    });
  });

  await page.goto("/");
  await page.locator(".topbar").getByLabel("Model").selectOption("sol");
  await expect.poll(() => JSON.stringify(preferencePatch)).toContain('"selectedModel":"sol"');
  await page.getByLabel("Workspace path").fill(canonicalWorkspace);
  await page.getByRole("button", { name: "Use path" }).click();
  await page.getByPlaceholder("Send instructions to Codex").fill("Summarize the deck");
  await page.getByRole("button", { name: "Send" }).click();

  await expect
    .poll(async () =>
      page.evaluate(() => (window as unknown as { __lastCommand: { selectedModel?: string } }).__lastCommand?.selectedModel)
    )
    .toBe("sol");
});

test("returns to running after an approval is approved", async ({ page }) => {
  const workspace = await mkdtemp(join(tmpdir(), "clw-ui-approval-"));
  const canonicalWorkspace = await realpath(workspace);

  await page.addInitScript(() => {
    class FakeWebSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readyState = FakeWebSocket.OPEN;

      constructor(_url: string) {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }

      send(data: string) {
        const command = JSON.parse(data) as { type?: string; decision?: string };
        if (command.type === "start_turn") {
          setTimeout(() => {
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  type: "turn_state",
                  threadId: "thread-approval",
                  turnId: "turn-approval",
                  status: "running"
                })
              })
            );
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  type: "approval_requested",
                  approval: {
                    id: "approval-1",
                    protocolRequestId: "approval-1",
                    kind: "command",
                    threadId: "thread-approval",
                    turnId: "turn-approval",
                    itemId: "cmd-1",
                    title: "Command approval required",
                    action: "Run local command",
                    target: "/tmp",
                    status: "pending",
                    raw: {},
                    createdAt: Date.now()
                  }
                })
              })
            );
          }, 50);
        }
        if (command.type === "approval_decision" && command.decision === "approve") {
          setTimeout(() => {
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  type: "approval_resolved",
                  approvalId: "approval-1",
                  status: "approved"
                })
              })
            );
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  type: "turn_state",
                  threadId: "thread-approval",
                  turnId: "turn-approval",
                  status: "running"
                })
              })
            );
          }, 50);
        }
      }

      close() {
        this.readyState = FakeWebSocket.CLOSED;
        this.dispatchEvent(new CloseEvent("close"));
      }
    }

    Object.defineProperty(window, "WebSocket", { value: FakeWebSocket });
  });

  await routeBootstrap(page);
  await routeWorkspace(page, canonicalWorkspace);
  await routeConversations(page);
  await routeModels(page, []);

  await page.goto("/");
  await page.getByLabel("Workspace path").fill(canonicalWorkspace);
  await page.getByRole("button", { name: "Use path" }).click();
  await page.getByPlaceholder("Send instructions to Codex").fill("Make the change");
  await page.getByRole("button", { name: "Send" }).click();

  await expect(page.locator(".turn-status-banner")).toContainText("Waiting for approval");
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.locator(".turn-status-banner")).toContainText("Codex is working");
  await expect(page.locator(".status-row")).toContainText("running");
});

test("submits multiple-choice user input as one structured response", async ({ page }) => {
  const workspace = await mkdtemp(join(tmpdir(), "clw-ui-user-input-"));
  const canonicalWorkspace = await realpath(workspace);

  await page.addInitScript(() => {
    (window as unknown as { __lastUserInputCommand?: unknown }).__lastUserInputCommand = undefined;
    class FakeWebSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readyState = FakeWebSocket.OPEN;

      constructor(_url: string) {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }

      send(data: string) {
        const command = JSON.parse(data) as { type?: string };
        if (command.type === "start_turn") {
          setTimeout(() => {
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  type: "turn_state",
                  threadId: "thread-input",
                  turnId: "turn-input",
                  status: "running"
                })
              })
            );
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  type: "user_input_requested",
                  request: {
                    id: "request-input",
                    protocolRequestId: 77,
                    threadId: "thread-input",
                    turnId: "turn-input",
                    itemId: "item-input",
                    autoResolutionMs: 60_000,
                    status: "pending",
                    createdAt: Date.now(),
                    questions: [
                      {
                        id: "scope",
                        header: "Scope",
                        question: "Which scope should be used?",
                        isOther: false,
                        isSecret: false,
                        options: [
                          { label: "Focused", description: "Change only this feature." },
                          { label: "Broad", description: "Update adjacent behavior too." }
                        ]
                      },
                      {
                        id: "credential",
                        header: "Credential",
                        question: "How should the credential be supplied?",
                        isOther: true,
                        isSecret: true,
                        options: [
                          { label: "Environment", description: "Read it from the process environment." },
                          { label: "Keychain", description: "Read it from the system keychain." }
                        ]
                      }
                    ]
                  }
                })
              })
            );
          }, 50);
        }
        if (command.type === "user_input_response") {
          (window as unknown as { __lastUserInputCommand?: unknown }).__lastUserInputCommand = command;
          setTimeout(() => {
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  type: "user_input_resolved",
                  requestId: "request-input",
                  status: "answered"
                })
              })
            );
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  type: "turn_state",
                  threadId: "thread-input",
                  turnId: "turn-input",
                  status: "running"
                })
              })
            );
          }, 20);
        }
      }

      close() {
        this.readyState = FakeWebSocket.CLOSED;
        this.dispatchEvent(new CloseEvent("close"));
      }
    }

    Object.defineProperty(window, "WebSocket", { value: FakeWebSocket });
  });

  await routeBootstrap(page);
  await routeWorkspace(page, canonicalWorkspace);
  await routeConversations(page);
  await routeModels(page, []);

  await page.goto("/");
  await page.getByLabel("Workspace path").fill(canonicalWorkspace);
  await page.getByRole("button", { name: "Use path" }).click();
  await page.getByPlaceholder("Send instructions to Codex").fill("Ask before changing anything");
  await page.getByRole("button", { name: "Send" }).click();

  await expect(page.locator(".turn-status-banner")).toContainText("Codex needs your input");
  await expect(page.getByText(/Suggested response window:/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit answers" })).toBeDisabled();
  await page.getByRole("group", { name: "Which scope should be used?" }).getByLabel("Focused").check();
  await page.getByRole("group", { name: "How should the credential be supplied?" }).getByLabel("Other").check();
  const customAnswer = page.getByLabel("Credential custom answer");
  await expect(customAnswer).toHaveAttribute("type", "password");
  await customAnswer.fill("temporary-secret");
  await page.getByRole("button", { name: "Submit answers" }).click();

  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __lastUserInputCommand?: unknown }).__lastUserInputCommand
      )
    )
    .toEqual({
      type: "user_input_response",
      requestId: "request-input",
      answers: {
        scope: { answers: ["Focused"] },
        credential: { answers: ["temporary-secret"] }
      }
    });
  await expect(page.locator(".turn-status-banner")).toContainText("Codex is working");
  await expect(page.getByText("temporary-secret")).toHaveCount(0);
});

test("adds a linked workspace to one conversation and sends every selected root", async ({ page }) => {
  const primary = await realpath(await mkdtemp(join(tmpdir(), "clw-ui-primary-")));
  const linked = await realpath(await mkdtemp(join(tmpdir(), "clw-ui-linked-")));

  await page.addInitScript(() => {
    (window as unknown as { __lastCommand?: unknown }).__lastCommand = undefined;
    class FakeWebSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;
      readyState = FakeWebSocket.OPEN;

      constructor(_url: string) {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }

      send(data: string) {
        (window as unknown as { __lastCommand?: unknown }).__lastCommand = JSON.parse(data);
      }

      close() {
        this.readyState = FakeWebSocket.CLOSED;
      }
    }
    Object.defineProperty(window, "WebSocket", { value: FakeWebSocket });
  });

  await routeBootstrap(page);
  await routeWorkspace(page, primary);
  await routeConversations(page);
  await routeModels(page, []);
  await page.route("**/api/workspaces/pick", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        cancelled: false,
        workspace: {
          path: linked,
          displayName: basename(linked),
          isGitRepository: false
        }
      })
    });
  });
  await page.route("**/api/workspace-sets/validate", async (route) => {
    const body = route.request().postDataJSON() as {
      primaryWorkspacePath: string;
      linkedWorkspacePaths: string[];
    };
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        workspaceSet: {
          primary: {
            path: body.primaryWorkspacePath,
            displayName: basename(body.primaryWorkspacePath),
            isGitRepository: false
          },
          linked: body.linkedWorkspacePaths.map((path) => ({
            path,
            displayName: basename(path),
            isGitRepository: false
          }))
        }
      })
    });
  });

  await page.goto("/");
  await page.getByLabel("Workspace path").fill(primary);
  await page.getByRole("button", { name: "Use path" }).click();
  await page.getByRole("button", { name: "Add workspace" }).click();

  const workspaceSet = page.getByLabel("Conversation workspaces");
  await expect(workspaceSet).toContainText("Primary");
  await expect(workspaceSet).toContainText(basename(linked));

  await page.getByPlaceholder("Send instructions to Codex").fill("Compare both roots");
  await page.getByRole("button", { name: "Send" }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.stringify((window as unknown as { __lastCommand?: unknown }).__lastCommand)
      )
    )
    .toContain(`"linkedWorkspacePaths":["${linked}"]`);
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.stringify((window as unknown as { __lastCommand?: unknown }).__lastCommand)
      )
    )
    .toContain(`"primaryWorkspacePath":"${primary}"`);
});

async function routeBootstrap(
  page: Page,
  runMode: "approval-driven" | "straight-through" | "super-straight-through" | null = "approval-driven",
  permissionMode: "read-only" | "workspace-write" = "workspace-write"
) {
  await page.route("**/api/bootstrap", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        appVersion: "test",
        controllerHost: "127.0.0.1:5174",
        codexVersion: "codex-cli test",
        codexConnectionState: "ready",
        runMode,
        recentWorkspaces: [],
        preferences: {
          theme: "system",
          permissionMode,
          externalEditor: "code",
          developerMode: false,
          selectedModel: null
        },
        templates: [],
        diagnostics: []
      })
    });
  });
}

async function routeWorkspace(page: Page, canonicalWorkspace: string) {
  await page.route("**/api/workspaces/validate", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        path: canonicalWorkspace,
        displayName: basename(canonicalWorkspace),
        isGitRepository: false,
        warning: "This folder is not a Git repository. Diffs will use workspace snapshots."
      })
    });
  });
}

async function routeConversations(page: Page) {
  await page.route("**/api/conversations?**", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ conversations: [] })
    });
  });
}

async function routeModels(page: Page, models: unknown[]) {
  await page.route("**/api/models", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ models })
    });
  });
}
