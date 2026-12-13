// TON-0003: the diff shown before any write (src/domain/diff.ts), and the
// secret-pattern net run after the parse (src/domain/secrets.ts). Every
// token-shaped value here is assembled at run time from parts, so no
// committed file holds one (the gate's secret scan reads this file too).
import { describe, expect, it } from "vitest";
import { diffDocuments, formatDiff } from "../src/domain/diff.ts";
import { parseProfileDocument } from "../src/domain/parse.ts";
import type { ProfileDocument } from "../src/domain/profile.ts";
import { secretFinding } from "../src/domain/secrets.ts";
import fixture from "./fixtures/synthetic-profile.json" with { type: "json" };

type Mutable = Record<string, unknown>;

/** TON-0001's invented person, not marked synthetic, after `edit`. */
function document(edit: (d: Mutable) => void = () => {}): Mutable {
  const d = structuredClone(fixture) as Mutable;
  d.synthetic = false;
  edit(d);
  return d;
}

/** A second document: the first with one highlight changed and one project removed. */
function secondDocument(): Mutable {
  return document((d) => {
    const roles = d.roles as Mutable[];
    const role = roles[0] as Mutable;
    (role.highlights as Mutable[])[0] = { text: "Moved the nightly batch job to an event queue and retired the cron host", sources: [{ kind: "owner" }] };
    d.projects = (d.projects as unknown[]).slice(1);
  });
}

function parsed(d: unknown): ProfileDocument {
  const r = parseProfileDocument(JSON.stringify(d));
  if (!r.ok) throw new Error(`${r.error.path}:${r.error.rule}`);
  return r.document;
}

describe("diff", () => {
  it("given nothing published, then every section's items are added, with their sources", () => {
    const lines = diffDocuments(null, parsed(document()));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.change === "added")).toBe(true);
    expect(new Set(lines.map((l) => l.section))).toEqual(new Set(["person", "roles", "skills", "projects", "review_findings", "contact"]));
  });

  it("given a new document, then it names which sections and items were added, changed or removed, and which sources they cite", () => {
    const before = parsed(document());
    const after = parsed(secondDocument());
    const lines = diffDocuments(before, after);
    const text = formatDiff(lines).join("\n");
    expect(lines.find((l) => l.section === "roles" && l.change === "changed")?.item).toContain("Sample Widgets Co");
    expect(lines.some((l) => l.section === "projects" && l.change === "removed")).toBe(true);
    expect(lines.some((l) => l.section === "person")).toBe(false);
    expect(text).toMatch(/^roles: changed: .*Sample Widgets Co/m);
    expect(text).toMatch(/cites: .*the Owner's statement/);
    expect(text).toMatch(/cites: .*public link/);
  });

  it("given the same document, then there is no difference", () => {
    expect(diffDocuments(parsed(document()), parsed(document()))).toEqual([]);
    expect(formatDiff([])).toEqual(["diff: no changes to the document"]);
  });
});

describe("security: the secret-pattern net", () => {
  const p = (...parts: string[]) => parts.join("");
  const alnum = (n: number) => Array.from({ length: n }, (_, i) => "aB3dE6gH9k"[i % 10]).join("");
  const cases: [string, string, string][] = [
    ["a GitHub token", p("gh", "p_", alnum(36)), "github-token"],
    ["a fine-grained GitHub token", p("github", "_pat_", alnum(30)), "github-token"],
    ["a PEM private key block", p("-----BEGIN ", "PRIVATE KEY-----"), "private-key-block"],
    ["a JWK private member", p('{"kty":"OKP","', 'd":"', alnum(20), '"}'), "jwk-private-member"],
    ["an AWS-style access key id", p("AK", "IA", "ABCDEFGHIJ234567"), "aws-access-key"],
    ["a long opaque run, as a Cloudflare token is", p("x ", alnum(40), " y"), "long-opaque-run"],
  ];
  for (const [what, value, rule] of cases) {
    it(`given a document whose text includes ${what}, then it is refused, naming the rule and the path, never the value`, () => {
      const doc = parsed(document((d) => ((d.person as Record<string, unknown>).region = value.slice(0, 120))));
      const f = secretFinding(doc, []);
      expect(f).toEqual({ rule, path: "person.region" });
    });
  }

  it("given a long opaque run inside a link URL, then the net lets it through (links are the parser's job)", () => {
    const doc = parsed(document((d) => (((d.person as Record<string, unknown>).links as Record<string, unknown>[])[0] = { label: "Robin's code", url: `https://forge.example.org/robin/${alnum(40)}` })));
    expect(secretFinding(doc, [])).toBeNull();
  });

  it("given a document containing the run's own key or token anywhere, links included, then it is refused as run-credential", () => {
    const seed = alnum(43);
    const inUrl = parsed(document((d) => (((d.person as Record<string, unknown>).links as Record<string, unknown>[])[0] = { label: "Robin's code", url: `https://forge.example.org/${seed}` })));
    expect(secretFinding(inUrl, [seed])).toEqual({ rule: "run-credential", path: "person.links[0].url" });
  });

  it("given the invented person's document, then the net finds nothing", () => {
    expect(secretFinding(parsed(document()), [alnum(43)])).toBeNull();
  });
});
