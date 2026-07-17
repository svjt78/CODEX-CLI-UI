import { defineWorkspace } from "vitest/config";

export default defineWorkspace([
  "packages/*/vitest.config.ts",
  "apps/controller/vitest.config.ts",
  "tests/integration/vitest.config.ts",
  "tests/security/vitest.config.ts"
]);

