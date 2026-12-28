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

/** A test the reviewer wants from the tester: the part of the spec it rests on, and the behavior to assert. */
export interface TestRequest {
  for: string;
  assert: string;
}

export interface ReviewVerdict {
  approve: boolean;
  comments: string;
  /** Things worth a human's attention even when approving. They raise the computed risk. */
  concerns: string[];
  /** Missing or weak tests. Only the tester writes tests, so these do not go to the coder. */
  tests: TestRequest[];
}

/** Read the reviewer's structured verdict out of its reply. Returns an error string when it is unusable. */
export function parseVerdict(reply: string): ReviewVerdict | string {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start === -1 || end <= start) return "the reply contained no JSON object";
  let obj: unknown;
  try {
    obj = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return "the reply's JSON could not be parsed";
  }
  const o = obj as { approve?: unknown; comments?: unknown; concerns?: unknown; tests?: unknown };
  if (typeof o.approve !== "boolean") return 'the JSON must have a boolean "approve"';
  const concerns = Array.isArray(o.concerns) ? o.concerns.filter((c): c is string => typeof c === "string") : [];
  const tests = (Array.isArray(o.tests) ? o.tests : []).flatMap((entry: unknown): TestRequest[] => {
    const e = entry as { for?: unknown; assert?: unknown } | null;
    return typeof e?.for === "string" && typeof e.assert === "string" && e.assert.trim() ? [{ for: e.for.trim(), assert: e.assert.trim() }] : [];
  });
  return { approve: o.approve, comments: typeof o.comments === "string" ? o.comments : "", concerns, tests };
}

/** Who is at fault when the checks fail. "unsure" covers a reply that could not be used. */
export type Fault = "code" | "test" | "both" | "unsure";

/** A test file the judge blames: either it cannot run, or one of its lines contradicts a quoted part of the plan. */
export interface TestFault {
  file: string;
  kind: "broken" | "wrong";
  /** For a wrong assertion: the scenario or tester direction, its words, and the test line that contradicts them. */
  for?: string;
  spec?: string;
  line?: string;
}

export interface Judgement {
  faults: TestFault[];
  fault: Fault;
  /** What to fix. */
  note: string;
  /** Why the judge decided so. */
  why: string;
}

/** Read the judge's reply. Anything that is not a clear answer is "unsure", so that a person decides. */
export function parseJudgement(reply: string): Judgement {
  const unsure = (why: string): Judgement => ({ fault: "unsure", note: "", why, faults: [] });
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start === -1 || end <= start) return unsure("the judge's reply contained no JSON object");
  let obj: unknown;
  try {
    obj = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return unsure("the judge's reply could not be parsed");
  }
  const o = obj as { fault?: unknown; note?: unknown; why?: unknown; tests?: unknown };
  if (o.fault !== "code" && o.fault !== "test" && o.fault !== "both" && o.fault !== "unsure") return unsure("the judge's reply named no fault");
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const listed = Array.isArray(o.tests) ? o.tests : [];
  const read = listed.flatMap((entry: unknown): TestFault[] => {
    const e = entry as { file?: unknown; kind?: unknown; for?: unknown; spec?: unknown; line?: unknown } | null;
    const file = text(e?.file);
    if (!file || (e!.kind !== "broken" && e!.kind !== "wrong")) return [];
    return [{ file, kind: e!.kind, for: text(e!.for), spec: text(e!.spec), line: text(e!.line) }];
  });
  // One unreadable entry makes the whole list unusable: a partial correction is not what was judged.
  const faults = read.length === listed.length ? read : [];
  return { fault: o.fault, note: text(o.note) ?? "", why: text(o.why) ?? "", faults };
}

/** The blind check's answer: which version of a test checks the plan better. Anything unclear is "unclear". */
export function parseComparison(reply: string): "A" | "B" | "equal" | "unclear" {
  const found = /\{[\s\S]*\}/.exec(reply)?.[0];
  try {
    const better = (JSON.parse(found ?? "") as { better?: unknown }).better;
    return better === "A" || better === "B" || better === "equal" ? better : "unclear";
  } catch {
    return "unclear";
  }
}
