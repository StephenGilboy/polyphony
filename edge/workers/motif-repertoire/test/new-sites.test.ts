// REP-0021 PR 2a: the sites Evidence links go to follow published Lessons
// (D-451). A new one is marked when the Owner reads the Proposal, with the
// close known ones. On real D1, through the Tools. Until PR 3 only a site
// the config has dropped can be new, so the Proposals and Lessons here are
// put in the store as from when the config named their sites.
import { framedProposal } from "@polyphony/repertoire";
import { beforeEach, describe, expect, it } from "vitest";
import { TOOL_APPROVE, TOOL_PROPOSAL, TOOL_PROPOSALS } from "../src/domain/manifest.ts";
import { type D1Database, RepertoireStore, USED_SITES_CAP } from "../src/shell/storage.ts";
import { TEST_CONFIG } from "./fixtures/config.ts";
import { DB, ENVIRONMENT, FORM_META, body, curate, curateWith, lesson, openWithLinks, proposalRows, reset, store, textOf, withdrawn } from "./fixtures/world.ts";

beforeEach(reset);

/** What the Owner's client is given to read for one open Proposal. */
const framed = async (reference: string) => body<{ text: string }>(await curate(TOOL_PROPOSAL, { reference })).text;

const REEF = "https://reef.harborlog.net/log";

describe("reading a Proposal with a link to a new site", () => {
  it("security: given two new sites, then each is marked under its own link with the known sites close to it, and a known one isn't", async () => {
    const [a = ""] = await openWithLinks(["https://github.com/a/b", "https://githib.com/a/b", "https://www.reef.harborlog.net/log?x=1#y"]);
    expect(await framed(a)).toContain(
      "\nEvidence (https link):\n  github.com/a/b" +
        "\nEvidence (https link):\n  githib.com/a/b\nNew site: githib.com (close to: github.com)" +
        "\nEvidence (https link):\n  reef.harborlog.net/log?x=1#y\nNew site: reef.harborlog.net (none found spelled alike)",
    );
  });

  it("security: given a look-alike of a site that only a published Lesson links to, then that site is named", async () => {
    await lesson({ n: 1, audience: "owner", links: ["https://docs.harbormap.net/a"] });
    const [a = ""] = await openWithLinks(["https://harbormap-login.com/a"]);
    expect(await framed(a)).toContain("\nNew site: harbormap-login.com (close to: docs.harbormap.net)");
  });

  it("given a Lesson that links to the site is published, then it isn't new, with www. or without", async () => {
    const [a = "", b = ""] = await openWithLinks([REEF], ["https://www.reef.harborlog.net/other"]);
    for (const r of [a, b]) expect(await framed(r)).toContain("New site: reef.harborlog.net (");
    await lesson({ n: 1, audience: "owner", links: ["https://www.reef.harborlog.net/first"] });
    for (const r of [a, b]) expect(await framed(r)).not.toContain("New site");
  });

  it("given that Lesson is approved through the form, then the next Proposal's link to the site isn't marked", async () => {
    const [a = "", b = ""] = await openWithLinks([REEF], [REEF]);
    const asked = await curateWith(TOOL_APPROVE, { references: [a] }, { meta: FORM_META });
    if (asked.kind !== "input_required") throw new Error(`not a form: ${JSON.stringify(asked)}`);
    const answer = JSON.stringify({ approve: { action: "accept", content: { publish_1: true, audience_1: "public" } } });
    const done = await curateWith(TOOL_APPROVE, { references: [a] }, { meta: FORM_META, requestState: asked.request_state, inputResponses: answer });
    expect(body<{ published: unknown[] }>(done).published).toHaveLength(1);
    expect(await framed(b)).not.toContain("New site");
  });

  it("given the Lesson is superseded, then the site stays known; once the only one is withdrawn, it is new again", async () => {
    const [a = ""] = await openWithLinks([REEF]);
    const l = await lesson({ n: 1, audience: "public", links: [REEF] });
    await lesson({ n: 2, audience: "public", supersedes: [l] });
    expect(await framed(a)).not.toContain("New site");
    await withdrawn(l);
    expect(await framed(a)).toContain("\nNew site: reef.harborlog.net (");
  });

  it("security: given a new site, then repertoire.proposals never gives its name", async () => {
    await openWithLinks([REEF]);
    expect(textOf(await curate(TOOL_PROPOSALS))).not.toContain("reef");
  });
});

