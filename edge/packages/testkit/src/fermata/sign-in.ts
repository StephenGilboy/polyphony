// A test sign-in for Fermata's sign-in seam (FER-0004): it signs in the
// synthetic `example.test` address it is given, starting nothing and sending
// nothing. Tests only: Fermata's production entry point uses the seam module
// that refuses every authorization until FER-0003 replaces it, and the
// bundle test finds TESTKIT_MARKER if this file is ever bundled.
import { TESTKIT_MARKER } from "../claims.ts";

/** What signing in an address would grant (structurally the same as Fermata's, FER-0003). */
export type Preview =
  | { readonly kind: "Granted"; readonly scopes: readonly string[] }
  | { readonly kind: "Held" }
  | { readonly kind: "Refused"; readonly error: "invalid_scope" | "address_refused" };

/** What Fermata's sign-in seam answers (structurally the same as Fermata's). */
export type SignInResult = { readonly kind: "Signed"; readonly email: string } | { readonly kind: "Denied" } | { readonly kind: "Response"; readonly response: Response };

/** Fermata's sign-in seam (structurally the same as `src/shell/oauth/sign_in`). */
export type SignInSeam = { run(request: Request, authRequest: unknown, clientLabel: string, preview: (email: string) => Promise<Preview>): Promise<SignInResult> };

export const TEST_SIGN_IN_MARKER = `${TESTKIT_MARKER}:fermata-sign-in`;

/**
 * A seam that previews and then signs in `email` (an `example.test`
 * address; anything else is refused, so a test can't sign in a real address
 * by mistake), or denies when `decision` is "deny". Every call is recorded
 * with the Client label it was given and what the preview answered, so a
 * test can compare the consent screen's Scopes with the Grant's.
 */
export function testSignIn(email: string, decision: "approve" | "deny" = "approve"): SignInSeam & { readonly calls: { readonly label: string; readonly preview: Preview }[] } {
  if (!/^[^@\s]+@example\.test$/i.test(email.trim())) throw new Error(`${TEST_SIGN_IN_MARKER}: only example.test addresses sign in`);
  const calls: { label: string; preview: Preview }[] = [];
  return {
    calls,
    async run(_request: Request, _authRequest: unknown, clientLabel: string, preview: (email: string) => Promise<Preview>): Promise<SignInResult> {
      calls.push({ label: clientLabel, preview: await preview(email) });
      return decision === "deny" ? { kind: "Denied" } : { kind: "Signed", email };
    },
  };
}
