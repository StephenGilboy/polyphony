// Shared test helpers for TON-0001: the synthetic fixture (an invented
// person), edits of it, and parse shortcuts.
import fixture from "./fixtures/synthetic-profile.json" with { type: "json" };
import type { TonicFrame } from "../src/domain/frame.ts";
import { parseFrame } from "../src/domain/frame.ts";
import { type ParseError, parseProfileDocument } from "../src/domain/parse.ts";
import type { ProfileDocument, ProfileVersion } from "../src/domain/profile.ts";

type Mutable = Record<string, unknown>;

/** A fresh, editable copy of the fixture. */
export function sample(): Mutable {
  return structuredClone(fixture) as Mutable;
}

export const SAMPLE_JSON: string = JSON.stringify(fixture, null, 2);

/** The value at `path` in `doc`, e.g. ["roles", 0, "title"]. */
export function at(doc: unknown, path: readonly (string | number)[]): unknown {
  return path.reduce<unknown>((v, k) => (v as Record<string | number, unknown>)[k], doc);
}

/** `doc` with `path` set to `value`. */
export function withValue(path: readonly (string | number)[], value: unknown, doc: Mutable = sample()): Mutable {
  const parent = at(doc, path.slice(0, -1)) as Record<string | number, unknown>;
  parent[path[path.length - 1] as string | number] = value;
  return doc;
}

/** `doc` without the field at `path`. */
export function without(path: readonly (string | number)[], doc: Mutable = sample()): Mutable {
  const parent = at(doc, path.slice(0, -1)) as Record<string | number, unknown>;
  delete parent[path[path.length - 1] as string | number];
  return doc;
}

/** The parsed fixture-derived document, failing the test when it is rejected. */
export function parsed(doc: unknown = sample()): { document: ProfileDocument; canonical: Uint8Array<ArrayBuffer> } {
  const r = parseProfileDocument(typeof doc === "string" ? doc : JSON.stringify(doc));
  if (!r.ok) throw new Error(`rejected: ${JSON.stringify(r.error)}`);
  return r;
}

/** The error a document is rejected with, failing the test when it is accepted. */
export function rejection(doc: unknown): ParseError {
  const r = parseProfileDocument(typeof doc === "string" ? doc : JSON.stringify(doc));
  if (r.ok) throw new Error("accepted");
  return r.error;
}

/** An invented Owner display name, about sentence and source URL. */
export const FRAME: TonicFrame = (() => {
  const r = parseFrame("Robin Example", "Tonic answers questions about Robin Example's published work.", "https://forge.example.org/robin/polyphony");
  if (!r.ok) throw new Error("test frame refused");
  return r.frame;
})();

export const VERSION = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" as ProfileVersion;

/** A Public Source with an invented link. */
export const PUBLIC_SOURCE = { kind: "public", link: { label: "Robin's professional profile", url: "https://profiles.example.com/robin-example" } };
