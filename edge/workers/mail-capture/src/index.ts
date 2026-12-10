// Staging's mail capture store (D-280, INFRA-0007). The email() handler
// keeps only staging's Sign-in links from authenticated mail sent by
// staging itself (src/shell/email.ts) in one Durable Object
// (src/shell/store.ts). Until the Access-checked reader arrives (the next
// slice), every HTTP request gets the same fixed 404 and nothing is read.
import { type IncomingMail, type MailEnv, receiveMail } from "./shell/email.ts";

export { CaptureStore } from "./shell/store.ts";

const HEADERS = { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" };

export default {
  async fetch(): Promise<Response> {
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: HEADERS });
  },
  async email(message: IncomingMail, env: MailEnv): Promise<void> {
    await receiveMail(message, env);
  },
};
