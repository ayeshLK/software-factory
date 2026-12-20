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

import { join } from "node:path";
import type { RunStore } from "../run/store.js";

/** Where a run keeps its trace: next to its state, under the run directory. Local by default. */
export const runFiles = (store: RunStore, runId: string) => ({
  dir: store.dir(runId),
  run: join(store.dir(runId), "run.json"),
  events: join(store.dir(runId), "events.jsonl"),
  evidence: join(store.dir(runId), "evidence"),
  planDraft: join(store.dir(runId), "plan-draft"),
  planApproved: join(store.dir(runId), "plan-approved"),
  planEdits: join(store.dir(runId), "plan-edits.diff"),
});
