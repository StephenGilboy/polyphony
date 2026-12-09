// The sign-in seam's production module (FER-0004, security line 8): every
// authorization that reaches it is refused with a fixed answer, starting
// nothing and redirecting nowhere. TODO(FER-0003): replace this module only
// with the email sign-in. Tests use the testkit's sign-in through the test
// entry (test/oauth/harness.ts), never through config.

/** What the seam answers: a signed-in address, or a response to send as it is. */
export type SignInResult = { readonly kind: "Signed"; readonly email: string } | { readonly kind: "Response"; readonly response: Response };

/** The seam `/oauth/authorize` calls once the client and its request are validated and its Client label is checked. */
export type SignIn = { run(request: Request, authRequest: unknown, clientLabel: string): Promise<SignInResult> };

const UNAVAILABLE = "Signing in isn't available yet.\n";

export const signIn: SignIn = Object.freeze({
  async run(): Promise<SignInResult> {
    return { kind: "Response" as const, response: new Response(UNAVAILABLE, { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } }) };
  },
});
