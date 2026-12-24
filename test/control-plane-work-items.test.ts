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

import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { boardLogic } from "../src/control-plane/board.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

// The functions below are added to boardLogic by task 1.2. Until then they are
// reported as undefined, so each test fails on the call rather than on loading.
const L: any = runInNewContext(
  `${boardLogic}\n;({
    currentItem: typeof currentItem === "function" ? currentItem : undefined,
    itemStatus: typeof itemStatus === "function" ? itemStatus : undefined,
    visibleEvents: typeof visibleEvents === "function" ? visibleEvents : undefined,
  })`,
  {},
);

/** A task record as stored in run state. */
const task = (id: string, status: string, attempts = 1): any => ({ id, dependsOn: [], status, attempts });

/** A run as served by GET /api/runs/<run>. */
const run = (state: string, tasks: any[]): any => ({
  id: "run-1",
  state,
  request: "Add slugify",
  reason: "",
  tasks,
  createdAt: "2026-01-01T09:00:00.000Z",
  updatedAt: "2026-01-01T10:00:00.000Z",
});

/** A trace event; `seq` orders events, the rest is per event. */
const ev = (seq: number, type: string, o: Record<string, unknown> = {}): any => ({
  seq,
  type,
  ts: new Date(Date.UTC(2026, 0, 1, 9, 0, seq)).toISOString(),
  ...o,
});

const seqs = (events: any[]): number[] => events.map((e) => e.seq);

describe("work item status", () => {
  // scenario: work-item-status/status-while-building
  it("shows Done, In progress and Pending for a building run", () => {
    const tasks = [task("1.1", "done"), task("1.2", "in_progress"), task("1.3", "pending", 0)];
    const r = run("building", tasks);
    const statuses = tasks.map((t) => L.itemStatus(t, r, []));
    expect(statuses.map((s) => s.label)).toEqual(["Done", "In progress", "Pending"]);
    expect(statuses.map((s) => s.key)).toEqual(["done", "in_progress", "pending"]);
  });

  // scenario: work-item-status/run-waits-on-an-item
  it("shows the item a run waits on as Needs you and keeps the other items' status", () => {
    const tasks = [task("1.1", "done"), task("1.2", "in_progress", 2), task("1.3", "pending", 0)];
    const r = run("awaiting_human", tasks);
    const events = [
      ev(1, "attempt", { taskId: "1.2", attempt: 1 }),
      ev(2, "gate", { taskId: "1.2", attempt: 1, gate: "red", outcome: "failed" }),
      ev(3, "stopped", { taskId: "1.2" }),
    ];
    const [done, waiting, pending] = tasks.map((t) => L.itemStatus(t, r, events));
    expect(waiting.key).toBe("needs_you");
    expect(waiting.label).toBe("Needs you");
    expect(done.label).toBe("Done");
    expect(pending.label).toBe("Pending");
  });

  // scenario: work-item-status/run-failed-on-an-item
  it("shows the item a failed run stopped on as Failed", () => {
    const tasks = [task("1.1", "done"), task("1.2", "in_progress", 2), task("1.3", "pending", 0)];
    const r = run("failed", tasks);
    const events = [
      ev(1, "attempt", { taskId: "1.2", attempt: 1 }),
      ev(2, "gate", { taskId: "1.2", attempt: 1, gate: "red", outcome: "failed" }),
      ev(3, "stopped", { taskId: "1.2" }),
    ];
    const status = L.itemStatus(tasks[1], r, events);
    expect(status.key).toBe("failed");
    expect(status.label).toBe("Failed");
  });

  // scenario: work-item-status/abandoned-item
  it("shows an abandoned item as Abandoned", () => {
    const tasks = [task("1.1", "done"), task("1.2", "abandoned", 3), task("1.3", "pending", 0)];
    const r = run("building", tasks);
    const status = L.itemStatus(tasks[1], r, []);
    expect(status.key).toBe("abandoned");
    expect(status.label).toBe("Abandoned");
  });
});

