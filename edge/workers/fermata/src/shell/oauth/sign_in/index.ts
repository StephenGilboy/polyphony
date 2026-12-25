// The sign-in seam (FER-0004, widened by FER-0003, D-265). /oauth/authorize
// hands it the validated request, the Client label and `preview`: what
// signing in an address would grant, decided by Counterpoint, with nothing
// written. The seam answers Signed (the person approved), Denied (they
// refused: the client is told access_denied) or a response to send as it is.
//
// Production's seam is the email sign-in (./email.ts, FER-0003 PR 4), which
// src/index.ts passes to the app. Tests bring their own sign-in through the
// test entry (test/oauth/harness.ts), never through config.
import type { AgentsOffer } from "../../../domain/oauth/agents_offer.ts";
import type { Choice } from "../../../domain/oauth/index.ts";
import type { OwnerTotp } from "../../owner_grant/totp.ts";
import type { Fermata } from "../../startup.ts";
import type { D1Database } from "../../storage/index.ts";

/**
 * What signing in an address would grant, decided before anything is
 * written. `offer` is there when the Owner could give the app the agents'
 * Scopes instead (FER-0017), once an authenticator is known to be set up.
 */
export type Preview =
  | { readonly kind: "Granted"; readonly scopes: readonly string[]; readonly offer?: AgentsOffer }
  | { readonly kind: "Held"; readonly scopes: readonly string[]; readonly offer?: AgentsOffer }
  | { readonly kind: "Refused"; readonly error: "invalid_scope" | "address_refused" };

/**
 * What the seam answers: a signed-in address, a refusal by the person, or a
 * response to send as it is. A seam that had to know whether the Owner's
 * authenticator is set up before it signed anyone in passes its answer on
 * as `totp`, so it is read once (FER-0017). `choice` is the Owner's answer
 * about agents, "asked" where the page didn't ask; a seam has to say which.
 */
export type SignInResult =
  | { readonly kind: "Signed"; readonly email: string; readonly totp?: OwnerTotp; readonly choice: Choice }
  | { readonly kind: "Denied" }
  | { readonly kind: "Response"; readonly response: Response };

/** What the seam may use besides the request: the Worker's bindings, its D1, the started Fermata (FER-0003 PR 3) and waitUntil (PR 4). */
export type SignInContext = { readonly env: Readonly<Record<string, unknown>>; readonly db: D1Database; readonly fermata: Fermata; readonly waitUntil: WaitUntil };

/** Keeps work running after the answer is sent (the request's ExecutionContext; FER-0003 PR 4 sends the Sign-in mail this way). */
export type WaitUntil = (work: Promise<unknown>) => void;

/** The seam `/oauth/authorize` calls once the client and its request are validated and its Client label is checked. */
export type SignIn = {
  run(request: Request, authRequest: unknown, clientLabel: string, preview: (email: string) => Promise<Preview>, context: SignInContext): Promise<SignInResult>;
};
