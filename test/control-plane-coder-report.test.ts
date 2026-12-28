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

// The kept coder text in the control plane: the run detail (coderReport), the events and evidence routes that must
// not carry it, and the detail panel that shows it. The coder is a stand-in whose reply is known.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { main, type CliEnv } from "../src/cli.js";
import { dashboardScript } from "../src/control-plane/page.js";
import { handle } from "../src/control-plane/server.js";
import type { HarnessAdapter, StepRequest } from "../src/harness/types.js";
import { RunStore } from "../src/run/store.js";
import { readEvents } from "../src/trace/events.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world } from "./support/e2e.js";

// Records the paths the file system is asked for while `reads.recording` is on, so a traversal test can see every read.
const reads = vi.hoisted(() => ({ recording: false, paths: [] as string[] }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const real = actual as unknown as Record<string, (...a: unknown[]) => unknown>;
  const watched = (name: string) => (...args: unknown[]) => {
    if (reads.recording) reads.paths.push(String(args[0]));
    return real[name]!(...args);
  };
  const fs = {
    ...actual,
    readFileSync: watched("readFileSync"),
    openSync: watched("openSync"),
    readdirSync: watched("readdirSync"),
    statSync: watched("statSync"),
    lstatSync: watched("lstatSync"),
    existsSync: watched("existsSync"),
  };
  return { ...fs, default: fs };
});

/** Runs `fn` and returns its value with every file-system path it asked for while it ran. */
function recordingReads<T>(fn: () => T): { value: T; paths: string[] } {
  reads.paths = [];
  reads.recording = true;
  try {
    return { value: fn(), paths: reads.paths };
  } finally {
    reads.recording = false;
  }
}

const TOKEN = "a".repeat(64);
const PORT = 43240;
const VERSIONS = { factory: "test" };
const CLAIM = "the coder's own claim, not checked by the factory (evidence/1.1-coder-last.txt):";
const ERROR_LABEL = "the error of the coder's last step (evidence/1.1-coder-last.txt):";
const NO_REPLY = "the coder's last step gave no reply";
const HEADING = "Coder's last step";

// ---- the control plane, called in-process ----

interface Res { status: number; headers: Record<string, string>; body: unknown }

const send = (store: RunStore, path: string, method = "GET"): Res =>
  handle({ method, path, headers: { host: `127.0.0.1:${PORT}`, authorization: `Bearer ${TOKEN}` } } as never, { store, token: TOKEN, port: PORT } as never) as unknown as Res;

/** The response body as text, whatever its type. */
const textOf = (r: Res): string =>
  typeof r.body === "string" ? r.body : Buffer.isBuffer(r.body) ? r.body.toString("utf8") : JSON.stringify(r.body ?? "");

/** The response body as parsed JSON, for successful JSON answers. */
const dataOf = (r: Res): any => (typeof r.body === "string" ? JSON.parse(r.body) : r.body);

