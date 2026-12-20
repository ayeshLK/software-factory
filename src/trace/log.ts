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

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { EventSchema, type FactoryEvent } from "../schemas/events.js";

export type NewEvent = Omit<FactoryEvent, "seq" | "ts" | "runId" | "versions"> & {
  versions?: Partial<FactoryEvent["versions"]>;
};

/** Longest string an event may carry in `data`. Longer content belongs in an evidence file, referenced by `evidenceRef`. */
export const MAX_DATA_CHARS = 500;

function clampData(data: NonNullable<NewEvent["data"]>): NonNullable<NewEvent["data"]> {
  return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, typeof v === "string" && v.length > MAX_DATA_CHARS ? `${v.slice(0, MAX_DATA_CHARS)}…` : v]));
}

/** Append-only JSONL event log. There is deliberately no API to modify or delete an event. */
export class EventLog {
  private seq = 0;

  constructor(
    readonly path: string,
    private readonly runId: string,
    private readonly base: FactoryEvent["versions"],
    private readonly clock: () => Date = () => new Date(),
  ) {
    mkdirSync(dirname(path), { recursive: true });
    this.seq = this.read().at(-1)?.seq ?? 0;
  }

  append(event: NewEvent): FactoryEvent {
    const full = EventSchema.parse({
      ...event,
      data: event.data && clampData(event.data),
      seq: this.seq + 1,
      ts: this.clock().toISOString(),
      runId: this.runId,
      versions: { ...this.base, ...event.versions },
    });
    appendFileSync(this.path, JSON.stringify(full) + "\n");
    this.seq = full.seq;
    return full;
  }

  read(): FactoryEvent[] {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => EventSchema.parse(JSON.parse(l)));
  }
}
