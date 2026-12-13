// Synthetic Tonic configuration for the Worker's tests (TON-0002): the
// publish verifying key set (the testkit's other RFC 8032 key, never a real
// one), its private half as Tonic's signing key (TON-0007), and a frame for
// an invented Owner. Read by vitest.config.ts (Node)
// and by the Workers-pool tests; never by src/. FRAME_MARKER sits in the
// frame's about text, so the bundle test can look for it.
import { OTHER_TEST_KEY } from "@polyphony/testkit/claims";

export const FRAME_MARKER = "tonic-worker-synthetic-test-fixture-TON-0002";

/** The publish signing key in these tests. */
export const PUBLISH_KEY = OTHER_TEST_KEY;

export const FRAME = {
  owner: "Robin Example",
  about: `Tonic answers questions about Robin Example's published work (${FRAME_MARKER}).`,
  source: "https://forge.example.org/robin/polyphony",
};
export const FRAME_TEXT = JSON.stringify(FRAME);

/** A JWK Set of Ed25519 public keys. */
export function jwks(...keys: { kid: string; x: string }[]): string {
  return JSON.stringify({ keys: keys.map((k) => ({ kty: "OKP", crv: "Ed25519", kid: k.kid, x: k.x })) });
}

/** Tonic's own configuration bindings, as test config binds them. */
export function tonicBindings(): Record<string, string> {
  return {
    PUBLISH_VERIFYING_KEYS: jwks({ kid: PUBLISH_KEY.kid, x: PUBLISH_KEY.jwk.x }),
    // Tonic's own signing key (TON-0007): the publish key's private half, under its kid.
    TONIC_SIGNING_KEY: JSON.stringify({ ...PUBLISH_KEY.jwk, kid: PUBLISH_KEY.kid }),
    TONIC_FRAME: FRAME_TEXT,
  };
}
