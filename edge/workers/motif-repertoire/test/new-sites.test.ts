// REP-0021: the sites Evidence links go to follow published Lessons (D-451).
// A new one is marked when the Owner reads the Proposal, with the close known
// ones, and has its own box in the Approval form (PR 2b). On real D1, through the Tools. Until PR 3 only a site
// the config has dropped can be new, so the Proposals and Lessons here are
// put in the store as from when the config named their sites.
import { framedProposal } from "@polyphony/repertoire";
import { beforeEach, describe, expect, it } from "vitest";
import { TOOL_APPROVE, TOOL_PROPOSAL, TOOL_PROPOSALS, TOOL_WITHDRAW } from "../src/domain/manifest.ts";
import { type D1Database, RepertoireStore, USED_SITES_CAP } from "../src/shell/storage.ts";
import { TEST_CONFIG } from "./fixtures/config.ts";
import { type AnyResult, DB, ENVIRONMENT, FORM_META, body, curate, curateWith, lesson, openWithLinks, proposalRows, reset, store, textOf, withdrawn } from "./fixtures/world.ts";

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
    const answer = JSON.stringify({ approve: { action: "accept", content: { publish_1: true, audience_1: "public", site_1: true } } });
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

type Approved = { published: { reference: string; id: string }[]; skipped: unknown[] };
type Box = { type: string; title: string; description?: string; default: unknown };
type Form = { message: string; handle: string; fields: Record<string, Box>; required: string[] };

async function ask(reference: string): Promise<Form> {
  const r = await curateWith(TOOL_APPROVE, { references: [reference] }, { meta: FORM_META });
  const f = r.kind === "input_required" ? r.requests.approve : undefined;
  if (r.kind !== "input_required" || f === undefined) throw new Error(`not a form: ${JSON.stringify(r)}`);
  return { message: f.message, handle: r.request_state, fields: f.fields as Record<string, Box>, required: [...(f.required ?? [])] };
}

const firstLine = (f: Form) => f.message.split("\n")[0];

function answer(reference: string, handle: string, more: Record<string, unknown> = {}): Promise<AnyResult> {
  const content = { publish_1: true, audience_1: "public", ...more };
  return curateWith(TOOL_APPROVE, { references: [reference] }, { meta: FORM_META, requestState: handle, inputResponses: JSON.stringify({ approve: { action: "accept", content } }) });
}

/** Asks for `reference` and answers its form. */
const publish = async (reference: string, more: Record<string, unknown> = {}) => body<Approved>(await answer(reference, (await ask(reference)).handle, more));

const unconfirmed = (reference: string) => ({ published: [], skipped: [{ reference, reason: "site_unconfirmed" }] });
const lessonRows = async () => (await DB.prepare("SELECT COUNT(*) AS n FROM lessons").first<{ n: number }>())?.n;
const refsOf = (handle: string, change: string) => DB.prepare(`UPDATE approval_requests SET refs = ${change} WHERE handle = ?`).bind(handle).run();

