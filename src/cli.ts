#!/usr/bin/env node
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

import { parseArgs } from "node:util";
import { loadConfig } from "./config/load.js";
import { HARNESS_VARIANTS } from "./prompts/core.js";
import { loadPromptSet, PromptError, type Harness } from "./prompts/load.js";
import { showPrompt } from "./prompts/show.js";

const HELP = `software-factory: a spec-driven control plane for Claude Code and Codex

Usage:
  software-factory --help
  software-factory --version
  software-factory prompts show <role> [--harness claude|codex] [--config <file>] [--project <dir>] [--user <dir>]
      Print the fully assembled prompt for a role (planner, coder, reviewer or one phase, e.g. reviewer.verify),
      with each layer and where it came from.

Commands are added as the implementation progresses.
`;

function promptsShow(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { harness: { type: "string" }, config: { type: "string" }, project: { type: "string" }, user: { type: "string" } },
  });
  const role = positionals[0];
  if (!role) {
    process.stderr.write("usage: software-factory prompts show <role>\n");
    return 2;
  }
  if (values.harness && !(HARNESS_VARIANTS as readonly string[]).includes(values.harness)) {
    process.stderr.write(`unknown harness "${values.harness}"; use ${HARNESS_VARIANTS.join(" or ")}\n`);
    return 2;
  }
  try {
    const config = values.config ? loadConfig(values.config) : undefined;
    const set = loadPromptSet({
      userDir: values.user,
      projectDir: values.project ?? config?.risk.promptDir ?? ".factory/prompts",
      allowReplace: config?.prompts.allowReplace,
    });
    process.stdout.write(`${showPrompt(set, role, { harness: values.harness as Harness | undefined })}\n`);
    return 0;
  } catch (e) {
    process.stderr.write(`${e instanceof PromptError || e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  }
}

function main(argv: string[]): number {
  if (argv[0] === "prompts" && argv[1] === "show") return promptsShow(argv.slice(2));
  if (argv.includes("--version")) {
    process.stdout.write("0.0.0\n");
    return 0;
  }
  process.stdout.write(HELP);
  return argv.includes("--help") || argv.length === 0 ? 0 : 2;
}

process.exitCode = main(process.argv.slice(2));
