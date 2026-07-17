import { describe, expect, it } from "vitest";
import { JsonlBuffer } from "./jsonl.js";

describe("JsonlBuffer", () => {
  it("buffers partial lines", () => {
    const buffer = new JsonlBuffer();
    expect(buffer.push('{"a":')).toEqual({ values: [], errors: [] });
    expect(buffer.push("1}\n")).toEqual({ values: [{ a: 1 }], errors: [] });
  });

  it("parses multiple lines", () => {
    const buffer = new JsonlBuffer();
    expect(buffer.push('{"a":1}\n{"b":2}\n')).toEqual({
      values: [{ a: 1 }, { b: 2 }],
      errors: []
    });
  });

  it("reports malformed lines without dropping following lines", () => {
    const buffer = new JsonlBuffer();
    const result = buffer.push('{"a":1}\nnot-json\n{"b":2}\n');
    expect(result.values).toEqual([{ a: 1 }, { b: 2 }]);
    expect(result.errors).toHaveLength(1);
  });
});

