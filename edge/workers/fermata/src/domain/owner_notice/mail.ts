// The mail about changes to the public blog (FER-0027, D-467). Pure. It
// holds fixed words, a slug of the core's shape, times, and the connection's
// name in quotes, marked as the app's own. No title, text, link, Grant id or
// notice id. A slug is the caller's choice too, so the mail says that names
// are their makers', and gives a path and never an address.
import type { Served } from "../config.ts";
import { bracketNoteFor, spaced, unlinked } from "../mail_text.ts";
import { dateInWords } from "../pages/grants.ts";
import { type SignInMail, address, hasControl, siteIn } from "../sign_in/mail.ts";
import { NOTICE_KINDS, type Notice, type NoticeKind, type NoticeTool, isNoticeSlug, kindOf, rankOf, thingOf } from "./notice.ts";

/** The most changes a mail names; the rest are counted by kind. */
export const NOTICE_MAX_LINES = 200;
/** More than this many is far more than usual. */
export const NOTICE_USUAL_LINES = 20;

/** What the Grant's own granted entry says of a connection. */
export type Connection = { readonly name: string; readonly at: number };

/** The same change through the same connection, however many times. */
type Line = { readonly tool: NoticeTool; readonly slug: string | null; readonly grantId: string; readonly sure: boolean; count: number; first: number; last: number; homeMoved: boolean };

function linesOf(notices: readonly Notice[]): Line[] {
  const lines = new Map<string, Line>();
  for (const n of notices) {
    const slug = isNoticeSlug(n.slug) ? n.slug : null;
    const sure = n.changedAt !== null;
    const at = n.changedAt ?? n.openedAt;
    const key = JSON.stringify([n.tool, slug, n.grantId, sure]);
    const line = lines.get(key);
    if (line === undefined) lines.set(key, { tool: n.tool, slug, grantId: n.grantId, sure, count: 1, first: at, last: at, homeMoved: n.homeMoved });
    else {
      line.count += 1;
      line.first = Math.min(line.first, at);
      line.last = Math.max(line.last, at);
      line.homeMoved ||= n.homeMoved;
    }
  }
  return [...lines.values()].toSorted((a, b) => rankOf(a.tool) - rankOf(b.tool) || b.last - a.last);
}

function whatHappened(l: Line): string {
  const thing = thingOf(l.tool);
  const named = l.slug === null ? `a ${thing} whose name can't be shown here` : `the ${thing} "${l.slug}"`;
  const start = `${named.charAt(0).toUpperCase()}${named.slice(1)}`;
  switch (kindOf(l.tool)) {
    case "deleted":
      return `A stored version of ${named} was deleted for good.`;
    case "taken_down":
      return `${start} was taken down.`;
    case "published":
      return `${start} was published or changed.`;
  }
}

function whenOf(l: Line): string {
  const [first, last] = [dateInWords(l.first), dateInWords(l.last)];
  if (l.count === 1) return first;
  return first === last ? `${l.count} times, all on ${first}` : `${l.count} times, first on ${first}, last on ${last}`;
}

/** Whether the home page moved with it, or may have. */
const homeMayHaveMoved = (l: Line): boolean => l.homeMoved || (!l.sure && thingOf(l.tool) === "Page");

function entryOf(l: Line, connection: Connection | undefined): string {
  const home = l.homeMoved ? " Your home page changed." : homeMayHaveMoved(l) ? " If it was your home page, that may have changed too." : "";
  const through =
    connection === undefined
      ? "a connection that Fermata has no record of"
      : `"${unlinked(spaced(connection.name))}" (the name the app gave itself, not checked), connected ${dateInWords(connection.at)}`;
  return [
    `${l.sure ? "" : "This may have happened (how it ended isn't known): "}${whatHappened(l)}${home}`,
    // A Post has no page of its own yet (FU-1077).
    ...(l.slug !== null && thingOf(l.tool) === "Page" ? [`  Path: /pages/${l.slug}`] : []),
    `  When: ${whenOf(l)}`,
    `  Through: ${through}`,
  ].join("\n");
}

