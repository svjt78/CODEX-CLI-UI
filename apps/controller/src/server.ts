import { createServer, type IncomingMessage } from "node:http";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import cookie from "cookie";
import express, { type NextFunction, type Request, type Response } from "express";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import type {
  BootstrapPayload,
  ClientCommand,
  ConversationSummary,
  ControllerEvent,
  RedactedDiagnosticReport
} from "@codex-local/shared";
import { redactRecord } from "@codex-local/shared";
import { CodexProcess } from "./services/codexProcess.js";
import { StateStore } from "./services/stateStore.js";
import { LaunchRunMode, RunModeLockedError } from "./services/runMode.js";
import {
  openDefault,
  openInVSCode,
  pickFolderNative,
  revealInFinder,
  validateWorkspace,
  validateWorkspaceSet
} from "./services/workspace.js";
import { clientErrorMessage, isLoopbackHost } from "./util/http.js";
import { createSessionSecret, secureId } from "./util/ids.js";

const appVersion = "0.1.0";
const cookieName = "clw_session";

const workspacePathSchema = z.object({ path: z.string().min(1) });
const fileActionSchema = z.object({
  workspacePath: z.string().min(1),
  threadId: z.string().min(1),
  path: z.string().optional()
});
const workspaceSetSchema = z.object({
  primaryWorkspacePath: z.string().min(1),
  linkedWorkspacePaths: z.array(z.string().min(1)).max(9)
});
const preferencesSchema = z.object({
  theme: z.enum(["system", "light", "dark"]).optional(),
  permissionMode: z.enum(["read-only", "workspace-write"]).optional(),
  externalEditor: z.enum(["code", "default"]).optional(),
  developerMode: z.boolean().optional(),
  selectedModel: z.string().nullable().optional()
});
const runModeSchema = z.object({
  runMode: z.enum(["approval-driven", "straight-through", "super-straight-through"])
});

export interface ControllerServerOptions {
  port: number;
  host: "127.0.0.1";
}

