import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

async function run(command: string, args: string[]) {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      shell: false,
      timeout: 15_000,
      maxBuffer: 1024 * 1024
    });
    return { ok: true, output: `${stdout}${stderr}`.trim() };
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}

const checks = [
  ["node", ["--version"]],
  ["npm", ["--version"]],
  ["codex", ["--version"]],
  ["codex", ["app-server", "--help"]]
] as const;

for (const [command, args] of checks) {
  const result = await run(command, [...args]);
  const label = `${command} ${args.join(" ")}`.trim();
  console.log(`${result.ok ? "OK" : "FAIL"} ${label}`);
  if (result.output) {
    console.log(result.output.split("\n").slice(0, 6).join("\n"));
  }
}

