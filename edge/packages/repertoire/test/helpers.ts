// Shared set-up for the Workers-pool boundary tests (REP-0002 PR 5): inputs
// taken from repertoire-wasm's shared parity fixture by case name, so these
// tests and Rust's agree on what a good input is, and the small readers.
import type { Result } from "@polyphony/repertoire";
import { expect } from "vitest";
import fixture from "../../../../crates/repertoire-wasm/tests/fixtures/repertoire_parity.json";

type Case = { name: string; entry: string; args: unknown[]; envelope: string };
const cases = fixture.cases as Case[];

function find(name: string): Case {
  const c = cases.find((x) => x.name === name);
  if (c === undefined) throw new Error(`no fixture case ${name}`);
  return c;
}

/** The fixture case's text argument `i`. */
export const text = (name: string, i: number): string => find(name).args[i] as string;
/** The fixture case's wire argument `i`, as the package takes it. */
export const wire = <T>(name: string, i: number): T => JSON.parse(text(name, i)) as T;

/** The value or error the fixture case `name` answers. */
export const envelope = (name: string): unknown => JSON.parse(find(name).envelope) as unknown;

export function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
}

export function errorOf<T>(r: Result<T>): { type: string; detail?: unknown } {
  if (r.ok) throw new Error(`expected an error, got ${JSON.stringify(r.value)}`);
  expect("value" in r).toBe(false);
  return r.error as { type: string; detail?: unknown };
}

/** The fixture's synthetic config, a Proposal as an agent sends it, and what an earlier call stored. */
export const CONFIG = text("a proposal", 0);
export const PROPOSAL = text("a proposal", 1);
export const DRAFT = text("a sketch added locally", 1);
export const STORED_PROPOSAL = text("a publish with the hash the owner saw", 1);
export const HASH = wire<import("@polyphony/repertoire").ConfirmedWire>("a publish with the hash the owner saw", 3).hash;
export const STORED_RECORD = text("a withdrawal for privacy", 0);
export const RECORDS = wire<string[]>("lessons for the chat", 2);
export const IDS = wire<string[]>("lessons for the chat", 1);
export const SKETCHES = wire<string[]>("two sketches", 0);
export const CONTEXT = wire<import("@polyphony/repertoire").ContextWire>("a proposal", 4);
export const CHAT = { chat: {} } as const;
export const CALLER = wire<import("@polyphony/repertoire").CallerWire>("framed lessons for the chat", 1);
/** No published Lesson: nothing in use. */
export const IN_USE = { themes: [], labels: [], sites: [] };
export const LABELS = { used: [], public: [], used_sites: [], public_sites: [] };
export const TODAY = "2026-12-21";
export const LOCAL = "local" as const;