export async function createControllerServer(options: ControllerServerOptions) {
  const sessionSecret = createSessionSecret();
  const app = express();
  const httpServer = createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const stateStore = new StateStore();
  const codex = new CodexProcess();
  const clients = new Set<WebSocket>();
  const launchRunMode = new LaunchRunMode();

  codex.subscribe((event) => {
    void persistDiagnostic(stateStore, event);
    broadcast(clients, event);
  });

  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));
  app.use((req, res, next) => {
    res.setHeader("Content-Security-Policy", [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self' ws://127.0.0.1:* ws://localhost:*",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'"
    ].join("; "));
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      appVersion,
      codexConnectionState: codex.state,
      codexVersion: codex.codexVersion
    });
  });

  app.get("/api/bootstrap", async (req, res, next) => {
    try {
      if (!isLoopbackHost(req.get("host"))) {
        res.status(403).json({ error: "Controller is local-only." });
        return;
      }
      setSessionCookie(res, sessionSecret);
      if (!codex.codexVersion) {
        await codex.detectVersion();
      }
      const state = await stateStore.load();
      const payload: BootstrapPayload = {
        appVersion,
        controllerHost: `${options.host}:${options.port}`,
        codexVersion: codex.codexVersion,
        codexConnectionState: codex.state,
        runMode: launchRunMode.value,
        recentWorkspaces: state.recentWorkspaces,
        preferences: state.preferences,
        templates: state.templates,
        diagnostics: state.diagnostics
      };
      res.json(payload);
    } catch (error) {
      next(error);
    }
  });

  app.use("/api", requireSession(sessionSecret));

  app.post("/api/run-mode", (req, res, next) => {
    try {
      const requested = runModeSchema.parse(req.body).runMode;
      const selected = launchRunMode.select(requested);
      codex.setRunMode(selected);
      res.json({ runMode: selected });
    } catch (error) {
      if (error instanceof RunModeLockedError) {
        res.status(409).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.post("/api/workspaces/validate", async (req, res, next) => {
    try {
      const { path } = workspacePathSchema.parse(req.body);
      const workspace = await validateWorkspace(path);
      await stateStore.addRecentWorkspace(workspace);
      res.json(workspace);
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/workspaces/pick", async (_req, res, next) => {
    try {
      const selected = await pickFolderNative();
      if (!selected) {
        res.json({ cancelled: true });
        return;
      }
      const workspace = await validateWorkspace(selected);
      await stateStore.addRecentWorkspace(workspace);
      res.json({ cancelled: false, workspace });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/workspaces/recent", async (_req, res, next) => {
    try {
      const state = await stateStore.load();
      res.json({ workspaces: state.recentWorkspaces });
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/workspaces/recent", async (req, res, next) => {
    try {
      const { path } = workspacePathSchema.parse(req.body);
      await stateStore.removeRecentWorkspace(path);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/workspace-sets/validate", async (req, res, next) => {
    try {
      const input = workspaceSetSchema.parse(req.body);
      const workspaceSet = await validateWorkspaceSet(
        input.primaryWorkspacePath,
        input.linkedWorkspacePaths
      );
      for (const workspace of [workspaceSet.primary, ...workspaceSet.linked]) {
        await stateStore.addRecentWorkspace(workspace);
      }
      res.json({ workspaceSet });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/collaboration-modes", async (_req, res, next) => {
    try {
      res.json({ modes: await codex.listCollaborationModes() });
    } catch (error) { next(error); }
  });

  app.put("/api/conversations/:threadId/collaboration-mode", (_req, res) => {
    res.status(410).json({ error: "Mode switching has been removed. Refresh to use the interactive planning and implementation workflow." });
  });

  app.get("/api/models", async (_req, res, next) => {
    try {
      res.json({ models: await codex.listModels() });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/conversations", async (req, res, next) => {
    try {
      const workspacePath = String(req.query.workspacePath ?? "");
      const workspace = await validateWorkspace(workspacePath);
      const result = await codex.listThreads(workspace.path);
      const conversations: ConversationSummary[] = result.data.map((thread) => ({
        id: thread.id,
        workspacePath: thread.cwd,
        title: thread.name ?? firstLine(thread.preview ?? "") ?? "Untitled conversation",
        preview: thread.preview ?? "",
        updatedAt: (thread.updatedAt ?? Date.now() / 1000) * 1000,
        archived: false
      }));
      res.json({ conversations });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/conversations/:threadId/workspaces", async (req, res, next) => {
    try {
      const threadId = String(req.params.threadId);
      const primaryWorkspacePath = String(req.query.primaryWorkspacePath ?? "");
      const primary = await validateWorkspace(primaryWorkspacePath);
      await codex.readThread(threadId, primary.path);
      const storedWorkspaceSet = await stateStore.getThreadWorkspaceSet(threadId);
      const workspaceSet = storedWorkspaceSet ?? { primary, linked: [] };
      if (workspaceSet.primary.path !== primary.path) {
        res.status(409).json({ error: "The conversation belongs to a different primary workspace." });
        return;
      }
      if (!storedWorkspaceSet) {
        await stateStore.setThreadWorkspaceSet(threadId, workspaceSet);
      }
      res.json({ workspaceSet });
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/conversations/:threadId/workspaces", async (req, res, next) => {
    try {
      const threadId = String(req.params.threadId);
      if (codex.hasActiveTurn(threadId)) {
        res.status(409).json({ error: "Wait for the active turn to finish before changing workspaces." });
        return;
      }
      const input = workspaceSetSchema.parse(req.body);
      const workspaceSet = await validateWorkspaceSet(
        input.primaryWorkspacePath,
        input.linkedWorkspacePaths
      );
      const current = await stateStore.getThreadWorkspaceSet(threadId);
      if (current && current.primary.path !== workspaceSet.primary.path) {
        res.status(409).json({ error: "The primary workspace cannot change after a conversation is created." });
        return;
      }
      const history = await codex.readThread(threadId, workspaceSet.primary.path);
      if (history.turnStatus === "running" || history.turnStatus === "waiting-for-approval") {
        res.status(409).json({ error: "Wait for the active turn to finish before changing workspaces." });
        return;
      }
      await stateStore.setThreadWorkspaceSet(threadId, workspaceSet);
      res.json({ workspaceSet });
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/preferences", async (req, res, next) => {
    try {
      const preferences = preferencesSchema.parse(req.body);
      res.json({ preferences: await stateStore.updatePreferences(preferences) });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/diagnostics/report", async (req, res, next) => {
    try {
      const workspacePath = typeof req.query.workspacePath === "string" ? req.query.workspacePath : null;
      const state = await stateStore.load();
      const report: RedactedDiagnosticReport = {
        appVersion,
        codexVersion: codex.codexVersion,
        connectionState: codex.state,
        workspacePath,
        diagnostics: state.diagnostics
      };
      res.json(redactRecord(report as unknown as Record<string, unknown>));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/files/open", async (req, res, next) => {
    try {
      const { workspacePath, threadId, path } = fileActionSchema.required({ path: true }).parse(req.body);
      await assertThreadWorkspaceAccess(stateStore, threadId, workspacePath);
      await openDefault(workspacePath, path);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/files/reveal", async (req, res, next) => {
    try {
      const { workspacePath, threadId, path } = fileActionSchema.required({ path: true }).parse(req.body);
      await assertThreadWorkspaceAccess(stateStore, threadId, workspacePath);
      await revealInFinder(workspacePath, path);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/files/open-code", async (req, res, next) => {
    try {
      const { workspacePath, threadId, path } = fileActionSchema.parse(req.body);
      await assertThreadWorkspaceAccess(stateStore, threadId, workspacePath);
      await openInVSCode(workspacePath, path);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  const staticDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../web/dist");
  if (existsSync(staticDir)) {
    app.use(express.static(staticDir, { index: false }));
    app.get(/.*/, (_req, res) => {
      res.sendFile(join(staticDir, "index.html"));
    });
  } else {
    app.get("/", (_req, res) => {
      res
        .status(503)
        .type("text/plain")
        .send("The web app has not been built yet. Run `npm run build -w apps/web`.");
    });
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = error instanceof z.ZodError ? 400 : 500;
    res.status(status).json({ error: clientErrorMessage(error) });
  });

  httpServer.on("upgrade", (request, socket, head) => {
    if (!request.url?.startsWith("/ws")) {
      socket.destroy();
      return;
    }
    if (
      !launchRunMode.value ||
      !isAllowedWsOrigin(request, options.port) ||
      !hasValidSession(request, sessionSecret)
    ) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  });

  wss.on("connection", (ws) => {
    clients.add(ws);
    send(ws, { type: "connection", state: codex.state });
    ws.on("message", (data) => {
      void handleClientMessage(codex, stateStore, ws, data.toString("utf8"));
    });
    ws.on("close", () => {
      clients.delete(ws);
    });
  });

  return {
    app,
    httpServer,
    codex,
    async listen() {
      await new Promise<void>((resolveListen) => {
        httpServer.listen(options.port, options.host, resolveListen);
      });
    },
    close() {
      codex.stop();
      wss.close();
      httpServer.close();
    }
  };
}

async function handleClientMessage(
  codex: CodexProcess,
  stateStore: StateStore,
  ws: WebSocket,
  raw: string
): Promise<void> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    send(ws, diagnosticEvent("Invalid browser message", "Message was not valid JSON."));
    return;
  }
  const command = parseClientCommand(parsed);
  if (!command) {
    send(ws, diagnosticEvent("Unsupported browser message", "The controller ignored an unknown command."));
    return;
  }
  try {
    if (command.type === "start_turn") {
      if (command.threadId && codex.hasActiveTurn(command.threadId)) {
        throw new Error("Wait for the active turn to finish before starting another turn.");
      }
      const workspaceSet = await validateWorkspaceSet(
        command.primaryWorkspacePath,
        command.linkedWorkspacePaths
      );
      const result = await codex.startTurn({
        workspaceSet,
        threadId: command.threadId,
        prompt: command.prompt,
        permissionMode: command.permissionMode,
        selectedModel: command.selectedModel,
        collaborationMode: "default"
      });
      await stateStore.setThreadWorkspaceSet(result.threadId, workspaceSet);
      await stateStore.setThreadCollaborationMode(result.threadId, "default");
      send(ws, {
        type: "turn_state",
        threadId: result.threadId,
        turnId: result.turnId,
        status: "running"
      });
      return;
    }
    if (command.type === "resume_thread") {
      const workspaceSet = await validateWorkspaceSet(
        command.primaryWorkspacePath,
        command.linkedWorkspacePaths
      );
      const history = await codex.resumeThread(
        command.threadId,
        workspaceSet,
        command.permissionMode,
        command.selectedModel
      );
      send(ws, {
        type: "conversation_loaded",
        history: { ...history, workspaceSet, collaborationMode: await stateStore.getThreadCollaborationMode(command.threadId) }
      });
      await stateStore.setThreadWorkspaceSet(command.threadId, workspaceSet);
      return;
    }
    if (command.type === "read_thread") {
      try {
        const primary = await validateWorkspace(command.primaryWorkspacePath);
        const history = await codex.readThread(command.threadId, primary.path);
        const storedWorkspaceSet = await stateStore.getThreadWorkspaceSet(command.threadId);
        const workspaceSet = storedWorkspaceSet ?? { primary, linked: [] };
        if (workspaceSet.primary.path !== primary.path) {
          throw new Error("This conversation belongs to a different primary workspace.");
        }
        if (!storedWorkspaceSet) {
          await stateStore.setThreadWorkspaceSet(command.threadId, workspaceSet);
        }
        send(ws, {
          type: "history_loaded",
          requestId: command.requestId,
          history: { ...history, workspaceSet, collaborationMode: await stateStore.getThreadCollaborationMode(command.threadId) }
        });
      } catch (error) {
        send(ws, {
          type: "history_load_failed",
          requestId: command.requestId,
          threadId: command.threadId,
          message: clientErrorMessage(error)
        });
      }
      return;
    }
    if (command.type === "steer_turn") {
      await codex.steerTurn(command.threadId, command.turnId, command.prompt);
      return;
    }
    if (command.type === "interrupt_turn") {
      await codex.interruptTurn(command.threadId, command.turnId);
      send(ws, {
        type: "turn_state",
        threadId: command.threadId,
        turnId: command.turnId,
        status: "interrupted"
      });
      return;
    }
    if (command.type === "approval_decision") {
      await codex.respondToApproval(command.approvalId, command.decision);
      return;
    }
    if (command.type === "user_input_response") {
      codex.respondToUserInput(command.requestId, command.answers);
    }
  } catch (error) {
    const message = clientErrorMessage(error);
    if (command.type === "start_turn") {
      send(ws, {
        type: "turn_state",
        threadId: command.threadId,
        status: "failed",
        detail: message
      });
    }
    send(ws, diagnosticEvent("Controller command failed", message));
  }
}

export function parseClientCommand(value: unknown): ClientCommand | null {
  const schema = z.discriminatedUnion("type", [
    z.object({
      type: z.literal("start_turn"),
      collaborationMode: z.enum(["default", "plan"]).optional(),
      primaryWorkspacePath: z.string().min(1),
      linkedWorkspacePaths: z.array(z.string().min(1)).max(9),
      threadId: z.string().optional(),
      prompt: z.string().min(1),
      permissionMode: z.enum(["read-only", "workspace-write"]),
      selectedModel: z.string().nullable().optional()
    }),
    z.object({
      type: z.literal("resume_thread"),
      primaryWorkspacePath: z.string().min(1),
      linkedWorkspacePaths: z.array(z.string().min(1)).max(9),
      threadId: z.string().min(1),
      permissionMode: z.enum(["read-only", "workspace-write"]),
      selectedModel: z.string().nullable().optional()
    }),
    z.object({
      type: z.literal("read_thread"),
      requestId: z.string().min(1),
      primaryWorkspacePath: z.string().min(1),
      threadId: z.string().min(1)
    }),
    z.object({
      type: z.literal("steer_turn"),
      threadId: z.string().min(1),
      turnId: z.string().min(1),
      prompt: z.string().min(1)
    }),
    z.object({
      type: z.literal("interrupt_turn"),
      threadId: z.string().min(1),
      turnId: z.string().min(1)
    }),
    z.object({
      type: z.literal("approval_decision"),
      approvalId: z.string().min(1),
      decision: z.enum(["approve", "reject", "cancel"])
    }),
    z.object({
      type: z.literal("user_input_response"),
      requestId: z.string().min(1).max(128),
      answers: z.record(
        z.string().min(1).max(128),
        z.object({ answers: z.array(z.string().min(1).max(10_000)).length(1) })
      )
    })
  ]);
  const result = schema.safeParse(value);
  return result.success ? result.data : null;
}

function setSessionCookie(res: Response, sessionSecret: string): void {
  res.setHeader(
    "Set-Cookie",
    cookie.serialize(cookieName, sessionSecret, {
      httpOnly: true,
      sameSite: "strict",
      secure: false,
      path: "/",
      maxAge: 60 * 60 * 12
    })
  );
}

function requireSession(sessionSecret: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!isLoopbackHost(req.get("host"))) {
      res.status(403).json({ error: "Controller is local-only." });
      return;
    }
    if (!hasValidSession(req, sessionSecret)) {
      res.status(401).json({ error: "Controller session is not established. Reload the local app." });
      return;
    }
    next();
  };
}

function hasValidSession(req: Request | IncomingMessage, sessionSecret: string): boolean {
  const cookieHeader = req.headers.cookie;
  const header = Array.isArray(cookieHeader) ? cookieHeader.join("; ") : cookieHeader;
  const parsed = cookie.parse(header ?? "");
  return parsed[cookieName] === sessionSecret;
}

function isAllowedWsOrigin(request: IncomingMessage, port: number): boolean {
  const origin = request.headers.origin;
  if (!origin) {
    return false;
  }
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}

function broadcast(clients: Set<WebSocket>, event: ControllerEvent): void {
  for (const client of clients) {
    send(client, event);
  }
}

function send(ws: WebSocket, event: ControllerEvent): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(event));
  }
}

function diagnosticEvent(message: string, detail: string): ControllerEvent {
  return {
    type: "diagnostic",
    entry: {
      id: secureId("browser"),
      level: "error",
      message,
      detail,
      createdAt: Date.now()
    }
  };
}

async function persistDiagnostic(stateStore: StateStore, event: ControllerEvent): Promise<void> {
  if (event.type === "diagnostic") {
    await stateStore.addDiagnostic(event.entry);
  }
}

async function assertThreadWorkspaceAccess(
  stateStore: StateStore,
  threadId: string,
  workspacePath: string
): Promise<void> {
  const workspace = await validateWorkspace(workspacePath);
  const workspaceSet = await stateStore.getThreadWorkspaceSet(threadId);
  const selectedPaths = workspaceSet
    ? [workspaceSet.primary.path, ...workspaceSet.linked.map((linked) => linked.path)]
    : [];
  if (!selectedPaths.includes(workspace.path)) {
    throw new Error("The selected path does not belong to this conversation's workspace set.");
  }
}

function firstLine(value: string): string | null {
  const line = value.split(/\r?\n/, 1)[0]?.trim();
  return line && line.length > 0 ? line : null;
}