describe("events of the current work item", () => {
  // scenario: events-of-the-current-work-item/only-the-current-item
  it("shows only the in-progress item's events from all attempts, newest first", () => {
    const tasks = [task("1.1", "done"), task("1.2", "in_progress", 2), task("1.3", "pending", 0)];
    const r = run("building", tasks);
    const events = [
      ev(1, "attempt", { taskId: "1.1", attempt: 1 }),
      ev(2, "step", { taskId: "1.1", attempt: 1 }),
      ev(3, "task.done", { taskId: "1.1", attempt: 1 }),
      ev(4, "attempt", { taskId: "1.2", attempt: 1 }),
      ev(5, "gate", { taskId: "1.2", attempt: 1, gate: "red", outcome: "failed" }),
      ev(6, "attempt", { taskId: "1.2", attempt: 2 }),
      ev(7, "step", { taskId: "1.2", attempt: 2 }),
      ev(8, "gate", { taskId: "1.2", attempt: 2, gate: "review", outcome: "ok" }),
    ];
    expect(L.currentItem(r, events).id).toBe("1.2");
    expect(seqs(L.visibleEvents(r, events))).toEqual([8, 7, 6, 5, 4]);
  });

  // scenario: events-of-the-current-work-item/next-item-takes-over
  it("shows only the next item's events once the previous item is done and the next has started", () => {
    const tasks = [task("1.1", "done"), task("1.2", "done"), task("1.3", "in_progress")];
    const r = run("building", tasks);
    const events = [
      ev(1, "attempt", { taskId: "1.1", attempt: 1 }),
      ev(2, "task.done", { taskId: "1.1", attempt: 1 }),
      ev(3, "attempt", { taskId: "1.2", attempt: 1 }),
      ev(4, "gate", { taskId: "1.2", attempt: 1, gate: "red", outcome: "failed" }),
      ev(5, "attempt", { taskId: "1.2", attempt: 2 }),
      ev(6, "task.done", { taskId: "1.2", attempt: 2 }),
      ev(7, "attempt", { taskId: "1.3", attempt: 1 }),
      ev(8, "step", { taskId: "1.3", attempt: 1 }),
    ];
    expect(L.currentItem(r, events).id).toBe("1.3");
    expect(seqs(L.visibleEvents(r, events))).toEqual([8, 7]);
  });

  // scenario: events-of-the-current-work-item/stopped-item-keeps-its-events
  it("keeps the stopped item's events when a run waits for a person or has failed", () => {
    const tasks = [task("1.1", "done"), task("1.2", "in_progress", 2)];
    const events = [
      ev(1, "attempt", { taskId: "1.1", attempt: 1 }),
      ev(2, "task.done", { taskId: "1.1", attempt: 1 }),
      ev(3, "attempt", { taskId: "1.2", attempt: 1 }),
      ev(4, "gate", { taskId: "1.2", attempt: 1, gate: "red", outcome: "failed" }),
      ev(5, "attempt", { taskId: "1.2", attempt: 2 }),
      ev(6, "stopped", { taskId: "1.2" }),
    ];
    for (const state of ["awaiting_human", "failed"]) {
      const r = run(state, tasks);
      expect(L.currentItem(r, events).id).toBe("1.2");
      expect(seqs(L.visibleEvents(r, events))).toEqual([6, 5, 4, 3]);
    }
  });

  // scenario: events-of-the-current-work-item/stopped-before-a-new-attempt
  it("shows the events of a pending item that the latest stop names", () => {
    const tasks = [task("1.1", "done"), task("1.2", "pending", 1)];
    const r = run("failed", tasks);
    const events = [
      ev(1, "attempt", { taskId: "1.1", attempt: 1 }),
      ev(2, "task.done", { taskId: "1.1", attempt: 1 }),
      ev(3, "attempt", { taskId: "1.2", attempt: 1 }),
      ev(4, "gate", { taskId: "1.2", attempt: 1, gate: "red", outcome: "failed" }),
      ev(5, "stopped", { taskId: "1.2" }),
    ];
    expect(L.currentItem(r, events).id).toBe("1.2");
    expect(seqs(L.visibleEvents(r, events))).toEqual([5, 4, 3]);
  });
});

describe("events when no work item is current", () => {
  // scenario: events-when-no-work-item-is-current/planning
  it("shows the planning events of a run without tasks, newest first", () => {
    const r = run("planning", []);
    const events = [
      ev(1, "plan.start"),
      ev(2, "step", { role: "planner" }),
      ev(3, "gate", { gate: "plan-valid", outcome: "ok" }),
    ];
    expect(L.currentItem(r, events)).toBeNull();
    expect(seqs(L.visibleEvents(r, events))).toEqual([3, 2, 1]);
  });

  // scenario: events-when-no-work-item-is-current/shipping
  it("shows the shipping stage's events and none of the tasks' or planning events", () => {
    const tasks = [task("1.1", "done"), task("1.2", "done")];
    const r = run("shipping", tasks);
    const events = [
      ev(1, "plan.start"),
      ev(2, "gate", { gate: "plan-valid", outcome: "ok" }),
      ev(3, "attempt", { taskId: "1.1", attempt: 1 }),
      ev(4, "task.done", { taskId: "1.1", attempt: 1 }),
      ev(5, "attempt", { taskId: "1.2", attempt: 1 }),
      ev(6, "task.done", { taskId: "1.2", attempt: 1 }),
      ev(7, "gate", { gate: "final-verification", outcome: "ok" }),
      ev(8, "approval", { gate: "ship", outcome: "ok" }),
    ];
    expect(L.currentItem(r, events)).toBeNull();
    const shown = L.visibleEvents(r, events);
    expect(shown.some((e: any) => e.gate === "final-verification")).toBe(true);
    expect(shown.some((e: any) => e.taskId !== undefined)).toBe(false);
    expect(shown.some((e: any) => e.seq <= 6)).toBe(false);
    expect(seqs(shown)).toEqual([8, 7]);
  });

  // scenario: events-when-no-work-item-is-current/follow-up-round
  it("shows the follow-up round's events from follow-up.start on, newest first", () => {
    const tasks = [task("1.1", "done"), task("1.2", "done")];
    const r = run("building", tasks);
    const events = [
      ev(1, "attempt", { taskId: "1.1", attempt: 1 }),
      ev(2, "task.done", { taskId: "1.1", attempt: 1 }),
      ev(3, "attempt", { taskId: "1.2", attempt: 1 }),
      ev(4, "task.done", { taskId: "1.2", attempt: 1 }),
      ev(5, "gate", { gate: "final-verification", outcome: "ok" }),
      ev(6, "approval", { gate: "ship", outcome: "ok" }),
      ev(7, "follow-up.start"),
      ev(8, "attempt", { taskId: "follow-up", attempt: 1 }),
      ev(9, "step", { taskId: "follow-up", attempt: 1 }),
    ];
    expect(L.currentItem(r, events)).toBeNull();
    expect(seqs(L.visibleEvents(r, events))).toEqual([9, 8, 7]);
  });
});