const newStore = (): RunStore => {
  const root = mkdtempSync(join(tmpdir(), "sf-cp-coder-"));
  return new RunStore(join(root, "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, 0, 0)));
};

/** A run that is building, with two tasks, as the other control-plane tests seed one. */
function seedRun(store: RunStore, id: string): void {
  store.create(id, [{ id: "1.1", dependsOn: [] }, { id: "1.2", dependsOn: ["1.1"] }]);
  store.patch(id, { idea: "first request" });
  store.move(id, "awaiting_plan_approval");
  store.move(id, "building");
}

// ---- a run that stops for a person after a stand-in coder whose replies are known ----

type Reply = { output: string } | { error: string };

/** A run started from the CLI, with the coder's replies given per step; the implementation is always wrong, so the task stops. */
async function stopped(reply: (n: number) => Reply, retries = 1) {
  const w = await world({ config: { ...CONFIG, budgets: { maxCalls: 60, maxRetriesPerTask: retries } } });
  w.script.badCode = () => true;
  let steps = 0;
  const env = (): CliEnv => {
    const base = w.env().adapters!;
    const codex: HarnessAdapter = {
      ...base.codex,
      run: async (req: StepRequest) => {
        const r = await base.codex.run(req);
        const x = reply(++steps);
        return "error" in x ? { ...r, ok: false, exitCode: 1, output: "", error: x.error } : { ...r, ok: true, output: x.output, error: undefined };
      },
    };
    return w.env({ adapters: { claude: base.claude, codex } });
  };
  w.clearOutput();
  await main(["run", "add a slugify helper"], env());
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  return { w, env, store, id, steps: () => steps };
}
type Stopped = Awaited<ReturnType<typeof stopped>>;

/** What `software-factory status` prints for the run. */
async function statusOf(s: Stopped): Promise<string> {
  s.w.clearOutput();
  expect(await main(["status", s.id], s.env())).toBe(0);
  return s.w.stdout() + s.w.stderr();
}

// 5,000 characters whose first 1,500 differ from its last 1,500, so a cut at any other point is visible.
const CUT_REPLY = "A".repeat(1500) + "B".repeat(2000) + "C".repeat(1500);

// ---- the rendered detail panel, on the fake DOM the existing panel tests use ----

/** Just enough of a DOM element for the panel to be built and read back. */
function node(tag = "div"): any {
  const attributes: Record<string, string> = {};
  const classes = new Set<string>();
  const listeners: Record<string, (event: any) => void> = {};
  return {
    tag, children: [] as any[], dataset: {}, attributes, textContent: "", className: "", hidden: false,
    scrollTop: 0, scrollHeight: 0, clientHeight: 0, isConnected: true,
    classList: {
      toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
      contains: (name: string) => classes.has(name),
    },
    append(...items: any[]) { this.children.push(...items); },
    replaceChildren(...items: any[]) { this.children = items; },
    setAttribute(name: string, value: string) { attributes[name] = value; },
    getAttribute: (name: string) => attributes[name] ?? null,
    addEventListener(type: string, listener: (event: any) => void) { listeners[type] = listener; },
    click() { listeners.click?.({ target: { closest: () => null } }); },
    querySelector(selector: string) {
      return all(this).slice(1).find((n) => (selector.startsWith(".") ? n.className === selector.slice(1) : n.tag === selector)) ?? null;
    },
    querySelectorAll: () => [],
    contains: () => false,
    focus() {},
  };
}

const all = (root: any): any[] => [root, ...root.children.flatMap((child: any) => (typeof child === "object" && child ? all(child) : []))];

/** A document whose fixed elements are made on first use. */
function page() {
  const elements = new Map<string, any>();
  const find = (selector: string) => {
    if (!elements.has(selector)) elements.set(selector, node());
    return elements.get(selector);
  };
  const context: any = {
    document: { querySelector: find, createElement: node, createElementNS: (_: string, tag: string) => node(tag), addEventListener() {}, activeElement: null },
    location: { hash: "", pathname: "/", search: "" },
    history: { replaceState() {} },
    window: { addEventListener() {} },
    setInterval() {},
  };
  return { find, context };
}

/** The detail panel built for a run and its events, as the page builds it. */
function render(run: any, trace: any[] = []): any {
  const { find, context } = page();
  runInNewContext(`${dashboardScript}\nfillDetails(RUN, TRACE);`, Object.assign(context, { RUN: run, TRACE: trace }));
  return find("#detail-main");
}

const headingsOf = (main: any): string[] => all(main).filter((n) => /^h\d$/.test(n.tag)).map((n) => n.textContent);

/** The nodes under the Coder's last step heading, up to the next heading; empty when the panel has no such section. */
function section(main: any): any[] {
  const nodes = all(main);
  const at = nodes.findIndex((n) => /^h\d$/.test(n.tag) && n.textContent === HEADING);
  if (at < 0) return [];
  const out: any[] = [];
  for (let i = at + 1; i < nodes.length && !/^h\d$/.test(nodes[i].tag); i++) out.push(nodes[i]);
  return out;
}
const sectionText = (main: any): string => section(main).map((n) => n.textContent).filter(Boolean).join("\n");

/** A run as the detail serves it, for the panel tests that build the coder section from a given report. */
const panelRun = (o: Record<string, unknown> = {}): any => ({
  id: "run-1", state: "awaiting_human", idea: "Add slugify", tasks: [], reason: "the retries are used up", ...o,
});

// ---- scenarios ----

describe("run detail API", () => {
  // scenario: run-detail-api/run-detail
  it("returns the run's run.json content, with every task's id, status and attempts", () => {
    const store = newStore();
    seedRun(store, "run-a");
    const a = store.load("run-a");
    store.save({ ...a, tasks: a.tasks.map((t) => ({ ...t, status: "done" as const, attempts: 2 })) });

    const r = send(store, "/api/runs/run-a");
    expect(r.status).toBe(200);
    const onDisk = JSON.parse(readFileSync(runFiles(store, "run-a").run, "utf8"));
    expect(dataOf(r)).toEqual(onDisk);
    expect(dataOf(r).tasks.map((t: any) => [t.id, t.status, t.attempts])).toEqual([
      ["1.1", "done", 2],
      ["1.2", "done", 2],
    ]);
    expect(dataOf(r)).not.toHaveProperty("coderReport");
  });

  // scenario: run-detail-api/run-detail-with-the-last-coder-step
  it("carries the kept reply as coderReport: the label the status shows, the first 1,500 characters, and cut", async () => {
    expect(CUT_REPLY).toHaveLength(5000);
    const s = await stopped(() => ({ output: CUT_REPLY }));
    expect(s.store.load(s.id).state).toBe("awaiting_human");

    const r = send(s.store, `/api/runs/${s.id}`);
    expect(r.status).toBe(200);
    expect(dataOf(r).coderReport).toMatchObject({ label: CLAIM, text: CUT_REPLY.slice(0, 1500), cut: true });
    // Exactly the first 1,500 characters: the last 1,500 differ from them, so a cut from the end would fail here.
    expect(dataOf(r).coderReport.text).toBe("A".repeat(1500));
    expect(dataOf(r).coderReport.text).not.toContain("C");
    expect(await statusOf(s)).toContain(dataOf(r).coderReport.label);
  });

  // scenario: run-detail-api/run-events
  it("returns the run's trace events as a JSON array, in the order they were appended", () => {
    const store = newStore();
    seedRun(store, "run-c");
    const log = new EventLog(runFiles(store, "run-c").events, "run-c", VERSIONS);
    log.append({ type: "run.started" });
    log.append({ type: "gate", gate: "tests", ok: false, taskId: "1.1", attempt: 1 });
    log.append({ type: "attempt", taskId: "1.1", attempt: 2 });

    const r = send(store, "/api/runs/run-c/events");
    expect(r.status).toBe(200);
    expect(Array.isArray(dataOf(r))).toBe(true);
    expect(dataOf(r).map((e: any) => e.type)).toEqual(["run.started", "gate", "attempt"]);
    expect(dataOf(r).map((e: any) => e.seq)).toEqual([1, 2, 3]);
    expect(dataOf(r)).toEqual(readEvents(runFiles(store, "run-c").events));
  });

  // scenario: run-detail-api/unknown-run
  it("answers 404 for a run id that is not in the run store", () => {
    const store = newStore();
    seedRun(store, "run-a");
    expect(send(store, "/api/runs/does-not-exist").status).toBe(404);
    expect(send(store, "/api/runs/does-not-exist/events").status).toBe(404);
  });

  // scenario: run-detail-api/path-traversal
  it("answers 404 for an id that climbs out of the run store, and reads nothing outside it", () => {
    const store = newStore();
    seedRun(store, "run-a");
    // The run store is <root>/runs; an id of ../outside would name <root>/outside, which holds planted files.
    const outside = join(store.root, "..", "outside");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "run.json"), '{"id":"SECRET-OUTSIDE-RUN"}');
    writeFileSync(join(outside, "events.jsonl"), '{"type":"SECRET-OUTSIDE-EVENT"}\n');

    const storeRoot = resolve(store.root);
    for (const p of ["/api/runs/..%2F..%2Fetc/events", "/api/runs/..%2Foutside/events", "/api/runs/..%2Foutside"]) {
      const { value: r, paths } = recordingReads(() => send(store, p));
      expect(r.status, p).toBe(404);
      expect(textOf(r), p).not.toContain("SECRET-OUTSIDE");
      // Even with a 404 that carries no outside content, nothing outside the run store may have been touched.
      const outsideReads = paths.filter((f) => {
        const abs = resolve(f);
        return abs !== storeRoot && !abs.startsWith(storeRoot + sep);
      });
      expect(outsideReads, p).toEqual([]);
    }
  });
});

