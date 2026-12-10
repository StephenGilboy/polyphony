// INFRA-0007 acceptance 2 and 3, security 3 and 4: the email() handler, in
// the Workers runtime with the real local Durable Object. Accepted mail
// leaves only its staging links in the store; anything else is refused
// with a fixed word and leaves nothing.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../../src/index.ts";
import { MAX_MAIL_BYTES, MAX_STORED } from "../../src/domain/limits.ts";
import { type CaptureStoreNamespace, captureStore } from "../../src/shell/store.ts";
import type { MailEnv } from "../../src/shell/email.ts";
import { CAPTURE_ADDRESS, HOST, SIGN_IN, incoming, rawMail } from "../fixtures/mail.ts";

const mailEnv = env as unknown as MailEnv;
const store = () => captureStore(env["CAPTURE_STORE"] as CaptureStoreNamespace);
const everything = async () => (await store().take(0, Date.now())).flatMap((c) => c.links);

async function deliver(raw: string, opts: Parameters<typeof incoming>[1] = {}) {
  const { message, state } = incoming(raw, opts);
  await worker.email(message, mailEnv);
  return state;
}

beforeEach(async () => {
  await everything();
});

describe("given a Sign-in email from staging, authenticated by Cloudflare", () => {
  it("when it reaches the capture address, then only its staging links are kept", async () => {
    const state = await deliver(rawMail({ text: `Sign in: ${SIGN_IN}\r\nOr visit https://example.test/elsewhere\r\n` }));
    expect(state.rejected).toBeUndefined();
    expect(await everything()).toEqual([SIGN_IN]);
  });
  it("when it is multipart with a text part, then the text part's link is kept", async () => {
    const state = await deliver(rawMail({ text: `Sign in: ${SIGN_IN}\r\n`, html: `<a href="https://${HOST}/from-html">x</a>` }));
    expect(state.rejected).toBeUndefined();
    expect(await everything()).toEqual([SIGN_IN]);
  });
});

describe("security: given mail the store must not keep", () => {
  it.each([
    ["to another address", rawMail(), { to: `other@${HOST}` }, "unknown_recipient", false],
    ["over the size bound", rawMail(), { rawSize: MAX_MAIL_BYTES + 1 }, "too_large", false],
    ["with a body larger than its stated size allows", rawMail({ text: `${SIGN_IN}\r\n${"x".repeat(MAX_MAIL_BYTES)}` }), { rawSize: 100 }, "too_large", true],
    ["without Cloudflare's DMARC pass on top", rawMail({ authResults: ["mx.cloudflare.net; dmarc=fail", "mx.cloudflare.net; dmarc=pass"] }), {}, "not_authenticated", true],
    ["from another domain", rawMail({ from: ["Polyphony <sign-in@example.test>"] }), {}, "wrong_sender", true],
    ["with two From fields", rawMail({ from: [`a@${HOST}`, `b@${HOST}`] }), {}, "wrong_sender", true],
    ["with no staging link", rawMail({ text: "Sign in: https://example.test/sign-in\r\n" }), {}, "no_link", true],
    ["with links only in HTML", rawMail({ html: `<a href="${SIGN_IN}">Sign in</a>` }), {}, "no_link", true],
    ["with a broken header block", `Authentication-Results: mx.cloudflare.net; dmarc=pass\r\nnot a header\r\n\r\n${SIGN_IN}`, {}, "unreadable", true],
  ])("when it arrives %s, then it is refused and nothing is stored", async (_, raw, opts, reason, read) => {
    const state = await deliver(raw, opts);
    expect(state.rejected).toBe(`mail-capture: ${reason}`);
    expect(state.read).toBe(read);
    expect(await everything()).toEqual([]);
  });

  it("when the store is full, then the next message is refused and nothing is added", async () => {
    for (let i = 0; i < MAX_STORED; i++) expect((await deliver(rawMail({ text: `https://${HOST}/l/${i}\r\n` }))).rejected).toBeUndefined();
    expect((await deliver(rawMail())).rejected).toBe("mail-capture: full");
    expect(await everything()).not.toContain(SIGN_IN);
  });
});

describe("security: given the capture address isn't configured", () => {
  it("when mail arrives, then the handler fails (a temporary refusal), reads nothing and stores nothing", async () => {
    const { message, state } = incoming(rawMail());
    const errors: string[] = [];
    const original = console.error;
    console.error = (...a: unknown[]) => void errors.push(a.map(String).join(" "));
    try {
      await expect(worker.email(message, { ...mailEnv, MAIL_CAPTURE_ADDRESS: undefined })).rejects.toThrow(/^mail-capture: temporary refusal$/);
    } finally {
      console.error = original;
    }
    expect(errors.map((l) => JSON.parse(l) as Record<string, unknown>)).toMatchObject([{ worker: "mail-capture", outcome: "error", error: "Error" }]);
    expect(state.read).toBe(false);
    expect(state.rejected).toBeUndefined();
    expect(await everything()).toEqual([]);
  });
});

describe("given the capture address the tests use", () => {
  it("is the synthetic one", () => expect(env["MAIL_CAPTURE_ADDRESS"]).toBe(CAPTURE_ADDRESS));
});
