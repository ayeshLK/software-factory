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

export interface ReviewVerdict {
  approve: boolean;
  comments: string;
  /** Things worth a human's attention even when approving. They raise the computed risk. */
  concerns: string[];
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
  const o = obj as { approve?: unknown; comments?: unknown; concerns?: unknown };
  if (typeof o.approve !== "boolean") return 'the JSON must have a boolean "approve"';
  const concerns = Array.isArray(o.concerns) ? o.concerns.filter((c): c is string => typeof c === "string") : [];
  return { approve: o.approve, comments: typeof o.comments === "string" ? o.comments : "", concerns };
}
