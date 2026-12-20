// Copyright 2026 Ayesh Almeida
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import js from "@eslint/js";
import tseslint from "typescript-eslint";

// Runtime-specific APIs (process spawning) must go through src/platform so a future
// single-binary build, or a runtime switch, touches one module.
const restrictedRuntimeImports = {
  paths: [
    { name: "node:child_process", message: "Use src/platform instead." },
    { name: "child_process", message: "Use src/platform instead." },
    // A normal run talks to no one but the harnesses and the git remote, which are separate programs.
    ...["http", "https", "http2", "net", "tls", "dgram", "dns"].flatMap((m) => [
      { name: `node:${m}`, message: "The factory makes no network calls of its own." },
      { name: m, message: "The factory makes no network calls of its own." },
    ]),
  ],
};

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", "coverage/**", "openspec/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { varsIgnorePattern: "^_", argsIgnorePattern: "^_", ignoreRestSiblings: true }],
    },
  },
  {
    files: ["src/**/*.ts", "test/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", restrictedRuntimeImports],
      "no-restricted-globals": ["error", { name: "fetch", message: "The factory makes no network calls of its own." }],
    },
  },
  {
    files: ["src/platform/**/*.ts", "scripts/**/*.ts", "test/platform.test.ts"],
    rules: { "no-restricted-imports": "off" },
  },
);
