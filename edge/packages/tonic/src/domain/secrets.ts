// The secret-pattern net (TON-0003), run after TON-0001's parser and before
// any write: refuses known token and key shapes in the document's text, and
// the writer's own key material anywhere in it (the publish command's key and
// KV token; Tonic's signing key since TON-0007). A net, like D-51's
// contact-detail net, not a proof; FU-420 asks whether it belongs in the
// parser, where Tonic would apply it on read too. Pure. A finding names the
// rule and the path, never the value.
import type { ProfileDocument } from "./profile.ts";

export type SecretRule = "run-credential" | "github-token" | "private-key-block" | "jwk-private-member" | "aws-access-key" | "long-opaque-run";
export type SecretFinding = { readonly rule: SecretRule; readonly path: string };

const SHAPES: readonly [SecretRule, RegExp][] = [
  ["github-token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})/],
  ["private-key-block", /-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|KEY BLOCK)-----/],
  ["jwk-private-member", /"(?:d|p|q|dp|dq|qi|k)"\s*:\s*"/],
  ["aws-access-key", /\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[A-Z2-7]{16}\b/],
  // Cloudflare API tokens, publish seeds, signatures and most other bearer
  // secrets are long runs of base64url characters; prose and names aren't.
  ["long-opaque-run", /[A-Za-z0-9_-]{32,}/],
];

/** Every string in the document with its path (`roles[0].highlights[1].text`), and whether it is a link URL. */
function* strings(v: unknown, path: string): Generator<{ path: string; text: string; url: boolean }> {
  if (typeof v === "string") {
    yield { path, text: v, url: /(^|\.)url$/.test(path) };
    return;
  }
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) yield* strings(v[i], `${path}[${i}]`);
    return;
  }
  if (v !== null && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) yield* strings(x, path === "" ? k : `${path}.${k}`);
  }
}

/** Every finding in `doc`, in document order, at most one per string (as secretFinding judges each). */
export function secretFindings(doc: ProfileDocument, credentials: readonly string[]): SecretFinding[] {
  const own = credentials.filter((c) => c.length >= 16);
  const out: SecretFinding[] = [];
  for (const s of strings(doc, "")) {
    if (own.some((c) => s.text.includes(c))) {
      out.push({ rule: "run-credential", path: s.path });
      continue;
    }
    if (s.url) continue;
    const hit = SHAPES.find(([, re]) => re.test(s.text));
    if (hit !== undefined) out.push({ rule: hit[0], path: s.path });
  }
  return out;
}

/**
 * The first finding in `doc`, or null. `credentials` are the run's own
 * secrets (the publish seed, the KV token): any string containing one is
 * refused, link URLs included. The shapes skip link URLs, whose rules are
 * the parser's.
 */
export function secretFinding(doc: ProfileDocument, credentials: readonly string[]): SecretFinding | null {
  return secretFindings(doc, credentials)[0] ?? null;
}
