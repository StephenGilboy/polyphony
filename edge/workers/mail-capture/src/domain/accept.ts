// Which mail the capture store accepts (INFRA-0007, D-280; security 3).
// Pure. The shell calls acceptEnvelope before reading the message (cheap
// refusals first), then acceptMail with the header fields in the order they
// arrived. Every refusal is a fixed word; nothing here echoes a value.
//
// Mail is accepted only when all hold:
// - the envelope recipient is the capture address exactly (local part as
//   is, so `capture+x@` and `Capture@` are refused; domain lower-cased);
// - the message is within MAX_MAIL_BYTES;
// - the TOPMOST Authentication-Results field is Cloudflare's receiving
//   server's (authserv-id exactly mx.cloudflare.net) and its one dmarc
//   result is exactly `pass`. A sender can add fields below it, so only the
//   first counts; comments are dropped before reading, so `(dmarc=pass)`
//   says nothing. There is no DKIM-only branch: a DKIM pass for some d=
//   doesn't bind the visible From, DMARC does;
// - there is exactly one From field, holding exactly one address, whose
//   domain is staging's host exactly (case aside; a subdomain is refused).
import type { CaptureConfig } from "./config.ts";
import { MAX_HEADER_FIELDS, MAX_MAIL_BYTES } from "./limits.ts";

export const CLOUDFLARE_AUTHSERV_ID = "mx.cloudflare.net";

export type Refusal = "unknown_recipient" | "too_large" | "unreadable" | "not_authenticated" | "wrong_sender" | "no_link" | "full";
export type Verdict = { readonly accept: true } | { readonly accept: false; readonly reason: Refusal };

export interface HeaderField {
  /** Lower case. */
  readonly name: string;
  /** Unfolded, as received. */
  readonly value: string;
}

const ACCEPT: Verdict = { accept: true };
const refuse = (reason: Refusal): Verdict => ({ accept: false, reason });

/** The checks that need no part of the message body. */
export function acceptEnvelope(envelope: { readonly to: string; readonly rawSize: number }, config: CaptureConfig): Verdict {
  const at = envelope.to.lastIndexOf("@");
  if (at < 1) return refuse("unknown_recipient");
  if (envelope.to.slice(0, at) !== config.local || envelope.to.slice(at + 1).toLowerCase() !== config.host) return refuse("unknown_recipient");
  if (!Number.isSafeInteger(envelope.rawSize) || envelope.rawSize < 0 || envelope.rawSize > MAX_MAIL_BYTES) return refuse("too_large");
  return ACCEPT;
}

/** The whole decision; `headers` is null when the header block couldn't be read. */
export function acceptMail(
  mail: { readonly to: string; readonly rawSize: number; readonly headers: readonly HeaderField[] | null },
  config: CaptureConfig,
): Verdict {
  const envelope = acceptEnvelope(mail, config);
  if (!envelope.accept) return envelope;
  if (mail.headers === null) return refuse("unreadable");
  const auth = mail.headers.find((h) => h.name === "authentication-results");
  if (auth === undefined || !cloudflareSaysDmarcPass(auth.value)) return refuse("not_authenticated");
  const froms = mail.headers.filter((h) => h.name === "from");
  if (froms.length !== 1 || froms[0] === undefined) return refuse("wrong_sender");
  if (fromDomain(froms[0].value) !== config.host) return refuse("wrong_sender");
  return ACCEPT;
}

/**
 * The header block's fields in order, unfolded; null when it isn't a
 * plain RFC 5322 header block (a line that is neither a field nor a
 * continuation, a continuation first, or too many fields).
 */
export function headerFields(raw: string): HeaderField[] | null {
  const end = raw.search(/\r?\n\r?\n/);
  const block = end < 0 ? raw : raw.slice(0, end);
  const fields: { name: string; value: string }[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line === "") continue;
    if (line.startsWith(" ") || line.startsWith("\t")) {
      const last = fields.at(-1);
      if (last === undefined) return null;
      last.value += ` ${line.trim()}`;
      continue;
    }
    const colon = line.indexOf(":");
    if (colon < 1 || !/^[\x21-\x39\x3b-\x7e]+$/.test(line.slice(0, colon))) return null;
    fields.push({ name: line.slice(0, colon).toLowerCase(), value: line.slice(colon + 1).trim() });
    if (fields.length > MAX_HEADER_FIELDS) return null;
  }
  return fields;
}

/** RFC 8601 comments dropped (nested ones too); null when unbalanced. */
function withoutComments(value: string): string | null {
  let depth = 0;
  let out = "";
  for (const c of value) {
    if (c === "(") depth += 1;
    else if (c === ")") {
      if (depth === 0) return null;
      depth -= 1;
    } else if (depth === 0) out += c;
  }
  return depth === 0 ? out : null;
}

const RESULT_RE = /^([A-Za-z0-9_.-]+)(?:\/[0-9]+)?\s*=\s*([A-Za-z0-9_-]+)(?=\s|$)/;

/** True only for Cloudflare's own field with exactly one dmarc result, `pass`. */
export function cloudflareSaysDmarcPass(value: string): boolean {
  if (value.includes('"') || value.includes("\\")) return false;
  const text = withoutComments(value);
  if (text === null) return false;
  const [head, ...rest] = text.split(";").map((p) => p.trim());
  const id = /^(\S+)(?:\s+[0-9]+)?$/.exec(head ?? "");
  if (id?.[1]?.toLowerCase() !== CLOUDFLARE_AUTHSERV_ID) return false;
  const dmarc: string[] = [];
  for (const part of rest) {
    if (part === "" || part.toLowerCase() === "none") continue;
    const m = RESULT_RE.exec(part);
    if (m === null || m[1] === undefined || m[2] === undefined) return false;
    if (m[1].toLowerCase() === "dmarc") dmarc.push(m[2].toLowerCase());
  }
  return dmarc.length === 1 && dmarc[0] === "pass";
}

const ATOM = String.raw`[^\s<>()",;:@\\\[\]]+`;
const BARE_RE = new RegExp(`^${ATOM}@(${ATOM})$`);
const NAMED_RE = new RegExp(String.raw`^(?:"[^"\\]*"|[^<>()",;:@\\\[\]]*?)\s*<${ATOM}@(${ATOM})>$`);
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** The domain of a From value holding exactly one plain address, lower case; null otherwise. */
export function fromDomain(value: string): string | null {
  const v = value.trim();
  const m = BARE_RE.exec(v) ?? NAMED_RE.exec(v);
  const domain = m?.[1]?.toLowerCase();
  return domain !== undefined && HOST_RE.test(domain) ? domain : null;
}
