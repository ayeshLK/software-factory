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


import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { preflight, type AdapterSet } from "../harness/preflight.js";
import { RoleBindingSchema, type RoleBinding } from "../schemas/config.js";
import { factoryHome, parseConfig, PROJECT_DIR, readUserLayer } from "./load.js";
import { describeChoice, HARNESS_CHOICES, REQUIRED_ROLES, STARTER_BUDGETS, STARTER_ROLES, STARTERS, type HarnessChoice } from "./starter.js";

/** `init` stopped on purpose. The message says why and that nothing was written. */
export class InitError extends Error {}

export interface InitDeps {
  /** `init --user`: write the user file, which needs no repository. */
  user: boolean;
  /** `--harness`: the provider to write a starter for, replacing detection. */
  harness?: string;
  /** `--no-probe`: write without checking the bindings. */
  noProbe: boolean;
  /** The repository root, for a project file. */
  repo?: string;
  /** `--config`: the project file to write, in place of the repository's own. */
  configFile?: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  adapters: AdapterSet;
  /** Whether there is a person to ask. */
  terminal: boolean;
  stdin: NodeJS.ReadableStream;
  write(text: string): void;
  out(line: string): void;
}

/** One reader for every question, so a second question sees the line after the first one's answer. */
function prompter(d: InitDeps) {
  let lines: AsyncIterator<string> | undefined;
  let close = () => {};
  return {
    async ask(question: string): Promise<string | undefined> {
      if (!d.terminal) return undefined;
      if (!lines) {
        const rl = createInterface({ input: d.stdin, terminal: false });
        lines = rl[Symbol.asyncIterator]();
        close = () => rl.close();
      }
      d.write(`${question} `);
      const next = await lines.next();
      return next.done ? undefined : next.value.trim();
    },
    close: () => close(),
  };
}

async function detect(adapters: AdapterSet): Promise<{ claude: boolean; codex: boolean }> {
  const found = async (name: "claude" | "codex") => adapters[name].version().then(() => true, () => false);
  const [claude, codex] = await Promise.all([found("claude"), found("codex")]);
  return { claude, codex };
}

const isChoice = (value: string | undefined): value is HarnessChoice => !!value && (HARNESS_CHOICES as readonly string[]).includes(value);

/** Write a starter configuration: the user's, or the repository's, fitted to the harnesses that are there. */
export async function runInit(d: InitDeps): Promise<void> {
  const target = d.user ? join(factoryHome(d.env), "config.json") : (d.configFile ?? join(d.repo!, PROJECT_DIR, "config.json"));
  // The cheap refusal comes first, before any detection or call.
  if (existsSync(target)) throw new InitError(`${target} already exists; it is not overwritten`);
  if (d.harness !== undefined && !isChoice(d.harness)) throw new InitError("--harness must be claude, codex or both");

  // What the user file already binds, which only the project file needs to know.
  const userLayer = d.user ? undefined : readUserLayer(d.env);
  const rawRoles = userLayer?.raw.roles;
  const userRoles = (typeof rawRoles === "object" && rawRoles !== null && !Array.isArray(rawRoles) ? rawRoles : {}) as Record<string, unknown>;
  const bound: Partial<Record<(typeof STARTER_ROLES)[number], RoleBinding>> = {};
  for (const role of STARTER_ROLES) {
    if (userRoles[role] === undefined) continue;
    const parsed = RoleBindingSchema.safeParse(userRoles[role]);
    if (!parsed.success) throw new InitError(`${userLayer!.file}: roles.${role} is not a valid binding`);
    bound[role] = parsed.data;
  }
  const missingRequired = REQUIRED_ROLES.filter((role) => !bound[role]);
  const needsBindings = d.user || missingRequired.length > 0;

  const prompt = prompter(d);
  try {
    let choice: HarnessChoice | undefined;
    let notFound: string[] = []; // harnesses the person chose that are not installed, left out of the check
    if (needsBindings) {
      if (d.harness !== undefined) choice = d.harness as HarnessChoice;
      else {
        const found = await detect(d.adapters);
        choice = found.claude && found.codex ? "both" : found.claude ? "claude" : found.codex ? "codex" : undefined;
        if (!choice) {
          d.out("warning: neither claude (Claude Code) nor codex (Codex) was found on this machine.");
          const answer = (await prompt.ask("Which harness do you use? [claude/codex/both]"))?.toLowerCase();
          if (!isChoice(answer)) {
            throw new InitError("no harness was found and none was chosen. Install Claude Code or Codex, or run init again with --harness claude|codex|both. Nothing was written.");
          }
          choice = answer;
          notFound = answer === "both" ? ["claude", "codex"] : [answer];
          d.out(`warning: ${notFound.join(" and ")} not found, so the bindings are not checked. Install it, then run \`software-factory run --probe\`.`);
        }
      }
    }

    // The bindings that will run: the user file's, with the starter's filling any gap.
    const starter = choice ? STARTERS[choice] : undefined;
    const effective: Record<string, RoleBinding> = {};
    for (const role of STARTER_ROLES) {
      const own = d.user ? undefined : bound[role];
      const fill = starter?.[role];
      if (own ?? fill) effective[role] = (own ?? fill)!;
    }
    // Written into the file: the user file gets all of it; the project file only what the user file does not bind.
    const written: Record<string, RoleBinding> = {};
    if (needsBindings && starter) for (const role of STARTER_ROLES) if (d.user || !bound[role]) written[role] = starter[role];
    const nothingBound = Object.keys(bound).length === 0;
    const content = needsBindings
      ? { roles: written, ...(d.user || nothingBound ? { budgets: STARTER_BUDGETS } : {}) }
      : {};

    let checked = false;
    const toCheck = Object.values(effective).filter((binding) => !notFound.includes(binding.harness));
    if (!d.noProbe && toCheck.length > 0) {
      const problems = await preflight(parseConfig({ roles: effective }), { adapters: d.adapters, probe: true, cwd: d.repo ?? d.cwd, skipHarnesses: notFound });
      checked = problems.length === 0;
      if (problems.length > 0) {
        const list = problems.map((p) => `  - ${p.role} (${p.harness} ${p.model}): ${p.reason}`).join("\n");
        if (!d.terminal) throw new InitError(`the role bindings did not all check out:\n${list}\nNothing was written. Fix the model, or run init with --no-probe to skip the check.`);
        d.out(`the role bindings did not all check out:\n${list}`);
        const answer = (await prompt.ask("Write the file anyway? [y/N]"))?.toLowerCase();
        if (answer !== "y" && answer !== "yes") throw new InitError("nothing was written.");
      }
    }

    mkdirSync(dirname(target), { recursive: true });
    try {
      writeFileSync(target, JSON.stringify(content, null, 2) + "\n", { flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new InitError(`${target} already exists; it is not overwritten`);
      throw e;
    }

    const what = !needsBindings
      ? `repository settings only; the role bindings come from ${userLayer!.file}`
      : `starter for ${describeChoice(choice!)}`;
    d.out(`wrote ${target} (${what}).`);
    d.out(checked ? "The role bindings were checked with a small call each." : "The role bindings were not checked.");
    if (needsBindings && choice !== "both") {
      d.out(`This starter uses only ${choice === "claude" ? "Claude Code" : "Codex"}. Using both CLIs gives the reviewer a different provider from the coder.`);
    }
    if (needsBindings && !d.user) {
      d.out("This file now sets the role models for everyone who uses the repository. `software-factory init --user` keeps them in your own file instead.");
    }
    d.out('Check the role bindings, then try: software-factory run "<request>"');
  } finally {
    prompt.close();
  }
}