describe("metadata only, for the coder's text", () => {
  // scenario: metadata-only/coder-text-only-in-the-detail
  it("keeps the coder's text out of the run list, the events and the evidence route", async () => {
    const MARKER = "MARKER-only-in-the-detail-4c2e";
    const s = await stopped(() => ({ output: `${MARKER} is the coder's reply` }));

    expect(textOf(send(s.store, `/api/runs/${s.id}`))).toContain(MARKER); // the detail carries it, so the check below means something
    expect(textOf(send(s.store, "/api/runs"))).not.toContain(MARKER);
    expect(textOf(send(s.store, `/api/runs/${s.id}/events`))).not.toContain(MARKER);
    const evidence = send(s.store, `/api/runs/${s.id}/evidence/1.1-coder-last.txt`);
    expect(evidence.status).toBe(404);
    expect(textOf(evidence)).not.toContain(MARKER);
  });

  // scenario: metadata-only/coder-text-gone-after-the-stop
  it("drops coderReport from the detail once the run is rejected", async () => {
    const MARKER = "MARKER-gone-after-the-stop-9d1a";
    const s = await stopped(() => ({ output: `${MARKER} reply` }));
    expect(dataOf(send(s.store, `/api/runs/${s.id}`)).coderReport.text).toContain(MARKER);

    expect(await main(["reject", s.id, "--reason", "not needed"], s.env())).toBe(0);
    expect(s.store.load(s.id).state).not.toBe("awaiting_human");
    const r = send(s.store, `/api/runs/${s.id}`);
    expect(r.status).toBe(200);
    expect(dataOf(r)).not.toHaveProperty("coderReport");
    expect(textOf(r)).not.toContain(MARKER);
  });
});

