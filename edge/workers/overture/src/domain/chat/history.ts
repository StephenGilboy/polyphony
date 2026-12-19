// A chat turn's body and its history (OVT-0005 PR 2). Pure. The page sends
// `{"model": <id>, "message": <text>, "history": [{"role": "user" |
// "assistant", "content": <text>}, ...]}` and nothing else: no system or
// tool role, no tool_calls, no other key, so a visitor can't put words in
// the system prompt or fake a Tool result (B5). Every text is NFC-normalized
// here, before it is counted, limited or sent, so the bytes the cap counts
// are the bytes the tokenizer sees (a tokenizer that normalizes again finds
// nothing to change).
import { type ChatLimits, codePoints } from "./limits.ts";

export type Role = "user" | "assistant";

export interface Entry {
  readonly role: Role;
  readonly content: string;
}

export interface Turn {
  readonly model: unknown;
  readonly message: string;
  readonly history: readonly Entry[];
}

/** The most history entries a body may carry before trimming; past this the request isn't one the page sends. */
export const HISTORY_ENTRIES_MAX = 200;

function exactly(o: unknown, keys: readonly string[]): o is Record<string, unknown> {
  if (o === null || typeof o !== "object" || Array.isArray(o)) return false;
  return Object.keys(o).sort().join(",") === [...keys].sort().join(",");
}

function entryOf(v: unknown): Entry | null {
  if (!exactly(v, ["content", "role"])) return null;
  const { role, content } = v;
  if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
  return { role, content: content.normalize("NFC") };
}

/** The turn a parsed body holds, or null when it is anything the page would never send. The model is checked later (models.ts). */
export function turnOf(body: unknown): Turn | null {
  if (!exactly(body, ["history", "message", "model"])) return null;
  const { model, message, history } = body;
  if (typeof message !== "string" || !Array.isArray(history) || history.length > HISTORY_ENTRIES_MAX) return null;
  const entries: Entry[] = [];
  for (const h of history) {
    const e = entryOf(h);
    if (e === null) return null;
    entries.push(e);
  }
  return { model, message: message.normalize("NFC"), history: entries };
}

/** Whether a message is within the limit: not empty, and at most `messageChars` code points. */
export function messageFits(message: string, limits: ChatLimits): boolean {
  const n = codePoints(message);
  return n > 0 && n <= limits.messageChars;
}

/** The newest entries that fit both history limits, oldest dropped first, in their order. */
export function trimHistory(history: readonly Entry[], limits: ChatLimits): readonly Entry[] {
  const kept: Entry[] = [];
  let chars = 0;
  for (let i = history.length - 1; i >= 0 && kept.length < limits.historyTurns; i--) {
    const e = history[i] as Entry;
    chars += codePoints(e.content);
    if (chars > limits.historyChars) break;
    kept.push(e);
  }
  return kept.reverse();
}
