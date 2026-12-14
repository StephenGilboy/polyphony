// Tonic's deploy config (TON-0005 PR 2): the check the deploy and the guard
// run on POLYPHONY_TONIC_FRAME before it reaches Tonic's vars. The frame is
// judged by Tonic's own parseFrame (edge/packages/tonic, pure), so the
// deploy and Tonic can't disagree; it lives here, not in the testkit's
// environments.ts, because that file must stay import-free. A problem names
// the variable and the rule, never the value (D-104, D-141).
import { parseFrame } from "../../../../edge/packages/tonic/src/domain/frame.ts";

export const TONIC_FRAME_VAR = "POLYPHONY_TONIC_FRAME";
const FRAME_MEMBERS = ["about", "owner", "source"];

/** What is wrong with POLYPHONY_TONIC_FRAME, or null: a JSON object of exactly owner, about and source that Tonic accepts. */
export function tonicFrameProblem(raw) {
  if (typeof raw !== "string" || raw === "") return `${TONIC_FRAME_VAR} is not set`;
  let v;
  try {
    v = raw.isWellFormed() ? JSON.parse(raw) : undefined;
  } catch {
    v = undefined;
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) return `${TONIC_FRAME_VAR} must be a JSON object with exactly owner, about and source`;
  const keys = Object.keys(v).sort();
  if (keys.length !== FRAME_MEMBERS.length || keys.some((k, i) => k !== FRAME_MEMBERS[i])) return `${TONIC_FRAME_VAR} must be a JSON object with exactly owner, about and source`;
  const f = parseFrame(v.owner, v.about, v.source);
  return f.ok ? null : `${TONIC_FRAME_VAR}: Tonic refuses its ${f.field} (${f.rule})`;
}