describe("coder text in the detail panel", () => {
  // scenario: coder-text-in-the-detail-panel/reply-shown
  it("shows the claim label and both lines in a section right after Reason", () => {
    const main = render(panelRun({
      coderReport: { label: CLAIM, text: "first line of the reply\nsecond line of the reply", cut: false },
    }));
    const heads = headingsOf(main);
    expect(heads).toContain("Reason");
    expect(heads.indexOf(HEADING)).toBe(heads.indexOf("Reason") + 1);
    const text = sectionText(main);
    expect(text).toContain(CLAIM);
    expect(text).toContain("first line of the reply");
    expect(text).toContain("second line of the reply");
    // Both lines, in order, with their line break: flattened, reversed or separated lines would not match.
    expect(text).toContain("first line of the reply\nsecond line of the reply");
  });

  // scenario: coder-text-in-the-detail-panel/cut-reply-noted
  it("shows the first 1,500 characters and a note that the text was cut", () => {
    const first = "0123456789".repeat(150); // 1,500 characters
    const main = render(panelRun({ coderReport: { label: CLAIM, text: first, cut: true } }));
    const text = sectionText(main);
    expect(text).toContain(first);
    expect(text).toMatch(/\bcut\b/i);
  });

  // scenario: coder-text-in-the-detail-panel/error-shown
  it("shows the error label and the error, and not the claim label", () => {
    const main = render(panelRun({ coderReport: { label: ERROR_LABEL, text: "codex timed out", cut: false } }));
    const text = sectionText(main);
    expect(text).toContain(ERROR_LABEL);
    expect(text).toContain("codex timed out");
    expect(text).not.toContain("the coder's own claim");
  });

  // scenario: coder-text-in-the-detail-panel/empty-reply-shown
  it("shows that the coder's last step gave no reply", () => {
    const main = render(panelRun({ coderReport: { label: NO_REPLY, text: "", cut: false } }));
    expect(sectionText(main)).toContain(NO_REPLY);
  });

  // scenario: coder-text-in-the-detail-panel/markup-is-inert
  it("shows markup and link syntax as typed text, with no image or link made from them", () => {
    const reply = "<img src=x onerror=alert(1)> and [link](https://example.com)";
    const main = render(panelRun({ coderReport: { label: CLAIM, text: reply, cut: false } }));
    const text = sectionText(main);
    expect(text).toContain("<img src=x onerror=alert(1)>");
    expect(text).toContain("[link](https://example.com)");
    expect(all(main).filter((n) => n.tag === "img" || n.tag === "a")).toEqual([]);
    expect(all(main).filter((n) => n.innerHTML !== undefined || n.href !== undefined || n.src !== undefined)).toEqual([]);
  });

  // scenario: coder-text-in-the-detail-panel/nothing-kept
  it("has no coder section when the detail carries no coderReport", () => {
    const main = render(panelRun());
    expect(headingsOf(main)).not.toContain(HEADING);
    expect(sectionText(main)).toBe("");
  });

  // scenario: coder-text-in-the-detail-panel/reply-shown
  it("shows a real stop's reply in the panel, while the events response holds none of it", async () => {
    const MARKER = "MARKER-in-the-panel-7b3f";
    const s = await stopped(() => ({ output: `${MARKER} first line\nsecond line of the reply` }));

    const detail = dataOf(send(s.store, `/api/runs/${s.id}`));
    const events = send(s.store, `/api/runs/${s.id}/events`);
    expect(dataOf(events)).toBeInstanceOf(Array);
    expect(textOf(events)).not.toContain(MARKER);
    expect(textOf(events)).not.toContain("second line of the reply");

    const text = sectionText(render(detail, dataOf(events)));
    expect(text).toContain(CLAIM);
    expect(text).toContain(`${MARKER} first line`);
    expect(text).toContain("second line of the reply");
  });
});
