// Owner notices, Cadence's half (FER-0027, D-467). Pure: which Tools can
// change the public blog, so that Fermata is told before each call of one,
// the slug a call names, and what Fugue's answer says of how it ended.

/** Every Tool that asks the Owner first in Fugue's manifest, and has words in Fermata; a test holds the three lists together. */
export const NOTICED_TOOLS: readonly string[] = Object.freeze(["fugue.publish_page", "fugue.publish_post", "fugue.unpublish_page", "fugue.unpublish_post", "fugue.withdraw_version"]);

export const isNoticed = (tool: string): boolean => NOTICED_TOOLS.includes(tool);

/** How a noticed call ended, as Fermata's settleNotice takes it. */
export type NoticeEnd = "nothing" | "changed" | "home_changed";

const isObject = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The slug the arguments name, if it has the core's shape; null for anything else, which Fermata's mail then says. */
export function slugOf(args: unknown): string | null {
  const slug = isObject(args) && Object.hasOwn(args, "slug") ? args["slug"] : undefined;
  return typeof slug === "string" && slug.length <= 64 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) ? slug : null;
}

function parsed(text: unknown): unknown {
  try {
    return typeof text === "string" ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

/** The one JSON object an ok answer carries as its text, or undefined. */
function bodyOf(answer: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> | undefined {
  const content = answer["content"];
  const first: unknown = Array.isArray(content) && content.length === 1 ? content[0] : undefined;
  const body = isObject(first) ? parsed(first["text"]) : undefined;
  return isObject(body) ? body : undefined;
}

/**
 * What Fugue's answer says of the public blog, or null when it doesn't say.
 * `unavailable` never says: a storage fault after the index was swapped
 * gives it too. An unchanged publish says `done` as well, so `unchanged` is
 * read first.
 */
export function endOf(text: string): NoticeEnd | null {
  const answer = parsed(text);
  if (!isObject(answer)) return null;
  if (answer["kind"] === "input_required") return "nothing";
  if (answer["kind"] === "err") return answer["code"] === "invalid_arguments" || answer["code"] === "not_found" ? "nothing" : null;
  if (answer["kind"] !== "ok") return null;
  const body = bodyOf(answer);
  if (body === undefined) return null;
  if (body["unchanged"] === true || body["done"] === false) return "nothing";
  if (body["done"] !== true) return null;
  const slots = body["slots"];
  return Array.isArray(slots) && slots.some((s) => isObject(s) && s["slot"] === "home") ? "home_changed" : "changed";
}
