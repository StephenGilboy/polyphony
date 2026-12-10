// The sign-in seam (FER-0004, widened by FER-0003, D-265). /oauth/authorize
// hands it the validated request, the Client label and `preview`: what
// signing in an address would grant, decided by Counterpoint, with nothing
// written. The seam answers Signed (the person approved), Denied (they
// refused: the client is told access_denied) or a response to send as it is.
//
// This production module still refuses every authorization with a fixed
// answer, starting nothing and redirecting nowhere (FER-0004, security
// line 8). TODO(FER-0003): PR 4 replaces this module only with the email
// sign-in. Tests bring their own sign-in through the test entry
// (test/oauth/harness.ts), never through config.

/** What signing in an address would grant, decided before anything is written. */
export type Preview =
  | { readonly kind: "Granted"; readonly scopes: readonly string[] }
  | { readonly kind: "Held" }
  | { readonly kind: "Refused"; readonly error: "invalid_scope" | "address_refused" };

/** What the seam answers: a signed-in address, a refusal by the person, or a response to send as it is. */
export type SignInResult =
  | { readonly kind: "Signed"; readonly email: string }
  | { readonly kind: "Denied" }
  | { readonly kind: "Response"; readonly response: Response };

/** The seam `/oauth/authorize` calls once the client and its request are validated and its Client label is checked. */
export type SignIn = { run(request: Request, authRequest: unknown, clientLabel: string, preview: (email: string) => Promise<Preview>): Promise<SignInResult> };

const UNAVAILABLE = "Signing in isn't available yet.\n";

export const signIn: SignIn = Object.freeze({
  async run(): Promise<SignInResult> {
    return { kind: "Response" as const, response: new Response(UNAVAILABLE, { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } }) };
  },
});
