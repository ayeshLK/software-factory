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
const { currentItem, itemStatus, visibleEvents } = runInNewContext(
  `${boardLogic}\n;({ currentItem, itemStatus, visibleEvents })`,
  {},
) as any;

const task = (id: string, status: string) => ({ id, status, attempts: 0 });
const run = (state: string, ...statuses: string[]) => ({
  state,
  tasks: statuses.map((status, i) => task(`1.${i + 1}`, status)),
});
const event = (seq: number, type: string, taskId?: string) => ({ seq, type, taskId });
const seqs = (shown: { seq: number }[]) => Array.from(shown, (e) => e.seq);
const keys = (r: ReturnType<typeof run>, events: unknown[] = []) =>
  r.tasks.map((t) => itemStatus(t, r, events).key);

describe("item status", () => {
  it("follows the task status while building (scenario: work-item-status/status-while-building, work-item-status/abandoned-item)", () => {
    const r = run("building", "done", "in_progress", "pending", "abandoned");
    expect(keys(r)).toEqual(["done", "in_progress", "pending", "abandoned"]);
    expect(itemStatus(r.tasks[1], r, [])).toMatchObject({ label: "In progress", icon: expect.any(String) });
  });

  it("marks the current item of a stopped run (scenario: work-item-status/run-waits-on-an-item, work-item-status/run-failed-on-an-item)", () => {
    expect(keys(run("awaiting_human", "done", "in_progress", "pending"))).toEqual(["done", "needs_you", "pending"]);
    expect(keys(run("failed", "done", "in_progress", "pending"))).toEqual(["done", "failed", "pending"]);
  });
});

describe("visible events", () => {
  const events = [
    event(1, "plan.step"),
    event(2, "step", "1.1"),
    event(3, "task.done", "1.1"),
    event(4, "step", "1.2"),
    event(5, "attempt", "1.2"),
  ];

  it("shows only the current item, newest first, without mutating the input (scenario: events-of-the-current-work-item/only-the-current-item, events-of-the-current-work-item/next-item-takes-over)", () => {
    expect(seqs(visibleEvents(run("building", "done", "in_progress", "pending"), events))).toEqual([5, 4]);
    const later = [...events, event(6, "task.done", "1.2"), event(7, "step", "1.3")];
    expect(seqs(visibleEvents(run("building", "done", "done", "in_progress"), later))).toEqual([7]);
    expect(seqs(events)).toEqual([1, 2, 3, 4, 5]);
  });

  it.each(["awaiting_human", "failed"])("keeps the stopped item's events in %s (scenario: events-of-the-current-work-item/stopped-item-keeps-its-events)", (state) => {
    expect(seqs(visibleEvents(run(state, "done", "in_progress"), events))).toEqual([5, 4]);
  });

  it("names the item from the latest stop when none is in progress (scenario: events-of-the-current-work-item/stopped-before-a-new-attempt)", () => {
    const stopped = [...events, event(6, "stopped", "1.2")];
    const r = run("failed", "done", "pending");
    expect(currentItem(r, stopped).id).toBe("1.2");
    expect(seqs(visibleEvents(r, stopped))).toEqual([6, 5, 4]);
    expect(currentItem(run("building", "done", "pending"), stopped)).toBeNull();
    expect(currentItem(run("failed", "done", "done"), stopped)).toBeNull();
  });

  it("shows the planning stage (scenario: events-when-no-work-item-is-current/planning)", () => {
    const planning = [event(1, "plan.attempt"), event(2, "plan.step"), event(3, "gate")];
    expect(seqs(visibleEvents(run("planning"), planning))).toEqual([3, 2, 1]);
    expect(seqs(visibleEvents(run("awaiting_human"), planning))).toEqual([3, 2, 1]);
  });

  it("shows what follows the latest completed item while shipping (scenario: events-when-no-work-item-is-current/shipping)", () => {
    const shipping = [...events, event(6, "task.done", "1.2"), event(7, "gate")];
    expect(seqs(visibleEvents(run("shipping", "done", "done"), shipping))).toEqual([7]);
  });

  it("starts at the follow-up round (scenario: events-when-no-work-item-is-current/follow-up-round)", () => {
    const round = [
      event(1, "task.done", "1.1"),
      event(2, "shipped"),
      event(3, "follow-up.start"),
      event(4, "step", "follow-up"),
    ];
    expect(seqs(visibleEvents(run("building", "done"), round))).toEqual([4, 3]);
  });

  it("shows nothing for a done run (scenario: events-when-no-work-item-is-current/done-run)", () => {
    expect(seqs(visibleEvents(run("done", "done"), events))).toEqual([]);
    expect(currentItem(run("done", "in_progress"), events)).toBeNull();
  });
});