describe("a new site's own box (D-451)", () => {
  it("given two new sites, then the form has a box for each, off at the start, and once both are ticked later Proposals need none", async () => {
    const [a = "", b = ""] = await openWithLinks(["https://githib.com/a", "https://github.com/a", REEF], ["https://www.reef.harborlog.net/other", "https://githib.com/b"]);
    const f = await ask(a);
    expect(firstLine(f)).toBe("Audience: Only me (yours to change). Security change: no. New site");
    expect(f.required).toEqual(["publish_1", "audience_1", "site_1", "site_2"]);
    expect(f.fields.site_1).toEqual({
      type: "boolean",
      title: 'Allow links to this new site: "githib.com"',
      description: "Check each letter: a look-alike can lead anywhere. Close to: github.com. Publishing this Lesson lets later ones link to any page there.",
      default: false,
    });
    expect(f.fields.site_2?.title).toBe('Allow links to this new site: "reef.harborlog.net"');
    expect(body<Approved>(await answer(a, f.handle, { site_1: true, site_2: true })).published).toHaveLength(1);
    const next = await ask(b);
    expect(next.required).toEqual(["publish_1", "audience_1"]);
    expect(next.message).not.toContain("New site");
    expect(body<Approved>(await answer(b, next.handle)).published).toHaveLength(1);
  });

  it("security: given one of two boxes isn't ticked, then nothing is published, for any Audience, and the Proposal stays open", async () => {
    const [a = ""] = await openWithLinks([REEF, "https://githib.com/a"]);
    for (const audience_1 of ["public", "owner"]) {
      for (const ticks of [
        { site_1: false, site_2: false },
        { site_1: true, site_2: false },
        { site_1: false, site_2: true },
      ]) {
        expect(await publish(a, { audience_1, ...ticks })).toEqual(unconfirmed(a));
      }
    }
    expect(await lessonRows()).toBe(0);
    expect((await proposalRows())[0]?.state).toBe("open");
  });

  it("given five new sites on one Proposal, then each has its box and all are published", async () => {
    const links = ["one", "two", "three", "four", "five"].map((n) => `https://${n}.harborlog.net/a`);
    const [a = ""] = await openWithLinks(links);
    const f = await ask(a);
    const boxes = ["site_1", "site_2", "site_3", "site_4", "site_5"];
    expect(f.required).toEqual(["publish_1", "audience_1", ...boxes]);
    expect(body<Approved>(await answer(a, f.handle, Object.fromEntries(boxes.map((b) => [b, true])))).published).toHaveLength(1);
    expect(await store.usedSites("all")).toHaveLength(5);
  });

  it("security: given a form stored before there were site boxes, or one that named another site, then the new site counts as not confirmed", async () => {
    const [a = ""] = await openWithLinks([REEF]);
    for (const change of ["json_remove(refs, '$.items[0].sites')", "json_set(refs, '$.items[0].sites[0].site', 'github.com')", "json_set(refs, '$.items[0].sites', json('[]'))"]) {
      const f = await ask(a);
      await refsOf(f.handle, change);
      expect(body<Approved>(await answer(a, f.handle, { site_1: true })), change).toEqual(unconfirmed(a));
    }
    expect(await lessonRows()).toBe(0);
  });

  it("security: given a stored form whose sites aren't as the Worker writes them, then nothing is published", async () => {
    const [a = ""] = await openWithLinks([REEF]);
    for (const sites of ["{}", "[1]", '[{"site":"reef.harborlog.net"}]', '[{"site":1,"field":"site_1","kind":"new"}]', '[{"site":"reef.harborlog.net","field":"site_1"}]', '[{"site":"reef.harborlog.net","field":"site_1","kind":"known"}]']) {
      const f = await ask(a);
      await refsOf(f.handle, `json_set(refs, '$.items[0].sites', json('${sites}'))`);
      expect((await answer(a, f.handle, { site_1: true })).kind, sites).toBe("err");
    }
    expect(await lessonRows()).toBe(0);
  });

  it("security: given a site known when the form was shown and withdrawn before the answer, then it is new again and not published", async () => {
    const l = await lesson({ n: 1, audience: "public", links: [REEF] });
    const [a = ""] = await openWithLinks([REEF]);
    const f = await ask(a);
    expect(f.fields.site_1).toBeUndefined();
    await curate(TOOL_WITHDRAW, { id: l.id, reason: "mistaken" });
    expect(body<Approved>(await answer(a, f.handle))).toEqual(unconfirmed(a));
    expect((await ask(a)).fields.site_1).toBeDefined();
  });

  it("security: given an If Public box ticked for a site that was withdrawn before the answer, then it is new, that tick doesn't cover it, and nothing is published", async () => {
    const link = "https://githib.com/a";
    const l = await lesson({ n: 1, audience: "owner", links: [link] });
    const [a = ""] = await openWithLinks([link]);
    const forms = [await ask(a), await ask(a)];
    expect(forms[0]?.fields.site_1?.title).toBe('If Public, links to this site: "githib.com"');
    await curate(TOOL_WITHDRAW, { id: l.id, reason: "mistaken" });
    for (const [i, audience_1] of ["public", "owner"].entries()) {
      expect(body<Approved>(await answer(a, forms[i]?.handle ?? "", { audience_1, site_1: true })), audience_1).toEqual(unconfirmed(a));
    }
    expect((await proposalRows())[0]?.state).toBe("open");
    const next = await ask(a);
    expect(next.fields.site_1?.title).toBe('Allow links to this new site: "githib.com"');
    expect(next.fields.site_1?.description).toContain("Close to: github.com.");
    expect(body<Approved>(await answer(a, next.handle, { site_1: true })).published).toHaveLength(1);
  });

  it("given a site that was new when its box was ticked and only the Owner's Lessons link to by then, then that tick covers it", async () => {
    const [a = ""] = await openWithLinks([REEF]);
    const f = await ask(a);
    await lesson({ n: 1, audience: "owner", links: [REEF] });
    expect(body<Approved>(await answer(a, f.handle, { site_1: true })).published).toHaveLength(1);
  });

  it("given a site that became public while a form naming it was open, then the unticked box no longer matters", async () => {
    const [a = ""] = await openWithLinks([REEF]);
    const f = await ask(a);
    await lesson({ n: 1, audience: "public", links: [REEF] });
    expect(body<Approved>(await answer(a, f.handle, { site_1: false })).published).toHaveLength(1);
  });

  it("security: given a site only the Owner's Lessons link to, then going public needs its box and staying with the Owner doesn't", async () => {
    await lesson({ n: 1, audience: "owner", links: [REEF] });
    const [a = "", b = ""] = await openWithLinks([REEF], [REEF]);
    const f = await ask(a);
    expect(firstLine(f)).toBe("Audience: Only me (yours to change). Security change: no. Check site");
    expect(f.fields.site_1).toEqual({
      type: "boolean",
      title: 'If Public, links to this site: "reef.harborlog.net"',
      description: "Needed only for Public: no public Lesson links to this site yet. Never a private system's name.",
      default: false,
    });
    expect(body<Approved>(await answer(a, f.handle, { site_1: false }))).toEqual(unconfirmed(a));
    expect((await publish(a, { audience_1: "owner", site_1: false })).published).toHaveLength(1);
    expect((await publish(b, { site_1: true })).published).toHaveLength(1);
    expect(await store.usedSites(["public"])).toEqual(["reef.harborlog.net"]);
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
