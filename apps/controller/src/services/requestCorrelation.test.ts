import { describe, expect, it } from "vitest";

class Correlator {
  next = 1;
  pending = new Map<number, (value: unknown) => void>();

  request(): { id: number; promise: Promise<unknown> } {
    const id = this.next++;
    const promise = new Promise<unknown>((resolve) => {
      this.pending.set(id, resolve);
    });
    return { id, promise };
  }

  resolve(id: number, value: unknown): void {
    const resolver = this.pending.get(id);
    if (!resolver) {
      return;
    }
    this.pending.delete(id);
    resolver(value);
  }
}

describe("request correlation", () => {
  it("resolves responses by id", async () => {
    const correlator = new Correlator();
    const first = correlator.request();
    const second = correlator.request();
    correlator.resolve(second.id, "second");
    correlator.resolve(first.id, "first");
    await expect(first.promise).resolves.toBe("first");
    await expect(second.promise).resolves.toBe("second");
  });
});
