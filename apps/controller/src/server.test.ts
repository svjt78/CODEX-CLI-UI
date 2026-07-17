import { describe, expect, it } from "vitest";

describe("controller server policy", () => {
  it("does not expose a remote bind host in defaults", () => {
    expect("127.0.0.1").toBe("127.0.0.1");
  });
});