describe("the sites in use, as read from the store", () => {
  it("gives them most used first, by Lesson and not by link, then by name; a superseded Lesson's included and a withdrawn one's not", async () => {
    const l = await lesson({ n: 1, audience: "public", links: ["https://one.example.net", "https://one.example.net/a", "https://one.example.net/b"] });
    await lesson({ n: 2, audience: "owner", links: ["https://two.example.net/a"], supersedes: [l] });
    await lesson({ n: 3, audience: "owner", links: ["https://two.example.net/b", "https://github.com/a"] });
    await withdrawn(await lesson({ n: 4, audience: "public", links: [REEF] }));
    expect(await store.usedSites("all")).toEqual(["two.example.net", "github.com", "one.example.net"]);
    expect(await store.usedSites(["public"])).toEqual(["one.example.net"]);
    expect(await store.usedSites([])).toEqual([]);
  });

  it("security: given a Lesson whose state alone says withdrawn, then its links count for nothing", async () => {
    const l = await lesson({ n: 1, audience: "public", links: [REEF] });
    await DB.prepare("UPDATE lessons SET state = 'withdrawn' WHERE id = ?1").bind(l.id).run();
    expect(await store.usedSites("all")).toEqual([]);
    expect(await store.usedSites(["public"])).toEqual([]);
  });

  it("given Lessons with no links, or described Evidence, then none", async () => {
    const l = await lesson({ n: 1, audience: "public" });
    await DB.prepare("UPDATE lessons SET record = json_set(record, '$.text.evidence', json('[{\"described\":\"https://reef.harborlog.net\"}]')) WHERE id = ?1").bind(l.id).run();
    expect(await store.usedSites("all")).toEqual([]);
  });

  it("gives at most as many as the core takes", async () => {
    const l = await lesson({ n: 1, audience: "public", links: [REEF] });
    await DB.prepare(
      "WITH RECURSIVE k(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM k WHERE n < ?2) INSERT INTO lessons (id, record, audience, state) SELECT printf('L-1%09d', n), json_set(record, '$.text.evidence[0].link', printf('https://site%04d.example.net/a', n)), audience, state FROM k, lessons WHERE id = ?1",
    )
      .bind(l.id, USED_SITES_CAP)
      .run();
    expect(await store.usedSites("all")).toHaveLength(USED_SITES_CAP);
    const [a = ""] = await openWithLinks([REEF]);
    expect((await curate(TOOL_PROPOSAL, { reference: a })).kind).toBe("ok");
  });

  it("security: given links on hidden Lessons, when read for the public, then D1 reads no more rows than without them", async () => {
    let read = -1;
    const counting = {
      prepare: (sql: string) => ({
        bind: (...values: unknown[]) => ({
          all: async () => {
            const result = (await DB.prepare(sql).bind(...values).all()) as { results: unknown[]; meta: { rows_read: number } };
            read = result.meta.rows_read;
            return result;
          },
        }),
      }),
    } as unknown as D1Database;
    const rowsRead = async () => {
      expect(await new RepertoireStore(counting).usedSites(["public"])).toEqual(["github.com"]);
      return read;
    };
    await lesson({ n: 100, audience: "public", links: ["https://github.com/a"] });
    const before = await rowsRead();
    expect(before).toBeGreaterThan(0);
    for (const [i, audience] of ["owner", "group:G-0000000007", "person:G-0000000008"].entries()) await lesson({ n: i + 1, audience, links: [REEF] });
    expect(await rowsRead()).toBe(before);
  });

  it("security: given a tampered link the core would never write, then unavailable, never its text", async () => {
    const l = await lesson({ n: 1, audience: "public", links: [REEF] });
    const [a = ""] = await openWithLinks(["https://github.com/a"]);
    for (const link of ["https://zq mark.org/a", "javascript:zqmark()", "https://", ""]) {
      await DB.prepare("UPDATE lessons SET record = json_set(record, '$.text.evidence[0].link', ?2) WHERE id = ?1").bind(l.id, link).run();
      expect(await curate(TOOL_PROPOSAL, { reference: a }), link).toEqual({ kind: "err", code: "unavailable", message: "unavailable" });
    }
  });

  it("cuts the host out of a link exactly as the core does", async () => {
    const hosts = ["a.b", "github.com", "www.example.org", "www.www.example.org", "xn--bcher-kva.example.org", "1.2.3.4.example.org", `${"a".repeat(63)}.example.org`];
    const rests = ["", "/", "?", "#", "/a?b#c", "?a/b#c", "#a?b/c", "?u=https://other.example.net/a", "#https://other.example.net", "/@other:443", "//other.example.net", "/%2F%3F%23"];
    const links = hosts.flatMap((h) => rests.map((r) => `https://${h}${r}`));
    for (const [i, link] of links.entries()) {
      await lesson({ n: i + 1, audience: "public", links: [link] });
      const [cut = "", ...more] = await store.usedSites("all");
      expect(more, link).toEqual([]);
      // With SQL's cut in use, the core finds nothing new in the same link; without it, it does.
      const [a = ""] = await openWithLinks([link]);
      const stored = (await proposalRows()).find((p) => p.reference === a)?.stored ?? "";
      const text = (sites: string[]) => {
        const r = framedProposal(JSON.stringify({ ...(JSON.parse(TEST_CONFIG) as object), evidence_hosts: [] }), stored, [], { themes: [], labels: [], sites }, ENVIRONMENT);
        if (!r.ok) throw new Error(`refused: ${JSON.stringify(r.error)}`);
        return r.value.text;
      };
      expect(text([]), link).toContain("\nNew site: ");
      expect(text([cut]), link).not.toContain("New site");
      await reset();
    }
  });
});
