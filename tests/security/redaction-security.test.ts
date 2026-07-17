import { describe, expect, it } from "vitest";
import { redactRecord, redactText } from "../../packages/shared/src/index.js";

describe("diagnostic redaction", () => {
  it("does not leave obvious bearer credentials in copied diagnostics", () => {
    expect(redactText("Authorization: Bearer very.secret.token")).not.toContain("very.secret.token");
  });

  it("redacts nested credential-looking keys", () => {
    const redacted = redactRecord({ nested: { refresh_token: "secret", normal: "ok" } });
    expect(redacted).toEqual({ nested: { refresh_token: "[REDACTED]", normal: "ok" } });
  });
});

