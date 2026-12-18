// Shared set-up for the Workers-pool boundary tests (ANT-0002 PR 4): inputs
// taken from antiphon-wasm's shared parity fixture by case name, so these
// tests and Rust's agree on what a good input is, and the small readers.
import type { Result } from "@polyphony/antiphon";
import { expect } from "vitest";
import fixture from "../../../../crates/antiphon-wasm/tests/fixtures/antiphon_parity.json";

type Case = { name: string; entry: string; args: unknown[]; envelope: string };
const cases = fixture.cases as Case[];

/** Argument `i` of the fixture case `name`, as the fixture holds it. */
export function arg(name: string, i: number): unknown {
  const c = cases.find((x) => x.name === name);
  if (c === undefined) throw new Error(`no fixture case ${name}`);
  return c.args[i];
}

/** The fixture case's text argument `i`. */
export const text = (name: string, i: number): string => arg(name, i) as string;
/** The fixture case's wire argument `i`, as the package takes it. */
export const wire = <T>(name: string, i: number): T => JSON.parse(text(name, i)) as T;

/** The value or error the fixture case `name` answers. */
export function envelope(name: string): unknown {
  const c = cases.find((x) => x.name === name);
  if (c === undefined) throw new Error(`no fixture case ${name}`);
  return JSON.parse(c.envelope) as unknown;
}

export function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
}

export function errorOf<T>(r: Result<T>): { type: string; detail?: unknown } {
  if (r.ok) throw new Error(`expected an error, got ${JSON.stringify(r.value)}`);
  expect("value" in r).toBe(false);
  return r.error as { type: string; detail?: unknown };
}

/** The fixture's sample Vocabulary, policy and notification configs, and a sent Message. */
export const VOCABULARY = text("check_vocabulary sample", 0);
export const MESSAGE = text("accept_message verified", 1);
export const POLICY = text("check_policy_config", 0);
export const NOTIFY = text("check_notify_config", 0);
export const STORED = text("owner_email", 1);
export const STORED_TRIAGE = text("owner_email", 2);
export const REFERENCE = text("owner_email", 3);
export const VERIFIED = { verified: `${"a".repeat(42)}w` } as const;
export const NOW = 29_000_000;
export const TODAY = 20_138;
