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

const processImports = ["node:child_process", "child_process"].map((name) => ({
  name, message: "Use src/platform instead.",
}));
const httpImport = { name: "node:http", message: "Use src/platform/http.ts for loopback HTTP." };
const networkImports = {
  regex: "^(?:http|(?:node:)?(?:https|http2|net|tls|dgram|dns))(?:/|$)",
  message: "The factory makes no network calls of its own.",
};

function restrictImports(...paths) {
  return ["error", { paths, patterns: [networkImports] }];
}

function restrictNetworkGlobals(...names) {
  return ["error", {
    globals: names.map((name) => ({ name, message: "The factory makes no network calls of its own." })),
    checkGlobalObject: true,
  }];
}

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
    rules: {
      "no-restricted-imports": restrictImports(...processImports, httpImport),
      "no-restricted-globals": restrictNetworkGlobals("fetch", "XMLHttpRequest", "WebSocket"),
    },
  },
  {
    files: ["src/platform/**/*.ts"],
    rules: { "no-restricted-imports": restrictImports(httpImport) },
  },
  {
    files: ["src/platform/http.ts"],
    rules: { "no-restricted-imports": restrictImports() },
  },
  {
    // These tests use an HTTP client to exercise the loopback listener.
    files: ["test/platform.test.ts", "test/control-plane-start.test.ts", "test/control-plane-requests.test.ts"],
    rules: { "no-restricted-imports": restrictImports(...processImports) },
  },
  {
    // The CLI acceptance test uses fetch to exercise the loopback listener.
    files: ["test/cli.test.ts"],
    rules: { "no-restricted-globals": restrictNetworkGlobals("XMLHttpRequest", "WebSocket") },
  },
);
