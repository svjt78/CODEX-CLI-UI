import { createControllerServer } from "./server.js";

const port = Number(process.env.CODEX_LOCAL_WORKSPACE_PORT ?? "5174");
const host = "127.0.0.1" as const;

const server = await createControllerServer({ port, host });
await server.codex.detectVersion();
await server.listen();

console.log(`Codex Local Workspace is running at http://${host}:${port}`);
console.log("The controller is bound to 127.0.0.1 and uses an HttpOnly per-launch session cookie.");

process.on("SIGINT", () => {
  server.close();
  process.exit(0);
});

process.on("SIGTERM", () => {
  server.close();
  process.exit(0);
});

