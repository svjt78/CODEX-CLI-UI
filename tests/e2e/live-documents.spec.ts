import { expect, test } from "@playwright/test";
import { copyFile, mkdtemp, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);

// Opt-in, real model and real filesystem. Never uses the user's business workspace.
test("Super-straight-through reads, edits and generates Word and PDF documents", async ({ page }, testInfo) => {
  test.skip(process.env.CODEX_LOCAL_WORKSPACE_LIVE_TEST !== "1", "Requires an authenticated installed CLI and LibreOffice.");
  test.setTimeout(360_000);
  const workspace = await realpath(await mkdtemp(join(tmpdir(), "clw-live-documents-")));
  const exporter = "tests/e2e/fixtures/export-document.py";
  await copyFile(exporter, join(workspace, "export-document.py"));
  await testInfo.attach("isolated-workspace", { body: workspace, contentType: "text/plain" });
  await page.goto("/");
  const dialog = page.getByRole("dialog", { name: "Choose how this run handles approvals" });
  if (await dialog.isVisible()) await dialog.getByRole("button", { name: /Super-straight-through/ }).click();
  await page.getByLabel("Workspace path").fill(workspace);
  await page.getByRole("button", { name: "Use path" }).click();
  await expect(page.getByRole("heading", { name: basename(workspace), exact: true })).toBeVisible();
  const send = async (prompt: string) => {
    await page.getByPlaceholder("Send instructions to Codex").fill(prompt);
    await page.getByRole("button", { name: "Send", exact: true }).click();
  };
  await send("Software integration test in this disposable workspace. Create source.docx using installed python3 and python-docx (available). One page, title 'Document write verification', body paragraphs exactly 'Status: DRAFT' and 'Reference: KEEP-731'. Use Arial 11pt body, 20pt title, Letter portrait with 1-inch margins. Also create spec.txt with: 'Read source.docx. Preserve Reference: KEEP-731 and formatting. Replace Status: DRAFT with Status: APPROVED. Save to output/final.docx, leaving source.docx unchanged. Export output/final.pdf using installed /Applications/LibreOffice.app/Contents/MacOS/soffice with a separate profile inside this workspace. Both outputs must be one page.' Only create these two source files now and finish. No network, no dependency installation, no interactive questions needed.");
  await expect.poll(async () => readFile(join(workspace, "source.docx")).then(() => true).catch(() => false), { timeout: 120_000 }).toBe(true);
  await expect(page.locator(".status-row")).toContainText("completed", { timeout: 90_000 });
  const original = await readFile(join(workspace, "source.docx"));
  await send("Now read spec.txt and source.docx and implement that specification, generating output/final.docx and output/final.pdf. Use installed python3/python-docx, no network or installation. To export PDF, run exactly python3 export-document.py, the supplied test helper; do not modify that helper. If LibreOffice fails in the sandbox, request escalation for exactly python3 export-document.py. Do not modify either source file. Finish once both outputs exist; external test harness handles visual verification.");
  await expect.poll(async () => {
    const approval = page.locator(".approval-card").first();
    if (await approval.isVisible()) {
      // Never silently approve an arbitrary model-generated command.
      expect(await readFile(join(workspace, "export-document.py"))).toEqual(await readFile(exporter));
      expect(["python3 export-document.py", "/bin/zsh -lc 'python3 export-document.py'"]).toContain(await approval.locator("p").innerText());
      await expect(approval.locator("code")).toHaveText(workspace);
      await page.screenshot({ path: testInfo.outputPath("export-approval.png") });
      await approval.getByRole("button", { name: "Approve", exact: true }).click();
    }
    return readFile(join(workspace, "output/final.pdf")).then(() => true).catch(() => false);
  }, { timeout: 180_000 }).toBe(true);
  await expect(page.locator(".status-row")).toContainText("completed", { timeout: 90_000 });
  expect(await readFile(join(workspace, "source.docx"))).toEqual(original);
  const xml = await execute("unzip", ["-p", join(workspace, "output/final.docx"), "word/document.xml"]);
  expect(xml.stdout).toContain("Status: APPROVED");
  expect(xml.stdout).toContain("Reference: KEEP-731");
  expect(xml.stdout).not.toContain("Status: DRAFT");
  expect((await readFile(join(workspace, "output/final.pdf"))).subarray(0, 5).toString()).toBe("%PDF-");
  await execute("swift", ["-module-cache-path", join(workspace, "swift-cache"),
    "tests/e2e/fixtures/verify-document-pdf.swift", join(workspace, "output/final.pdf"), testInfo.outputPath("document-page.png")], { timeout: 90_000 });
  await page.screenshot({ path: testInfo.outputPath("real-document-generation.png"), fullPage: true });
});
