// Tonic's deploy config (TON-0005 PR 2): the checks the deploy and the guard
// run on POLYPHONY_TONIC_FRAME and on the roots' tonic_publish_keys output
// before either reaches Tonic's vars. The frame is judged by Tonic's own
// parseFrame (edge/packages/tonic, pure), so the deploy and Tonic can't
// disagree; it lives here, not in the testkit's environments.ts, because
// that file must stay import-free. A problem names the variable or output
// and the rule, never the value (D-104, D-141).
import { parseFrame } from "../../../../edge/packages/tonic/src/domain/frame.ts";

export const TONIC_FRAME_VAR = "POLYPHONY_TONIC_FRAME";
const FRAME_MEMBERS = ["about", "owner", "source"];
const KID = /^[a-z0-9-]{1,32}$/;
const X = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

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

/** What is wrong with a tonic_publish_keys value, or null: a JWK Set of Ed25519 public keys (kty, crv, kid, x only), at least one, each kid once. */
export function tonicPublishKeysProblem(raw) {
  const bad = "tonic_publish_keys must be a JWK Set of one or more Ed25519 public keys (kty OKP, crv Ed25519, kid, x; no other member), each kid once";
  if (typeof raw !== "string" || raw === "") return bad;
  let v;
  try {
    v = JSON.parse(raw);
  } catch {
    return bad;
  }
  if (v === null || typeof v !== "object" || Array.isArray(v) || Object.keys(v).join() !== "keys" || !Array.isArray(v.keys) || v.keys.length === 0) return bad;
  const kids = new Set();
  for (const k of v.keys) {
    if (k === null || typeof k !== "object" || Object.keys(k).sort().join() !== "crv,kid,kty,x") return bad;
    if (k.kty !== "OKP" || k.crv !== "Ed25519" || typeof k.kid !== "string" || !KID.test(k.kid) || typeof k.x !== "string" || !X.test(k.x) || kids.has(k.kid)) return bad;
    kids.add(k.kid);
  }
  return null;
}
