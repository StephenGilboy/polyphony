// Synthetic mail for the capture store's tests (INFRA-0007). example.test
// names only; no real address, host or link.
export const HOST = "staging.example.test";
export const CAPTURE_ADDRESS = `capture@${HOST}`;
export const CONFIG = { local: "capture", host: HOST } as const;
export const SIGN_IN = `https://${HOST}/sign-in/complete?code=fixture-code-0001`;
export const CF_PASS = "mx.cloudflare.net; dkim=pass header.d=staging.example.test header.s=s1; spf=pass smtp.mailfrom=staging.example.test; dmarc=pass header.from=staging.example.test";

export interface MailParts {
  readonly authResults?: readonly string[];
  readonly from?: readonly string[];
  readonly text?: string;
  readonly html?: string;
  readonly extraHeaders?: readonly string[];
}

/** An RFC 5322 message: Authentication-Results first (as Cloudflare prepends it), then the rest. */
export function rawMail(parts: MailParts = {}): string {
  const lines = [
    ...(parts.authResults ?? [CF_PASS]).map((v) => `Authentication-Results: ${v}`),
    ...(parts.from ?? [`Polyphony <sign-in@${HOST}>`]).map((v) => `From: ${v}`),
    `To: ${CAPTURE_ADDRESS}`,
    "Subject: Your sign-in link",
    "Message-ID: <fixture-1@staging.example.test>",
    "MIME-Version: 1.0",
    ...(parts.extraHeaders ?? []),
  ];
  const text = parts.text ?? `Sign in: ${SIGN_IN}\r\n`;
  if (parts.html === undefined) return [...lines, "Content-Type: text/plain; charset=utf-8", "", text].join("\r\n");
  const boundary = "fixture-boundary";
  const body = [`--${boundary}`, "Content-Type: text/html; charset=utf-8", "", parts.html];
  if (parts.text !== undefined) body.unshift(`--${boundary}`, "Content-Type: text/plain; charset=utf-8", "", parts.text);
  return [...lines, `Content-Type: multipart/alternative; boundary="${boundary}"`, "", ...body, `--${boundary}--`, ""].join("\r\n");
}

/** Email Routing's message, as far as the handler uses it, recording what it was told. */
export function incoming(raw: string, opts: { to?: string; rawSize?: number } = {}) {
  const bytes = new TextEncoder().encode(raw);
  const state = { rejected: undefined as string | undefined, read: false };
  const message = {
    to: opts.to ?? CAPTURE_ADDRESS,
    rawSize: opts.rawSize ?? bytes.byteLength,
    get raw(): ReadableStream<Uint8Array> {
      state.read = true;
      return new Response(bytes).body as ReadableStream<Uint8Array>;
    },
    setReject(reason: string) {
      state.rejected = reason;
    },
  };
  return { message, state };
}
