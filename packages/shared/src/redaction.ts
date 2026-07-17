const SECRET_KEY_PATTERN =
  /(api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|authorization|cookie|session|secret|password|credential)/i;

const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._~+/=-]+/g;
const OPENAI_KEY_PATTERN = /\b(sk|sess|rk|org|proj)-[A-Za-z0-9_-]{12,}\b/g;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;

export function redactText(input: string): string {
  return input
    .replace(BEARER_PATTERN, "Bearer [REDACTED]")
    .replace(OPENAI_KEY_PATTERN, "[REDACTED_TOKEN]")
    .replace(JWT_PATTERN, "[REDACTED_JWT]");
}

export function redactRecord(record: Record<string, unknown>): Record<string, unknown> {
  const redacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (SECRET_KEY_PATTERN.test(key)) {
      redacted[key] = "[REDACTED]";
      continue;
    }
    if (typeof value === "string") {
      redacted[key] = redactText(value);
      continue;
    }
    if (Array.isArray(value)) {
      redacted[key] = value.map((item) => (typeof item === "string" ? redactText(item) : item));
      continue;
    }
    if (value && typeof value === "object") {
      redacted[key] = redactRecord(value as Record<string, unknown>);
      continue;
    }
    redacted[key] = value;
  }
  return redacted;
}

