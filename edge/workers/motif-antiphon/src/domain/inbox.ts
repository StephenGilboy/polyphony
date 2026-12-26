// The Owner's reads (ANT-0006 PR 3). Pure. What a Message says and what is
// in effect for it are antiphon-core's; this file checks the filters and the
// page marker, and lays out the answers. A stranger's words only ever appear
// where the core put them: under `stated`, `machine_summary` and
// `sender_words`.
import type { InEffect, InboxEntry, OwnerView } from "@polyphony/antiphon";
import type { ParsedArgs } from "@polyphony/motif/domain";
import { PRIORITIES, type Priority, STATES, type State, TOOL_INBOX, TOOL_MESSAGE, TOOL_SENDERS } from "./names.ts";
import { type ToolOutcome, okAnswer } from "./tools.ts";

/** How many rows a page holds. */
export const PAGE = 20;

/** The last row of the page before, by the inbox's order. */
export type InboxPlace = { readonly priority: number; readonly minute: number; readonly row: number };
/** The last Mark of the page before. */
export type MarkPlace = { readonly minute: number; readonly row: number };

/** What the inbox is narrowed to. No `state`: what waits, received and read. */
export type InboxFilter = {
  readonly priority: number | undefined;
  readonly category: string | undefined;
  readonly tag: string | undefined;
  readonly state: State | undefined;
  readonly after: InboxPlace | undefined;
};

export type ReadArgs =
  | ({ readonly tool: typeof TOOL_INBOX } & InboxFilter)
  | { readonly tool: typeof TOOL_MESSAGE; readonly reference: string }
  | { readonly tool: typeof TOOL_SENDERS; readonly after: MarkPlace | undefined };

/** `count` whole numbers joined by dots, each written one way only, or undefined. */
function numbers(v: unknown, count: number): readonly number[] | undefined {
  if (typeof v !== "string" || !/^(?:0|[1-9]\d{0,15})(?:\.(?:0|[1-9]\d{0,15}))*$/.test(v)) return undefined;
  const all = v.split(".").map(Number);
  return all.length === count && all.every(Number.isSafeInteger) ? all : undefined;
}

/** The longest Category or Tag id (antiphon-core's MAX_ID_CHARS). */
const MAX_ID = 32;
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_ID;
const FILTERS = new Set(["priority", "category", "tag", "state", "after"]);

function parseInbox(args: Readonly<Record<string, unknown>>): ParsedArgs<ReadArgs> {
  if (!Object.keys(args).every((k) => FILTERS.has(k))) return { ok: false };
  const has = (k: string) => Object.hasOwn(args, k);
  const priority = PRIORITIES.indexOf(args.priority as Priority);
  if (has("priority") && priority < 0) return { ok: false };
  if (has("state") && !STATES.includes(args.state as State)) return { ok: false };
  if ((has("category") && !isId(args.category)) || (has("tag") && !isId(args.tag))) return { ok: false };
  const after = numbers(args.after, 3) as [number, number, number] | undefined;
  if (has("after") && (after === undefined || after[0] >= PRIORITIES.length)) return { ok: false };
  return {
    ok: true,
    value: {
      tool: TOOL_INBOX,
      priority: has("priority") ? priority : undefined,
      category: args.category as string | undefined,
      tag: args.tag as string | undefined,
      state: args.state as State | undefined,
      after: after && { priority: after[0], minute: after[1], row: after[2] },
    },
  };
}

/** A read's arguments; not ok for a wrong shape or any key the Tool doesn't list. Undefined when `tool` isn't one of these. */
export function parseReadArgs(tool: string, args: Readonly<Record<string, unknown>>): ParsedArgs<ReadArgs> | undefined {
  const keys = Object.keys(args);
  switch (tool) {
    case TOOL_INBOX:
      return parseInbox(args);
    case TOOL_MESSAGE:
      // Any text will do: one that isn't a reference names no Message, which is not_found like every other.
      return keys.length === 1 && typeof args.reference === "string" ? { ok: true, value: { tool, reference: args.reference } } : { ok: false };
    case TOOL_SENDERS: {
      if (keys.length === 0) return { ok: true, value: { tool, after: undefined } };
      const after = numbers(args.after, 2) as [number, number] | undefined;
      return keys.length === 1 && after !== undefined ? { ok: true, value: { tool, after: { minute: after[0], row: after[1] } } } : { ok: false };
    }
    default:
      return undefined;
  }
}

/** What SQL sorts and filters a Message by. */
export type Copies = { readonly priority: number; readonly category: string; readonly tags: readonly string[] };

/** The copies of what is in effect. */
export function copiesOf(now: InEffect): Copies {
  return { priority: PRIORITIES.indexOf(now.priority.value), category: now.category.value, tags: now.tags.value };
}

