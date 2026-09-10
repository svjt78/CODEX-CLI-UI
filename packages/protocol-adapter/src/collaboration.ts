import type { CollaborationMode as BrowserMode } from "@codex-local/shared";
import type { CollaborationMode } from "@codex-local/protocol-generated/CollaborationMode";
import type { ReasoningEffort } from "@codex-local/protocol-generated/ReasoningEffort";

export function mapCollaborationMode(
  mode: BrowserMode,
  model: string,
  effort: ReasoningEffort | null
): CollaborationMode {
  if (!model.trim()) throw new Error("Codex did not identify the effective model.");
  return { mode, settings: { model, reasoning_effort: effort, developer_instructions: null } };
}
