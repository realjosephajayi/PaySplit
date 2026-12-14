import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  globalIgnores(["**/node_modules/**", "**/.next/**", "**/out/**", "**/build/**", "**/dist/**", "**/coverage/**", "**/next-env.d.ts"]),
  ...nextVitals,
  ...nextTs,
  {
    settings: { next: { rootDir: "apps/web/" }, react: { version: "19.3" } },
  },
  {
    // packages/core holds money, the ledger, the split engine and provider ports.
    // It must never import a framework, database or provider SDK, so only
    // relative imports are allowed. Adapters depend on core, never the reverse.
    files: ["packages/core/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(?!\\.{1,2}/)",
              message: "packages/core must stay framework- and vendor-free. Use a relative import, or define a port.",
            },
          ],
        },
      ],
    },
  },
]);
