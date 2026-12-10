// The capture Worker's email() handler (INFRA-0007, D-280; acceptance 2
// and 3, security 3 and 4). Cheap refusals first (recipient and size,
// before a byte is read), then the header checks, then the plain-text part
// is parsed and only staging's links are kept. A refusal is permanent
// (setReject) with a fixed word; an internal error throws, which Email
// Routing treats as temporary, and nothing is stored partially. It never
// forwards, replies or logs any part of a message.
import PostalMime from "postal-mime";
import { acceptEnvelope, acceptMail, headerFields, type Refusal } from "../domain/accept.ts";
import { captureConfig } from "../domain/config.ts";
import { linksIn } from "../domain/links.ts";
import { MAX_MAIL_BYTES } from "../domain/limits.ts";
import { type CaptureStoreNamespace, captureStore } from "./store.ts";

/** The part of Email Routing's message this handler uses. */
export interface IncomingMail {
  readonly to: string;
  readonly rawSize: number;
  readonly raw: ReadableStream<Uint8Array>;
  setReject(reason: string): void;
}

export interface MailEnv {
  readonly MAIL_CAPTURE_ADDRESS?: unknown;
  readonly CAPTURE_STORE: CaptureStoreNamespace;
}

const reject = (mail: IncomingMail, reason: Refusal): void => mail.setReject(`mail-capture: ${reason}`);

/** Reads at most `limit` bytes; null when the stream holds more. */
export async function readBounded(stream: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

export async function receiveMail(mail: IncomingMail, env: MailEnv, now: () => number = Date.now): Promise<void> {
  const cfg = captureConfig(env as unknown as Record<string, unknown>);
  if (!cfg.ok) throw new Error(`mail-capture is not configured: ${cfg.reason}`);
  const config = cfg.config;
  const envelope = acceptEnvelope(mail, config);
  if (!envelope.accept) return reject(mail, envelope.reason);
  const raw = await readBounded(mail.raw, MAX_MAIL_BYTES);
  if (raw === null) return reject(mail, "too_large");
  const headers = headerFields(new TextDecoder("utf-8").decode(raw));
  const verdict = acceptMail({ to: mail.to, rawSize: raw.byteLength, headers }, config);
  if (!verdict.accept) return reject(mail, verdict.reason);
  let text: string | undefined;
  try {
    text = (await PostalMime.parse(raw)).text;
  } catch {
    return reject(mail, "unreadable");
  }
  const links = linksIn(text ?? "", config.host);
  if (links.length === 0) return reject(mail, "no_link");
  if ((await captureStore(env.CAPTURE_STORE).put(links, now())) === "full") return reject(mail, "full");
}
