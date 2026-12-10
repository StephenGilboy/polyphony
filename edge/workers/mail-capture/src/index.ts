// Staging's mail capture store (D-280, INFRA-0007). The email() handler
// keeps only staging's Sign-in links from authenticated mail sent by
// staging itself (src/shell/email.ts) in one Durable Object
// (src/shell/store.ts); CI's own service token reads them once through
// Access (src/shell/reader.ts). Tests build the Worker with createCapture
// and synthetic certs; the deployed Worker fetches the team's.
import { fetchTeamCerts, type FetchCerts } from "./shell/access_gate.ts";
import { type IncomingMail, type MailEnv, receiveMail } from "./shell/email.ts";
import { type ReaderEnv, reader } from "./shell/reader.ts";

export { CaptureStore } from "./shell/store.ts";

export type CaptureEnv = MailEnv & ReaderEnv;

export function createCapture(deps: { readonly fetchCerts: FetchCerts; readonly now?: () => number }) {
  const now = deps.now ?? Date.now;
  const read = reader(deps.fetchCerts, now);
  return {
    fetch: (request: Request, env: CaptureEnv): Promise<Response> => read(request, env),
    email: (message: IncomingMail, env: CaptureEnv): Promise<void> => receiveMail(message, env, now),
  };
}

export default createCapture({ fetchCerts: fetchTeamCerts });
