// Reading staging's capture store from a live scenario (INFRA-0007, D-280;
// FU-463, FU-530): FER-0003 and FER-0007's sign-in replay asks Fermata to
// mail the capture address, then calls takeSignInLinks for the link. It
// posts through Access with CI's pair (the store admits CI's token only),
// polls until a message arrives or the deadline passes, and registers every
// link, in every form it could take, with the report's redactor before handing it back, so no output can
// print it. Failures are fixed words (LiveCheckError), never a body.
import { LiveCheckError } from "../lib/scenario.mjs";

export const TAKE_PATH = "/_mail-capture/take";
export const DEFAULT_DEADLINE_MS = 60_000;
export const DEFAULT_POLL_MS = 2_000;
/** A path segment or query value this long may be the token itself, so it is redacted on its own. */
export const LINK_PART_MIN_CHARS = 16;

/**
 * Every form of `link` that could reach an output: the link, its
 * percent-encoded forms, its path and query, and each path segment, query
 * value or fragment of LINK_PART_MIN_CHARS or more (raw, decoded and
 * encoded). A replay that opens the link handles these parts (a redirect's
 * Location, an error naming the path, a ?next= value), so each is a secret.
 */
export function linkSecrets(link) {
  const forms = new Set([link, encodeURIComponent(link), encodeURI(link)]);
  const part = (p) => {
    if (p.length < LINK_PART_MIN_CHARS) return;
    forms.add(p);
    forms.add(encodeURIComponent(p));
    try {
      forms.add(decodeURIComponent(p));
    } catch {
      // not valid percent-encoding: the raw form is already kept
    }
  };
  let url;
  try {
    url = new URL(link);
  } catch {
    return [...forms];
  }
  forms.add(url.pathname + url.search);
  for (const seg of url.pathname.split("/")) part(seg);
  for (const pair of url.search.slice(1).split("&")) part(pair.slice(pair.indexOf("=") + 1));
  for (const [, v] of url.searchParams) part(v);
  part(url.hash.slice(1));
  return [...forms].filter((f) => f.length >= LINK_PART_MIN_CHARS);
}

/** One take: the store's answer as { status, messages } (messages null when the body isn't the store's). */
export async function takeOnce(ctx, since) {
  const res = await ctx.http.request(ctx.url(TAKE_PATH), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ since }),
    withAccess: true,
  });
  let messages = null;
  try {
    const v = JSON.parse(res.body);
    const keys = v !== null && typeof v === "object" && !Array.isArray(v) ? Object.keys(v) : [];
    if (keys.length === 1 && Array.isArray(v.messages) && v.messages.every((m) => Array.isArray(m?.links) && m.links.every((l) => typeof l === "string"))) messages = v.messages;
  } catch {
    messages = null;
  }
  return { status: res.status, res, messages };
}

/**
 * The Sign-in links mailed since `since` (ms), each registered with
 * ctx.addSecret first. Polls every pollMs until at least one arrives;
 * throws a LiveCheckError at the deadline or on any answer but the store's 200.
 */
export async function takeSignInLinks(ctx, { since, deadlineMs = DEFAULT_DEADLINE_MS, pollMs = DEFAULT_POLL_MS, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const end = now() + deadlineMs;
  for (;;) {
    const { status, messages } = await takeOnce(ctx, since);
    if (status !== 200 || messages === null) throw new LiveCheckError(`the capture store answered ${status}`);
    const links = messages.flatMap((m) => m.links);
    for (const l of links) for (const f of linkSecrets(l)) ctx.addSecret(f);
    if (links.length > 0) return links;
    if (now() + pollMs > end) throw new LiveCheckError("no Sign-in mail arrived before the deadline");
    await sleep(pollMs);
  }
}
