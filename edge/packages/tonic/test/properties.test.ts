// TON-0001 properties, seeded and hand-rolled (no new dependency): key order
// and white space never change the canonical bytes, the canonical bytes are a
// fixed point, and an item that needs a public Source can't lose its only one.
import { describe, expect, it } from "vitest";
import { parseProfileDocument } from "../src/domain/parse.ts";
import { PUBLIC_SOURCE, at, parsed, rejection, sample } from "./helpers.ts";

/** A small seeded generator (mulberry32), so a failure is reproducible. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `v` as JSON text with object keys shuffled and random white space between tokens. */
function scramble(v: unknown, next: () => number): string {
  const ws = (): string => [" ", "\n", "\t", "\r", ""][Math.floor(next() * 5)] ?? "";
  if (Array.isArray(v)) return `[${ws()}${v.map((x) => scramble(x, next)).join(`${ws()},${ws()}`)}${ws()}]`;
  if (typeof v === "object" && v !== null) {
    const entries = Object.entries(v);
    for (let i = entries.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [entries[i], entries[j]] = [entries[j] as [string, unknown], entries[i] as [string, unknown]];
    }
    return `{${ws()}${entries.map(([k, x]) => `${JSON.stringify(k)}${ws()}:${ws()}${scramble(x, next)}`).join(`${ws()},${ws()}`)}${ws()}}`;
  }
  return JSON.stringify(v);
}

describe("properties of the canonical bytes", () => {
  const reference = parsed().canonical;

  it.each(Array.from({ length: 40 }, (_, i) => [i + 1]))("seed %i: any key order and white space give the same canonical bytes", (seed) => {
    const text = scramble(sample(), random(seed));
    expect(parsed(text).canonical).toEqual(reference);
  });

  it.each(Array.from({ length: 10 }, (_, i) => [i + 100]))("seed %i: parse(canonical) is a fixed point", (seed) => {
    const once = parsed(scramble(sample(), random(seed))).canonical;
    const twice = parsed(new TextDecoder().decode(once)).canonical;
    expect(twice).toEqual(once);
    const outsideStrings = new TextDecoder().decode(once).replace(/"(?:[^"\\]|\\.)*"/g, "");
    expect(outsideStrings).not.toMatch(/\s/);
  });
});

describe("property: an item that needs a public Source", () => {
  const items = [["roles", 0], ["roles", 2], ["projects", 0], ["skills", 1]] as const;
  it.each(items.map((p) => [p.join(".") as string, p]))("%s with its only public Source dropped is rejected", (_, path) => {
    const doc = sample();
    const sources = at(doc, [...path, "sources"]) as { kind: string }[];
    expect(sources.filter((s) => s.kind === "public")).toHaveLength(1);
    const kept = sources.filter((s) => s.kind !== "public");
    (at(doc, path) as Record<string, unknown>)["sources"] = kept.length > 0 ? kept : [{ kind: "owner" }];
    expect(rejection(doc).rule).toBe("needs_public_source");
    (at(doc, path) as Record<string, unknown>)["sources"] = [...kept, PUBLIC_SOURCE];
    expect(parseProfileDocument(JSON.stringify(doc)).ok).toBe(true);
  });
});
