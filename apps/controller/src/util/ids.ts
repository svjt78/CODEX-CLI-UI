import { randomBytes } from "node:crypto";

export function secureId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString("hex")}`;
}

export function createSessionSecret(): string {
  return randomBytes(32).toString("base64url");
}