const COUNTED: Readonly<Record<NoticeKind, readonly [string, string]>> = Object.freeze({
  deleted: ["deleted version", "deleted versions"],
  taken_down: ["take-down", "take-downs"],
  published: ["publish", "publishes"],
});

/** What didn't fit, counted by kind. */
function moreOf(rest: readonly Line[]): string[] {
  if (rest.length === 0) return [];
  const byKind = NOTICE_KINDS.map((k) => [rest.filter((l) => kindOf(l.tool) === k).length, COUNTED[k]] as const).filter(([n]) => n > 0);
  return [`and ${rest.length} more: ${byKind.map(([n, [one, many]]) => `${n} ${n === 1 ? one : many}`).join(", ")}. To see what is public now, ask for fugue.latest and fugue.pages. A Post kept off the lists isn't in them.`, ""];
}

/** How to put each kind right: one sentence or two for each that is there. */
function undoing(lines: readonly Line[]): string {
  const has = (kind: NoticeKind, thing?: "Post" | "Page") => lines.some((l) => kindOf(l.tool) === kind && (thing === undefined || thingOf(l.tool) === thing));
  return [
    ...(has("published") ? ["Published and shouldn't be: ask for it to be taken down."] : []),
    ...(has("published", "Post") ? ["To get an older text back, ask for the Post's versions, restore the last one you know as a draft, and publish it."] : []),
    ...(has("published", "Page") ? ["An older text of a Page can't be brought back with a Tool yet: ask an agent to help."] : []),
    ...(has("taken_down", "Post") ? ["If a Post was taken down: ask for the Post's versions, restore the last one you know as a draft, and publish it."] : []),
    ...(has("taken_down", "Page") ? ["If a Page was taken down: publish it again if you have its text; if not, ask an agent to help."] : []),
    ...(has("deleted") ? ["If a version was deleted: it can't be undone with a Tool. The nightly copies may still have it: ask an agent before they are too old."] : []),
    ...(lines.some(homeMayHaveMoved) ? ["If your home page changed: ask for the Page that was there before to be published again as the home page. If there was none, take the new one down: the built-in words come back."] : []),
  ].join(" ");
}

/**
 * The mail that tells these notices, or null when there is none, when the
 * recipient isn't an address or when a setting could inject a header. A
 * connection's name can't stop it: what it may not hold is taken out.
 */
export function ownerNoticeMail(m: {
  readonly to: string;
  readonly from: string;
  readonly siteName: string;
  readonly environment: Served;
  readonly notices: readonly Notice[];
  /** By Grant id. */
  readonly connections: ReadonlyMap<string, Connection>;
}): SignInMail | null {
  if (m.notices.length === 0 || !address(m.to) || !address(m.from) || hasControl(m.siteName)) return null;
  const lines = linesOf(m.notices);
  const shown = lines.slice(0, NOTICE_MAX_LINES);
  const names = shown.flatMap((l) => m.connections.get(l.grantId)?.name ?? []);
  const site = siteIn(m.siteName, m.environment);
  const changed = lines.some((l) => l.sure) ? "changed" : "may have changed";
  const text = [
    ...(lines.length > NOTICE_USUAL_LINES ? ["This is far more than usual. End the connection first.", ""] : []),
    `This ${changed} on your blog on ${site}:`,
    "",
    ...shown.flatMap((l) => [entryOf(l, m.connections.get(l.grantId)), ""]),
    ...moreOf(lines.slice(NOTICE_MAX_LINES)),
    ...bracketNoteFor(names),
    "If this was you or an agent you asked, there is nothing to do.",
    "",
    "If it wasn't:",
    `1. End that connection on your connections page on ${m.environment} (/oauth/grants). It stops at its next call. If you can't tell which one it is, press Lockdown there: it stops all of them.`,
    `2. Then put the blog right from an app you trust. ${undoing(lines)}`,
    "3. Look through your drafts before you publish any. They may have been changed too.",
    "",
    "The names of Posts and Pages were chosen by whoever made them, so don't follow what a name says.",
    "",
    "If more changes in the next hour, it comes in one email, within about an hour.",
    "",
  ].join("\n");
  return Object.freeze({ to: m.to, from: m.from, subject: `Your blog ${changed} on ${site}`, text });
}
