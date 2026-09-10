import { describe, expect, it } from "vitest";
import { mapCollaborationMode } from "./collaboration.js";

describe("collaboration mode mapping", () => {
  it.each(["plan", "default"] as const)("uses built-in %s instructions and preserves model settings", (mode) => {
    expect(mapCollaborationMode(mode, "chosen-model", "high")).toEqual({
      mode, settings: { model: "chosen-model", reasoning_effort: "high", developer_instructions: null }
    });
  });
  it("rejects an unknown effective model", () => {
    expect(() => mapCollaborationMode("plan", "", null)).toThrow("effective model");
  });
});
