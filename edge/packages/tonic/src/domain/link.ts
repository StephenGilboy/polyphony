// HttpsLink (TON-0001, D-49, D-121): a safe https URL with a label that says
// where it goes.
import { fold } from "./fold.ts";
import { containsContactDetailInAnyForm } from "./net.ts";
import { CONTROL, FORMAT } from "./text.ts";

/** The longest URL, in code points. A shape rule, like Counterpoint's manifest cap. */
export const MAX_URL = 500;

/**
 * Link texts that say nothing about where a link goes, after the fold. The
 * same list as fugue-core's `content.rs` (D-121); a Node test reads that file
 * and asserts they are equal.
 */
export const VAGUE_LINK_TEXTS: readonly string[] = [
  "here",
  "click here",
  "click",
  "go here",
  "link",
  "this link",
  "this",
  "this page",
  "page",
  "more",
  "read more",
  "learn more",
  "more info",
  "website",
];

const NON_ALPHANUMERIC_ENDS = /^[^\p{Alphabetic}\p{N}]+|[^\p{Alphabetic}\p{N}]+$/gu;

/**
 * D-121's link-text rule, ported whole from fugue-core's `is_vague`: after
 * the fold, a label that (trimmed of non-alphanumerics) is a vague text,
 * starts with `http://`, `https://` or `www.`, or is the start of the link's
 * own address written without its scheme (`example.com/robin` for
 * `https://example.com/robin`; a name that is also the domain counts).
 */
export function isVagueLinkText(label: string, url: string): boolean {
  const folded = fold(label);
  const words = folded.replace(NON_ALPHANUMERIC_ENDS, "");
  if (VAGUE_LINK_TEXTS.includes(words)) return true;
  if (folded.startsWith("http://") || folded.startsWith("https://") || folded.startsWith("www.")) return true;
  const bare = folded.replace(/[/.]+$/, "");
  const address = fold(url.startsWith("https://") ? url.slice("https://".length) : url);
  return bare !== "" && !bare.includes(" ") && bare.includes(".") && address.startsWith(bare);
}

/** How many times a URL may be percent-encoded over itself before it is refused. */
export const MAX_DECODES = 3;

/**
 * `raw` percent-decoded until it stops changing, so `%2540` is read as `@`;
 * null when a round fails or it still changes after MAX_DECODES rounds.
 */
function fullyDecoded(raw: string): string | null {
  let decoded = raw;
  for (let round = 0; ; round++) {
    let next: string;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      return null;
    }
    if (next === decoded) return decoded;
    if (round === MAX_DECODES) return null;
    decoded = next;
  }
}

const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const IPV4 = /^[0-9]+(\.[0-9]+){3}$/;

/** The authority of a raw `https://` URL as written: up to the first `/`, `?` or `#`. */
function rawAuthority(raw: string): string {
  const rest = raw.slice("https://".length);
  const end = rest.search(/[/?#]/);
  return end === -1 ? rest : rest.slice(0, end);
}

/**
 * Why `raw` is not a safe https URL, as a rule word, or null when it is.
 * One canonical spelling (the URL parser's own `href`), so backslashes,
 * tabs, case, dot segments and default ports can't make two spellings of one
 * address; https only; no username, password or port; a dotted ASCII host
 * that is not an IP address and has no punycode label; and no email address
 * or phone number in it, raw or percent-decoded until stable, in any
 * compatibility form (D-51); and no control or format character once decoded.
 */
export function urlRule(raw: string): string | null {
  if (!raw.isWellFormed()) return "lone_surrogate";
  if ([...raw].length > MAX_URL) return "too_long";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "malformed_url";
  }
  if (url.protocol !== "https:") return "not_https";
  if (!raw.startsWith("https://")) return "not_canonical";
  if (url.username !== "" || url.password !== "" || rawAuthority(raw).includes("@")) return "credentials";
  if (url.hostname.startsWith("[") || IPV4.test(url.hostname)) return "ip_host";
  if (url.port !== "" || rawAuthority(raw).includes(":")) return "port";
  if (/[^\x21-\x7e]/.test(rawAuthority(raw))) return "non_ascii_host";
  if (url.hostname.split(".").some((label) => label.startsWith("xn--"))) return "punycode_host";
  if (!HOST.test(url.hostname)) return "bad_host";
  if (url.href !== raw) return "not_canonical";
  const decoded = fullyDecoded(raw);
  if (decoded === null) return "malformed_url";
  if (CONTROL.test(decoded)) return "control_character";
  if (FORMAT.test(decoded)) return "format_character";
  // A `+` in a query is a space to a form reader, so it also counts as one.
  if ([raw, decoded, decoded.replaceAll("+", " ")].some(containsContactDetailInAnyForm)) return "contact_detail";
  return null;
}
