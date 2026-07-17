export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface JsonlParseResult {
  values: unknown[];
  errors: string[];
}

export class JsonlBuffer {
  #buffer = "";

  push(chunk: string): JsonlParseResult {
    this.#buffer += chunk;
    const values: unknown[] = [];
    const errors: string[] = [];
    let newlineIndex = this.#buffer.indexOf("\n");

    while (newlineIndex >= 0) {
      const line = this.#buffer.slice(0, newlineIndex);
      this.#buffer = this.#buffer.slice(newlineIndex + 1);
      const trimmed = line.trim();
      if (trimmed.length > 0) {
        try {
          values.push(JSON.parse(trimmed) as unknown);
        } catch (error) {
          errors.push(error instanceof Error ? error.message : "Invalid JSONL line");
        }
      }
      newlineIndex = this.#buffer.indexOf("\n");
    }

    return { values, errors };
  }

  flush(): JsonlParseResult {
    const remaining = this.#buffer.trim();
    this.#buffer = "";
    if (remaining.length === 0) {
      return { values: [], errors: [] };
    }

    try {
      return { values: [JSON.parse(remaining) as unknown], errors: [] };
    } catch (error) {
      return {
        values: [],
        errors: [error instanceof Error ? error.message : "Invalid trailing JSONL"]
      };
    }
  }
}

export function encodeJsonl(value: unknown): string {
  return `${JSON.stringify(value)}\n`;
}

