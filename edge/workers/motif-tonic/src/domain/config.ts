// The Tonic Motif's own configuration, the frame (TON-0002). Pure, and it
// loads in plain Node with no WASM: the deploy checks a frame with it. The
// keys Tonic trusts, the claims keys and the publish keys, are read by
// @polyphony/motif's parseKeyConfig.
import { type TonicFrame, parseFrame } from "@polyphony/tonic";

/** What is wrong with the frame, by name only: never its value. */
export type FrameProblem = "missing-frame" | "malformed-frame" | `frame:${"owner" | "about" | "source"}:${string}`;

export type ParsedFrame = { readonly ok: true; readonly value: TonicFrame } | { readonly ok: false; readonly problem: FrameProblem };

const FRAME_MEMBERS = ["about", "owner", "source"];

/**
 * The frame every answer carries (`TONIC_FRAME`): JSON `{"owner","about","source"}`,
 * exactly those members, each checked by TON-0001's parseFrame. A refusal
 * names the field and rule, never the value (D-104, D-141).
 */
export function parseTonicFrame(text: unknown): ParsedFrame {
  if (typeof text !== "string" || text.length === 0) return { ok: false, problem: "missing-frame" };
  let value: unknown;
  try {
    value = text.isWellFormed() ? JSON.parse(text) : undefined;
  } catch {
    value = undefined;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, problem: "malformed-frame" };
  const keys = Object.keys(value).sort();
  if (keys.length !== FRAME_MEMBERS.length || keys.some((k, i) => k !== FRAME_MEMBERS[i])) return { ok: false, problem: "malformed-frame" };
  const { owner, about, source } = value as Record<string, unknown>;
  const frame = parseFrame(owner, about, source);
  return frame.ok ? { ok: true, value: frame.frame } : { ok: false, problem: `frame:${frame.field}:${frame.rule}` };
}
