import { expect, test } from "@playwright/test";
import { mkdtemp, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

// Opt-in: runs the installed CLI against a real model, in a temporary workspace.
test("real Codex asks, accepts Other, implements, and asks again after reopening", async ({ page }, testInfo) => {
  test.skip(process.env.CODEX_LOCAL_WORKSPACE_LIVE_TEST !== "1", "Requires an authenticated installed CLI.");
  test.setTimeout(240_000);
  const workspace = await realpath(await mkdtemp(join(tmpdir(), "clw-live-input-")));
  await page.goto("/");
  const dialog = page.getByRole("dialog", { name: "Choose how this run handles approvals" });
  if (await dialog.isVisible()) await dialog.getByRole("button", { name: /Super-straight-through/ }).click();
  await page.getByLabel("Workspace path").fill(workspace);
  await page.getByRole("button", { name: "Use path" }).click();
  await expect(page.getByRole("heading", { name: basename(workspace), exact: true })).toBeVisible();
  await expect(page.getByLabel("Collaboration mode")).toHaveCount(0);
  await page.getByPlaceholder("Send instructions to Codex").fill(
    "Integration test. Before any tools or file changes, call request_user_input with one non-secret question, header Output, asking what file to create. Offer report.txt and notes.txt as choices and enable Other for a custom answer. Wait for my answer. Then create the file I specify with exactly VERIFIED_INTERACTIVE as contents, and finish. Do not ask in prose or claim you asked without a successful tool call."
  );
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const form = page.getByRole("form", { name: "Codex needs your input" });
  await expect(form).toBeVisible({ timeout: 90_000 });
  await expect(page.locator(".turn-status-banner")).toContainText("Codex needs your input");
  await form.getByLabel("Other").check();
  const answer = form.locator("textarea");
  await expect(answer).toBeFocused();
  await expect(answer).toBeInViewport();
  await expect(form.getByRole("button", { name: "Submit answers" })).toBeDisabled();
  await answer.fill("Create custom-result.txt.\nUse VERIFIED_INTERACTIVE as the entire contents.");
  await page.screenshot({ path: testInfo.outputPath("real-question-other.png") });
  await form.getByRole("button", { name: "Submit answers" }).click();
  await expect.poll(async () => readFile(join(workspace, "custom-result.txt"), "utf8").catch(() => ""), { timeout: 90_000 }).toBe("VERIFIED_INTERACTIVE");
  await expect(page.locator(".status-row")).toContainText("completed", { timeout: 60_000 });
  await page.screenshot({ path: testInfo.outputPath("real-implementation.png") });
  await page.reload();
  await page.getByLabel("Workspace path").fill(workspace);
  await page.getByRole("button", { name: "Use path" }).click();
  await page.locator(".conversation-row").first().click();
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await page.getByPlaceholder("Send instructions to Codex").fill("Call request_user_input once more, asking whether to finish with options Yes and No. Do not edit files. After my answer, reply DONE.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(form).toBeVisible({ timeout: 90_000 });
  await form.getByLabel("Yes").check();
  await form.getByRole("button", { name: "Submit answers" }).click();
  await expect(page.locator(".status-row")).toContainText("completed", { timeout: 60_000 });
});
