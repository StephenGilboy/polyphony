// The chat turn's Server-Sent Events (OVT-0005 PR 3). Pure. Four events:
// `tool` (a Tool is being called, by name), `text` (a chunk of the answer),
// `done`, and `error` (the plan's refusal JSON). Every `data` line is one
// line of JSON, so nothing a model or a Tool writes can start a new line,
// event or field, and nothing is HTML: the page renders text (OVT-0006).
import { type ChatCode, refusal } from "./answers.ts";

export type ChatEvent = { readonly kind: "tool"; readonly tool: string } | { readonly kind: "text"; readonly text: string } | { readonly kind: "done" } | { readonly kind: "error"; readonly code: ChatCode };

/** Code points per `text` event: small enough to show the answer arriving, large enough to keep events few. */
export const CHUNK = 160;

/** One event, as the bytes' text: `event: <kind>` then one `data:` line of JSON, then a blank line. */
export function encodeEvent(e: ChatEvent): string {
  let data: unknown;
  switch (e.kind) {
    case "tool":
      data = { tool: e.tool };
      break;
    case "text":
      data = { text: e.text };
      break;
    case "done":
      data = {};
      break;
    case "error":
      data = refusal(e.code).body;
      break;
  }
  // JSON.stringify escapes CR and LF; U+2028 and U+2029 are escaped too, since some readers split lines on them.
  const json = JSON.stringify(data).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `event: ${e.kind}\ndata: ${json}\n\n`;
}

/** An answer as `text` events of at most CHUNK code points each, never splitting a surrogate pair. */
export function textEvents(text: string): ChatEvent[] {
  const points = Array.from(text);
  const out: ChatEvent[] = [];
  for (let i = 0; i < points.length; i += CHUNK) out.push({ kind: "text", text: points.slice(i, i + CHUNK).join("") });
  return out;
}
