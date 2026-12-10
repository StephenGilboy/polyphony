// A test sign-in for Fermata's sign-in seam (FER-0004): it signs in the
// synthetic `example.test` address it is given, starting nothing and sending
// nothing. Tests only: Fermata's production entry point uses the seam module
// that refuses every authorization until FER-0003 replaces it, and the
// bundle test finds TESTKIT_MARKER if this file is ever bundled.
import { TESTKIT_MARKER } from "../claims.ts";

/** What Fermata's sign-in seam answers (structurally the same as Fermata's). */
export type SignInResult = { readonly kind: "Signed"; readonly email: string } | { readonly kind: "Response"; readonly response: Response };

/** Fermata's sign-in seam (structurally the same as `src/shell/oauth/sign_in`). */
export type SignInSeam = { run(request: Request, authRequest: unknown, clientLabel: string): Promise<SignInResult> };

export const TEST_SIGN_IN_MARKER = `${TESTKIT_MARKER}:fermata-sign-in`;

/**
 * A seam that signs in `email` (an `example.test` address; anything else is
 * refused, so a test can't sign in a real address by mistake). Every call
 * is recorded with the Client label it was given.
 */
export function testSignIn(email: string): SignInSeam & { readonly calls: { readonly label: string }[] } {
  if (!/^[^@\s]+@example\.test$/i.test(email.trim())) throw new Error(`${TEST_SIGN_IN_MARKER}: only example.test addresses sign in`);
  const calls: { label: string }[] = [];
  return {
    calls,
    async run(_request: Request, _authRequest: unknown, clientLabel: string): Promise<SignInResult> {
      calls.push({ label: clientLabel });
      return { kind: "Signed", email };
    },
  };
}
