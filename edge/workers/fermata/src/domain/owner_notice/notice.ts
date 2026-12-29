// Owner notices (FER-0027, D-467). Pure: the closed list of Tools that can
// change the public blog, what a notice may hold, how a call can end, and
// when a notice is due and a mail may go.

/** What a Tool does to the public blog, in the order a mail lists it: what can't be undone, or hides something, comes before what adds. */
export const NOTICE_KINDS = Object.freeze(["deleted", "taken_down", "published"] as const);
export type NoticeKind = (typeof NOTICE_KINDS)[number];

const TOOLS = Object.freeze({
  "fugue.withdraw_version": { kind: "deleted", thing: "Post" },
  "fugue.unpublish_post": { kind: "taken_down", thing: "Post" },
  "fugue.unpublish_page": { kind: "taken_down", thing: "Page" },
  "fugue.publish_post": { kind: "published", thing: "Post" },
  "fugue.publish_page": { kind: "published", thing: "Page" },
} as const satisfies Readonly<Record<string, { readonly kind: NoticeKind; readonly thing: "Post" | "Page" }>>);

export type NoticeTool = keyof typeof TOOLS;

/** Every Tool Fermata has words for, in a mail's order. */
export const NOTICE_TOOLS: readonly NoticeTool[] = Object.freeze((Object.keys(TOOLS) as NoticeTool[]).toSorted((a, b) => rankOf(a) - rankOf(b)));

export const isNoticeTool = (t: unknown): t is NoticeTool => typeof t === "string" && Object.hasOwn(TOOLS, t);
export const kindOf = (t: NoticeTool): NoticeKind => TOOLS[t].kind;
export const thingOf = (t: NoticeTool): "Post" | "Page" => TOOLS[t].thing;
export function rankOf(t: NoticeTool): number {
  return NOTICE_KINDS.indexOf(TOOLS[t].kind);
}

/** 128 random bits from Cadence, as lower-case hex. */
export const isNoticeId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{32}$/.test(id);

/** The core's shape for a Post's or a Page's slug: nothing a mail app makes a link of. */
export const isNoticeSlug = (s: unknown): s is string => typeof s === "string" && s.length <= 64 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s);

/** How a noticed call ended: it changed nothing, it changed something, or it also moved the home page. */
export type NoticeEnd = "nothing" | "changed" | "home_changed";
export const isNoticeEnd = (e: unknown): e is NoticeEnd => e === "nothing" || e === "changed" || e === "home_changed";

const MINUTE = 60;
/** A notice still open after this long is told as "may have": the call's claims ended long before. */
export const OPEN_NOTICE_DUE_SECS = 5 * MINUTE;
/** A mail goes at once only when none went for this long; the hourly run sends the rest. */
export const NOTICE_MAIL_EVERY_SECS = 60 * MINUTE;
/** How long one sender has before another may try: far shorter than the time between hourly runs. */
export const NOTICE_CLAIM_SECS = 2 * MINUTE;

/** One notice as a mail needs it. */
export type Notice = {
  readonly grantId: string;
  readonly tool: NoticeTool;
  readonly slug: string | null;
  readonly openedAt: number;
  /** When Cadence said that something changed, or null when it never said. */
  readonly changedAt: number | null;
  readonly homeMoved: boolean;
};
