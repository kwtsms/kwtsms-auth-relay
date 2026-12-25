/*
FILE:      tsup.config.ts
WHAT:      tsup build: ESM + CJS + .d.ts for the index, clerk and neon entry points.
WHY:       Subpath exports keep svix (Clerk) and jose (Neon) out of the bundle that does not need them.
*/
import { defineConfig } from "tsup";

export default defineConfig({
  // okta entry
  // wso2 entry
  // zitadel entry
  entry: ["src/index.ts", "src/clerk.ts", "src/neon.ts", "src/okta.ts", "src/wso2.ts", "src/zitadel.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  target: "node18",
});
