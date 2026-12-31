/*
FILE:      vitest.config.ts
WHAT:      Vitest config: unit tests in tests/.
WHY:       `npm test` is a done criterion and a CI step.
*/
import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });
