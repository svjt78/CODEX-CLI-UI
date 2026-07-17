import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { encodeJsonl, JsonlBuffer } from "../../packages/shared/src/index.js";

class FixtureTransport extends EventEmitter {
  buffer = new JsonlBuffer();

  receive(chunk: string): void {
    const parsed = this.buffer.push(chunk);
    for (const value of parsed.values) {
      this.emit("message", value);
    }
  }
}

describe("JSON-RPC fixture transport", () => {
  it("carries multiple app-server messages over JSONL", () => {
    const fixture = new FixtureTransport();
    const messages: unknown[] = [];
    fixture.on("message", (message) => messages.push(message));
    fixture.receive(`${encodeJsonl({ id: 1, result: { ok: true } })}${encodeJsonl({ method: "initialized" })}`);
    expect(messages).toEqual([{ id: 1, result: { ok: true } }, { method: "initialized" }]);
  });
});
