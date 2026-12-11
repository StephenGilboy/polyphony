// Staging's mail capture store (D-280, INFRA-0007). The email() handler
// keeps only staging's Sign-in links from authenticated mail sent by
// staging itself (src/shell/email.ts) in one Durable Object
// (src/shell/store.ts); CI's own service token reads them once through
// Access (src/shell/reader.ts). Tests build the Worker with createCapture
// and synthetic certs; the deployed Worker fetches the team's. Both entry
// points catch everything and log through the shared logger (OPS-0004):
// never an address, a link or an exception's message.
import { logger } from "@polyphony/logging";
import { fetchTeamCerts, type FetchCerts } from "./shell/access_gate.ts";
import { type IncomingMail, type MailEnv, receiveMail } from "./shell/email.ts";
import { type ReaderEnv, reader } from "./shell/reader.ts";

export { CaptureStore } from "./shell/store.ts";

export type CaptureEnv = MailEnv & ReaderEnv & { readonly POLYPHONY_ENVIRONMENT?: unknown };

const OUTCOMES = ["stored", "refused", "answered"] as const;
const logFor = (env: CaptureEnv) => logger({ worker: "mail-capture", environment: env.POLYPHONY_ENVIRONMENT, outcomes: OUTCOMES });

export function createCapture(deps: { readonly fetchCerts: FetchCerts; readonly now?: () => number }) {
  const now = deps.now ?? Date.now;
  const read = reader(deps.fetchCerts, now);
  return {
    async fetch(request: Request, env: CaptureEnv): Promise<Response> {
      const log = logFor(env);
      try {
        const started = now();
        const response = await read(request, env);
        log.event("answered", { request_id: crypto.randomUUID(), status: response.status, duration_ms: Math.max(0, now() - started) });
        return response;
      } catch (e) {
        log.error(e, { request_id: crypto.randomUUID() });
        return new Response(null, { status: 500 });
      }
    },
    async email(message: IncomingMail, env: CaptureEnv): Promise<void> {
      const log = logFor(env);
      let refused: Awaited<ReturnType<typeof receiveMail>>;
      try {
        refused = await receiveMail(message, env, now);
      } catch (e) {
        log.error(e, { request_id: crypto.randomUUID() });
        // A temporary refusal, so the sender tries again; its message is fixed.
        throw new Error("mail-capture: temporary refusal");
      }
      log.event(refused === null ? "stored" : "refused", { request_id: crypto.randomUUID(), reason: refused });
    },
  };
}

export default createCapture({ fetchCerts: fetchTeamCerts });
