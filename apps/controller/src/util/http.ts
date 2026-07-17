import type { Request } from "express";

export function clientErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected error";
}

export function requestOrigin(req: Request): string | null {
  const origin = req.get("origin");
  return origin && origin.length > 0 ? origin : null;
}

export function isLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) {
    return false;
  }
  const host = hostHeader.split(":")[0];
  return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
}