/** Whether two sets of copies say the same, whatever the order of the Tags. */
export function sameCopies(a: Copies, b: Copies): boolean {
  const tags = (c: Copies) => JSON.stringify([...c.tags].sort());
  return a.priority === b.priority && a.category === b.category && tags(a) === tags(b);
}

const time = (minute: number): string => new Date(minute * 60_000).toISOString();

/** A page's rows, cut from up to PAGE + 1 read, and its last one when there are more. */
export function pageOf<T>(rows: readonly T[]): { readonly page: readonly T[]; readonly last: T | undefined } {
  const page = rows.slice(0, PAGE);
  return { page, last: rows.length > PAGE ? page.at(-1) : undefined };
}

/** A Message whose records antiphon-core can't read: shown, so the fault is seen, with nothing from it. */
export type Unreadable = { readonly reference: string; readonly unreadable: true };
export const unreadable = (reference: string): Unreadable => ({ reference, unreadable: true });

export type InboxRow = Unreadable | ({ readonly reference: string; readonly arrived: string; readonly state: string; readonly deleted_on?: string } & InboxEntry);

/** When a Spam Message goes, as the Owner reads it: a day since the Unix epoch, or null for one that isn't Spam. */
const deletedOn = (day: number | null) => (day === null ? {} : { deleted_on: time(day * 1440).slice(0, 10) });

/** One row of the inbox. `day`: when it is due to be deleted, if it is Spam. */
export function inboxRow(row: { reference: string; minute: number; state: string }, entry: InboxEntry, day: number | null): InboxRow {
  return { reference: row.reference, arrived: time(row.minute), state: row.state, ...deletedOn(day), ...entry };
}

/** antiphon.inbox's answer. `last`: where this page ended, when there are more. */
export function inboxAnswer(messages: readonly InboxRow[], last: InboxPlace | undefined, drift: boolean): ToolOutcome {
  const next = last === undefined ? null : `${last.priority}.${last.minute}.${last.row}`;
  const reasons = [...(messages.some((m) => "unreadable" in m) ? ["unreadable"] : []), ...(drift ? ["inbox_drift"] : [])];
  return {
    ...okAnswer({ messages, next, ...(messages.length === 0 ? { note: "No Messages here." } : {}) }),
    reason: reasons.length > 0 ? reasons.join(":") : null,
    count: messages.length,
  };
}

const PLANS: ReadonlySet<unknown> = new Set(["immediate", "digest", "inbox_only", "nothing"]);
const PLAN_REASONS: ReadonlySet<unknown> = new Set(["already_notified", "spam", "low", "normal", "immediate", "flood_mode", "urgent_daily_cap"]);

/** What the Owner was told about a Message: antiphon-core's plan (ANT-0005 stores it) and the minute the email went. */
export function notificationOf(plan: string | null, sentMinute: number | null): unknown {
  if (plan === null) return null;
  let p: { kind?: { kind?: unknown }; reason?: unknown } | null;
  try {
    p = JSON.parse(plan) as typeof p;
  } catch {
    p = null;
  }
  const kind = p?.kind?.kind;
  const why = p?.reason;
  if (!PLANS.has(kind) || !PLAN_REASONS.has(why)) return { unreadable: true };
  return { plan: kind, why, sent: sentMinute === null ? null : time(sentMinute) };
}

/** antiphon.message's answer: one Message in full. `day`: when it is due to be deleted, if it is Spam. */
export function messageAnswer(row: { reference: string; minute: number; state: string }, day: number | null, notification: unknown, view: OwnerView): ToolOutcome {
  return { ...okAnswer({ reference: row.reference, arrived: time(row.minute), state: row.state, ...deletedOn(day), notification, ...view }), count: 1 };
}

/** antiphon.message's answer for a Message that can't be read. */
export function messageUnreadable(reference: string): ToolOutcome {
  return { ...okAnswer(unreadable(reference)), reason: "unreadable", count: 1 };
}

/** A Mark as read: the stated name of a Message of theirs still kept, and for a Blocked sender what was dropped. */
export type MarkRow = { readonly reference: string; readonly mark: string; readonly minute: number; readonly name: string | undefined; readonly dropped: number | null };

/** antiphon.senders' answer. */
export function sendersAnswer(marks: readonly MarkRow[], last: MarkPlace | undefined, someUnreadable: boolean): ToolOutcome {
  const senders = marks.map((m) => ({
    reference: m.reference,
    mark: m.mark,
    since: time(m.minute),
    ...(m.name === undefined ? {} : { stated: { name: m.name } }),
    ...(m.dropped === null ? {} : { dropped_in_30_days: m.dropped }),
  }));
  const next = last === undefined ? null : `${last.minute}.${last.row}`;
  return { ...okAnswer({ senders, next }), reason: someUnreadable ? "unreadable" : null, count: senders.length };
}
