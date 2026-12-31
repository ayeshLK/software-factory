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

/* eslint-disable @typescript-eslint/no-explicit-any */

import { runInContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { serve, settle } from "./support/dashboard.js";

const REJECTING = "Rejecting marks the run as failed. It cannot be reopened. Its branch stays unchanged.";
const FINISHING =
  "The run's worktrees and local branches will be removed. Its history is kept. The run cannot be continued afterwards.";

/** The whole dashboard script, with the dialog it opens and the elements that dialog is made of. */
async function dashboard() {
  const run = { id: "r1", state: "awaiting_human", driving: false, updatedAt: "2026-01-01T10:00:00.000Z" };
  const board = await serve({ runs: [] });
  board.context.window.fetch = async (path: string) => {
    const body = path === "/api/whoami" ? { name: "Ada" } : path.endsWith("/events") ? [] : run;
    return { ok: true, status: 200, json: async () => body };
  };
  const inScript = (code: string): any => runInContext(code, board.context);
  inScript("decisionDialog.showModal = function () { this.open = true; }; decisionDialog.close = function () { this.open = false; };");
  const dialog = inScript("decisionDialog");
  const cancel = inScript("decisionCancel");
  return {
    dialog,
    name: inScript("decisionName"),
    reason: inScript("reasonField"),
    explanation: board.find("#decision-explanation"),
    confirm: board.find("#decision-confirm"),
    async open(action: "approve" | "reject" | "finish") {
      const label = action[0]!.toUpperCase() + action.slice(1);
      inScript(`void openDecision("r1", "${action}", "${label}")`);
      await settle();
      await settle();
      expect(dialog.open, `the ${action} dialog is open`).toBe(true);
    },
    cancel() {
      cancel.click();
      dialog.close();
    },
  };
}

/** What a person reads in an element: nothing when it is hidden. */
const shown = (element: any): string => (element.hidden ? "" : element.textContent);

describe("rejection is final", () => {
  // scenario: rejection-is-final/reject-dialog-text
  it("says that rejecting is final and labels the confirm button Reject run", async () => {
    const page = await dashboard();
    // Approve comes first, so that the reject dialog has to show again what approving hides.
    await page.open("approve");
    page.cancel();
    await page.open("reject");
    expect(shown(page.explanation)).toBe(REJECTING);
    expect(shown(page.confirm)).toBe("Reject run");
    expect(page.name.hidden).toBe(false);
    expect(page.name.value).toBe("Ada");
    expect(page.reason.hidden).toBe(false);
  });

  // scenario: rejection-is-final/other-dialogs-unchanged
  it("leaves nothing from a cancelled reject dialog in the approve and finish dialogs", async () => {
    const page = await dashboard();
    await page.open("reject");
    page.cancel();

    await page.open("approve");
    expect(shown(page.confirm)).toBe("Confirm");
    expect(shown(page.explanation)).toBe("");
    expect(page.reason.hidden).toBe(true);
    page.cancel();

    await page.open("finish");
    expect(shown(page.confirm)).toBe("Confirm");
    expect(shown(page.explanation)).toBe(FINISHING);
    expect(page.reason.hidden).toBe(true);
  });
});
