// TonicFrame (TON-0001, D-104, D-141): the three values every answer carries
// that come from config, not from the document: the Owner's display name (for
// the fixed attributions), the `about` sentence and the `source` repository
// URL. TON-0002's shell reads them; there is no default, so code never names
// the Owner. They reach every answer, so they pass the same rules as the
// document's text and links.
import { urlRule } from "./link.ts";
import type { HttpsUrl, SafeText } from "./profile.ts";
import { textRule } from "./text.ts";

export const MAX_OWNER = 100;
export const MAX_ABOUT = 500;

export type TonicFrame = { readonly owner: SafeText; readonly about: SafeText; readonly source: HttpsUrl };

export type FrameResult =
  | { readonly ok: true; readonly frame: TonicFrame }
  | { readonly ok: false; readonly field: "owner" | "about" | "source"; readonly rule: string };

/** The frame from the configured values, or which one is refused and why. */
export function parseFrame(owner: unknown, about: unknown, source: unknown): FrameResult {
  for (const [field, value, max] of [["owner", owner, MAX_OWNER], ["about", about, MAX_ABOUT]] as const) {
    if (typeof value !== "string") return { ok: false, field, rule: "wrong_type" };
    const rule = textRule(value, max);
    if (rule !== null) return { ok: false, field, rule };
  }
  if (typeof source !== "string") return { ok: false, field: "source", rule: "wrong_type" };
  const rule = urlRule(source);
  if (rule !== null) return { ok: false, field: "source", rule };
  return { ok: true, frame: Object.freeze({ owner, about, source } as TonicFrame) };
}
