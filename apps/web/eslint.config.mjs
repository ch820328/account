import nextParser from "eslint-config-next/parser.js";

/**
 * ESLint v9 flat config with CI security & code-quality guardrails (T8-4):
 * - Blocks client UI modules from importing server-only Drizzle ORM / DB schema
 *   (use `@acc/db/constants` for client-safe enums instead).
 * - Enforces `no-unused-expressions` to prevent dead-code artifacts (e.g. batch emoji removal).
 */
const config = [
  {
    ignores: [".next/**", "node_modules/**", "e2e/**", "public/sw.js"],
  },
  {
    files: ["src/components/**/*.{ts,tsx}", "src/app/**/page.{ts,tsx}", "src/lib/**/*.{ts,tsx}"],
    languageOptions: {
      parser: nextParser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          presets: ["next/babel"],
        },
      },
    },
    rules: {
      "no-unused-expressions": "error",
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@acc/db",
              message: "Client modules must not import @acc/db (use @acc/db/constants for enums).",
            },
            {
              name: "@acc/db/schema",
              message: "Client modules must not import @acc/db/schema (use @acc/db/constants instead).",
            },
            {
              name: "drizzle-orm",
              message: "Client modules must not import drizzle-orm.",
            },
            {
              name: "drizzle-orm/pg-core",
              message: "Client modules must not import drizzle-orm/pg-core.",
            },
          ],
        },
      ],
    },
  },
];

export default config;
