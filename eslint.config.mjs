/*
FILE:      eslint.config.mjs
WHAT:      ESLint flat config with typescript-eslint recommended.
WHY:       `npm run lint` is a done criterion and a CI step.
*/
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**"] },
  ...tseslint.configs.recommended,
);
