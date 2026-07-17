import { describe, expect, it } from "vitest";
import { redactRecord, redactText } from "./redaction.js";

describe("redaction", () => {
  it("redacts bearer tokens and key-like values", () => {
    expect(redactText("Authorization: Bearer abc.def.ghi")).toContain("Bearer [REDACTED]");
    expect(redactText("sk-1234567890abcdefghijkl")).toContain("[REDACTED_TOKEN]");
  });

  it("redacts secret-looking object keys", () => {
    expect(redactRecord({ OPENAI_API_KEY: "sk-1234567890abcdefghijkl", ok: "value" })).toEqual({
      OPENAI_API_KEY: "[REDACTED]",
      ok: "value"
    });
  });
});
