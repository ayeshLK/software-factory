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

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function section(): string {
  const doc = readFileSync("docs/control-plane.md", "utf8");
  const start = doc.indexOf("## What the dashboard shows");
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = doc.slice(start + 3);
  const next = rest.search(/\n## /);
  return next < 0 ? rest : rest.slice(0, next);
}

describe("docs/control-plane.md: What the dashboard shows", () => {
  it("names the seven board columns in lifecycle order", () => {
    const text = section();
    let at = -1;
    for (const name of ["Planning", "Plan approval", "Building", "Needs you", "Shipping", "Done", "Failed"]) {
      const i = text.indexOf(name, at + 1);
      expect(i, `column ${name} in order`).toBeGreaterThan(at);
      at = i;
    }
  });

  it("describes cards, filter, summary strip, detail panel and copy buttons", () => {
    const text = section();
    expect(text).toMatch(/card/i);
    expect(text).toMatch(/filter/i);
    expect(text).toMatch(/summary/i);
    expect(text).toMatch(/panel/i);
    expect(text).toMatch(/copy/i);
    expect(text).toContain("/api/report");
  });

  it("keeps the CLI decision commands", () => {
    const doc = readFileSync("docs/control-plane.md", "utf8");
    expect(doc).toContain("software-factory approve");
    expect(doc).toContain("software-factory reject");
    expect(section()).toMatch(/Needs you/);
  });
});

/** The section that explains deciding from the dashboard: the one naming both buttons. */
function decisionSection(): string {
  const doc = readFileSync("docs/control-plane.md", "utf8");
  const found = doc.split(/\n(?=## )/).find((s) => /\bApprove\b/.test(s) && /\bReject\b/.test(s));
  expect(found, "a section naming the Approve and Reject buttons").toBeDefined();
  return found!;
}

describe("docs/control-plane.md: deciding from the dashboard", () => {
  // scenario: decision-buttons/buttons-for-a-waiting-run
  it("describes the Approve and Reject buttons", () => {
    const text = decisionSection();
    expect(text).toMatch(/button/i);
    expect(text).toMatch(/Needs you/);
  });

  // scenario: decision-dialog/blank-name-not-sent, decision-dialog/reason-too-long
  it("describes the name field and the reject reason", () => {
    const text = decisionSection();
    expect(text).toMatch(/your name|name field/i);
    expect(text).toMatch(/reason/i);
  });

  // scenario: plan-approval-left-to-the-terminal/plan-approval-command, decision-refusals/ship-approval-stays-in-the-terminal
  it("says plan and ship approvals are answered with resume in a terminal", () => {
    const text = decisionSection();
    expect(text).toContain("resume <run>");
    expect(text).toMatch(/\bplan\b/i);
    expect(text).toMatch(/\bship/i);
    expect(text).toMatch(/terminal/i);
  });

  // scenario: dashboard-started-processes-end-with-the-server/shutdown-stops-children
  it("describes the log file and what happens to started processes on shutdown", () => {
    const text = decisionSection();
    expect(text).toContain("dashboard-resume.log");
    expect(text).toMatch(/stop|shut/i);
    expect(text).toMatch(/server|serve|Ctrl\+C/i);
    expect(text).toContain("resume <run>");
  });

  // scenario: decision-endpoints/approve-continues-the-run, decision-endpoints/reject-from-the-dashboard
  it("no longer says the dashboard is read-only or that decisions stay in the CLI", () => {
    const doc = readFileSync("docs/control-plane.md", "utf8");
    expect(doc).not.toMatch(/read[- ]only/i);
    expect(doc).not.toContain("Decisions stay in the CLI");
  });
});
