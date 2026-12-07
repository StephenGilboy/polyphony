// Shared set-up for the Workers-pool tests: the testkit's keys as a
// verifying key set and signers, and a Motif manifest.
import {
  CONTRACT_VERSION,
  type Result,
  type Signer,
  type VerifyingKeys,
  createVerifyingKeys,
  importSigningKey,
} from "@polyphony/counterpoint";
import { OTHER_TEST_KEY, TEST_ISSUER, TEST_KEY, type TestKey, bytesOfHex } from "@polyphony/testkit/claims";

export function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
}

export function errorOf<T>(r: Result<T>): { type: string; detail?: unknown } {
  if (r.ok) throw new Error(`expected an error, got ${JSON.stringify(r.value)}`);
  return r.error as { type: string; detail?: unknown };
}

export function keyEntry(key: TestKey) {
  return { kid: key.kid, publicKey: bytesOfHex(key.publicKeyHex) };
}

export async function testKeys(): Promise<VerifyingKeys> {
  return value(await createVerifyingKeys(TEST_ISSUER, [keyEntry(TEST_KEY), keyEntry(OTHER_TEST_KEY)]));
}

export async function signer(key: TestKey, keys: VerifyingKeys): Promise<Signer> {
  return value(await importSigningKey(key.jwk, key.kid, keys));
}

export function manifestJson(motif: string, tools: [name: string, scope: string][], contract = CONTRACT_VERSION): string {
  return JSON.stringify({
    motif,
    contract,
    tools: tools.map(([name, scope]) => ({
      name,
      description: "A tool.",
      input_schema: { type: "object" },
      required_scope: scope,
    })),
  });
}

export const ECHO = manifestJson("echo", [
  ["echo.say", "echo:read"],
  ["echo.write", "echo:write"],
]);
