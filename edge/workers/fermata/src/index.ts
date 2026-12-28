// Fermata, the authorization server (FER-0001, FER-0004). It checks its
// configuration before answering anything (src/shell/startup.ts): a Fermata
// whose settings are missing or wrong answers every request 503. A
// configured Fermata serves the OAuth routes (src/shell/oauth/) with the
// email sign-in (FER-0003: the form behind Turnstile, the Sign-in mail and
// the link's consent screen), and exports two entrypoints only Cadence may
// bind: TokenAuthority for tokens, and OwnerPages for the Owner's browser
// session and Confirmations (FER-0013). On staging every request must also carry the assertion
// Access adds (FER-0014); the entrypoints and the cron are reached only from
// inside, and need none.
import { WorkerEntrypoint } from "cloudflare:workers";
import { fetchTeamCerts } from "@polyphony/access-gate";
import { type BackupEntrypoint, copyReader, describeCopies } from "@polyphony/backup";
import { backup } from "./shell/backup.ts";
import { fermataApp } from "./shell/oauth/app.ts";
import { emailSignIn } from "./shell/oauth/sign_in/email.ts";

export default fermataApp(emailSignIn(), fetchTeamCerts);
export { TokenAuthority } from "./shell/oauth/authority.ts";
export { OwnerPages } from "./shell/grants_view/owner_pages.ts";

/** Hands this Worker's sealed, signed copy of itself to the `backup` Worker, the only one that may bind it (OPS-0005). */
export class Backup extends WorkerEntrypoint<Readonly<Record<string, unknown>>> implements BackupEntrypoint {
  async describe() {
    return describeCopies(backup);
  }

  async copy(set: string) {
    return copyReader(backup, this.env, set);
  }
}
