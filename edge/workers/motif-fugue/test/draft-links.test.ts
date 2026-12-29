// FUG-0019 PR 1b, through a real FugueMotif over local D1 and R2: a link
// that opens one stored draft (D-463). Fugue makes it, keeps only its
// secret's SHA-256, and ties it to the draft's version and draft code.
// Security scenarios first (D-35), then acceptance (D-32). Every value is
// synthetic.
import type { TestClaims } from "@polyphony/testkit/claims";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LINKS_PER_DRAFT, LINK_SECS, newSecret } from "../src/domain/draft-link.ts";
import { fugueManifest } from "../src/domain/manifest.ts";
import { backup } from "../src/shell/backup.ts";
import { FugueStore, type Writing } from "../src/shell/storage.ts";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { DB, POSTS, type ToolResult, base, body, callWith, confirmed, count, fugueClaims, fugueWith, interrupted, now, postText, reset, sha256 } from "./fixtures/world.ts";
import { REFUSED, logsOf } from "./helpers.ts";

beforeEach(reset);

const PAST = { published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z" };
const SIGNING_KEY = JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid });
const SITE = "https://www.example.com";
const TABLE = { post: "post_drafts", page: "page_drafts" } as const;
const KINDS: Writing[] = ["post", "page"];
const SCOPES = ["fugue:read", "fugue:read_private", "fugue:write"];

type Motif = ReturnType<typeof fugueWith>;
type Link = { readonly url: string; readonly ends: number };
type Stored = { readonly stored: boolean; readonly version: string; readonly link?: Link };
type Row = { secret_sha256: string; kind: Writing; slug: string; version: string; code: string; ends: number };

function fugue(over: Record<string, unknown> = {}): Motif {
  return fugueWith({ FUGUE_INDEX_SIGNING_KEY: SIGNING_KEY, SITE_ORIGIN: SITE, ...over });
}

function owner(over: Partial<TestClaims> = {}): TestClaims {
  return fugueClaims({ subject: OWNER_SUBJECT, scopes: SCOPES, ...over });
}

function draftCall(words: string, w: Writing = "post", slug = "first-post"): [string, Record<string, unknown>] {
  const post = JSON.parse(postText(slug, 1, words, [], PAST)) as unknown;
  const page = { slug, title: `About ${slug}`, ...PAST, revision: 1, blocks: [{ kind: "text", text: words }] };
  return w === "post" ? ["fugue.draft_post", { post }] : ["fugue.draft_page", { page }];
}

async function draft(m: Motif, words: string, w: Writing = "post", slug = "first-post"): Promise<Stored> {
  return body<Stored>((await callWith(m, owner(), ...draftCall(words, w, slug))) as ToolResult);
}

async function newLink(m: Motif, kind: Writing = "post", slug = "first-post"): Promise<Record<string, unknown> & { link?: Link; version?: string }> {
  return body((await callWith(m, owner(), "fugue.draft_link", { slug, kind })) as ToolResult);
}

function secretOf(link: Link | undefined): string {
  const secret = /^https:\/\/www[.]example[.]com\/draft\/([A-Za-z0-9_-]{43})$/.exec(link?.url ?? "")?.[1];
  if (secret === undefined) throw new Error("the answer holds no draft link");
  return secret;
}

/** The row Fugue keeps for `link`. */
async function rowOf(link: Link | undefined): Promise<Row | null> {
  return DB.prepare("SELECT * FROM draft_links WHERE secret_sha256 = ?1").bind(await sha256(secretOf(link))).first<Row>();
}

async function coded(w: Writing = "post", slug = "first-post") {
  return new FugueStore(DB, base.POSTS).codedDraft(slug, w);
}

/** Leaves every draft as code from before FUG-0019 does: with no draft code. */
async function forgetCodes(): Promise<void> {
  await DB.batch([...KINDS.map((w) => DB.prepare(`UPDATE ${TABLE[w]} SET code = NULL, code_version = NULL`)), DB.prepare("DELETE FROM draft_codes")]);
}

// ------------------------------------------------------------ security

describe("security: Fugue keeps only the SHA-256 of a link's secret", () => {
  it("given links from each Tool that makes one, then no table, object or log line holds a secret, and no log line its hash", async () => {
    const m = fugue();
    const links: (Link | undefined)[] = [];
    const lines = await logsOf(async () => {
      const { version } = await draft(m, "Some words.");
      await confirmed(m, owner(), "fugue.publish_post", { slug: "first-post", version, replaces: 0 });
      const restored = body<Stored>((await callWith(m, owner(), "fugue.restore_version", { slug: "first-post", version })) as ToolResult);
      links.push(restored.link, (await draft(m, "Some words.", "page")).link, (await newLink(m)).link, (await newLink(m, "page")).link);
    });
    const secrets = links.map(secretOf);
    expect(new Set(secrets).size).toBe(4);
    const { results: tables } = await DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'").all<{ name: string }>();
    expect(tables.map((t) => t.name)).toContain("draft_links");
    const kept = await Promise.all(tables.map(async ({ name }) => JSON.stringify((await DB.prepare(`SELECT * FROM "${name}"`).all()).results)));
    const objects = await Promise.all((await POSTS.list()).objects.map(async ({ key }) => key + (await (await POSTS.get(key))?.text())));
    const hashes = await Promise.all(secrets.map(sha256));
    for (const secret of secrets) for (const text of [...kept, ...objects, ...lines]) expect(text).not.toContain(secret);
    for (const hash of hashes) {
      expect(kept.join("\n")).toContain(hash);
      expect(lines.join("\n")).not.toContain(hash);
    }
  });

  it("given the nightly copy, then it leaves the links out", () => {
    const d1 = backup.stores.find((s) => s.kind === "d1");
    expect(d1?.kind === "d1" && Object.keys(d1.leftOut)).toContain("draft_links");
  });

  it("given storage that fails while a link is made, then the answer is the fixed one and neither it nor the log names the secret", async () => {
    const m = fugue();
    await draft(m, "Some words.");
    await DB.prepare("CREATE TRIGGER no_links BEFORE INSERT ON draft_links BEGIN SELECT RAISE(ABORT, 'no room'); END").run();
    try {
      let r: unknown;
      const lines = await logsOf(async () => {
        r = await callWith(m, owner(), "fugue.draft_link", { slug: "first-post", kind: "post" });
      });
      expect(r).toMatchObject({ kind: "err", code: "unavailable" });
      expect(JSON.stringify(r) + lines.join("\n")).not.toMatch(/draft\/|no room/);
    } finally {
      await DB.prepare("DROP TRIGGER no_links").run();
    }
  });
});

describe("security: Cloudflare's logs mask every link's secret (FU-1072)", () => {
  /** Cloudflare's rule for an id in a logged address, as its docs give it: 21 or more characters, two capitals, two small letters, two digits. */
  const masked = (id: string): boolean => /^[A-Za-z0-9+_-]{21,}$/.test(id) && [/[A-Z]/g, /[a-z]/g, /[0-9]/g].every((of) => (id.match(of) ?? []).length >= 2);
  /** The 32 bytes that make `secret`. */
  const bytesOf = (secret: string): Uint8Array => Uint8Array.from(atob(secret.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

  // Each misses the rule by one character, and each fits it otherwise.
  const UNMASKED: [string, string][] = [
    ["one digit", `Ab1${"-Cd_".repeat(9)}-CdA`],
    ["one capital", `Ab1${"-c2_".repeat(9)}-c2c`],
    ["one small letter", `Ab1${"-C2_".repeat(9)}-C2A`],
  ];
  const TWO_OF_EACH = `Ab1Cd2${"-".repeat(36)}A`;

  it.each(UNMASKED)("given random bytes that make a secret with %s, then they are drawn again, and the next that fit are used as they are", (_, secret) => {
    expect(masked(secret)).toBe(false);
    const draws = [secret, secret, TWO_OF_EACH, "A".repeat(43)].map(bytesOf);
    expect(newSecret(() => draws.shift() as Uint8Array)).toBe(TWO_OF_EACH);
    expect(draws).toHaveLength(1);
  });

  it("given many secrets from real random bytes, then each fits the rule, has 43 characters and is new", () => {
    let drawn = 0;
    const secrets = Array.from({ length: 20_000 }, () => newSecret(() => (drawn++, crypto.getRandomValues(new Uint8Array(32)))));
    expect(secrets.filter((s) => !masked(s) || !/^[A-Za-z0-9_-]{43}$/.test(s))).toEqual([]);
    expect(new Set(secrets).size).toBe(secrets.length);
    // About 117 were drawn again: the rule does miss some, and few enough to cost no strength.
    expect(drawn - secrets.length).toBeGreaterThan(40);
    expect(drawn - secrets.length).toBeLessThan(250);
  });

  it("given a Fugue whose first random bytes make a secret with one digit, then the link it gives holds the next one", async () => {
    const m = fugue();
    await draft(m, "Some words.");
    const real = crypto.getRandomValues.bind(crypto);
    const unmasked = (UNMASKED[0] as [string, string])[1];
    let first = true;
    const spy = vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
      if (!first || !(array instanceof Uint8Array) || array.length !== 32) return real(array);
      first = false;
      array.set(bytesOf(unmasked));
      return array;
    });
    try {
      const secret = secretOf((await newLink(m)).link);
      expect(first).toBe(false);
      expect(secret).not.toBe(unmasked);
      expect(masked(secret)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("security: a link is tied to one stored draft", () => {
  it.each(KINDS)("given a link to a %s, when another text is stored and the first again, then the link's version and code are not the stored draft's", async (w) => {
    const m = fugue();
    const a = await draft(m, "What the Owner read.", w);
    const row = await rowOf(a.link);
    expect(row).toMatchObject({ kind: w, slug: "first-post", version: a.version, code: (await coded(w))?.code });
    await draft(m, "Another text.", w);
    expect((await coded(w))?.version).not.toBe(row?.version);
    const again = await draft(m, "What the Owner read.", w);
    expect(again.version).toBe(row?.version);
    expect((await coded(w))?.code).not.toBe(row?.code);
    expect((await rowOf(a.link))?.code).toBe(row?.code);
  });

  it.each(KINDS.flatMap((w) => (["stores it", "asks for a link"] as const).map((how) => [w, how] as const)))(
    "given another %s stored at any moment while an agent %s, then a link never mixes the two drafts",
    async (w, how) => {
      const quiet = fugue();
      let linked = 0;
      for (let at = 0; ; at++) {
        await reset();
        const a = await draft(quiet, "One text.", w);
        const codeA = (await coded(w))?.code;
        if (how === "asks for a link") await forgetCodes();
        await DB.prepare("DELETE FROM draft_links").run();
        let b: { version: string; code: string | null } | undefined;
        const { db, trips } = interrupted(at, async () => {
          await draft(quiet, "Another text.", w);
          b = await coded(w);
          await DB.prepare("DELETE FROM draft_links").run();
        });
        const call: [string, Record<string, unknown>] = how === "stores it" ? draftCall("One text.", w) : ["fugue.draft_link", { slug: "first-post", kind: w }];
        const r = (await callWith(fugue({ DB: db }), owner(), ...call)) as ToolResult;
        if (trips() <= at) break;
        const answer = r.kind === "ok" ? body<Stored>(r) : undefined;
        if (answer?.link === undefined) continue;
        linked++;
        const row = await rowOf(answer.link);
        if (row === null) continue; // the interruption cleared it
        // The link opens the version its answer names, under that version's code.
        expect(row.version, `trip ${at}`).toBe(answer.version);
        expect(row.version === b?.version, `trip ${at}`).toBe(row.code === b?.code);
        if (how === "stores it") {
          expect(row.version, `trip ${at}`).toBe(a.version);
          expect(codeA).toMatch(/^[0-9]{4}$/);
        }
      }
      expect(linked).toBeGreaterThan(0);
    },
  );

  it("given a Post and a Page with one slug, then each link opens its own kind", async () => {
    const m = fugue();
    const post = await draft(m, "Some words.");
    const page = await draft(m, "Some words.", "page");
    expect([await rowOf(post.link), await rowOf(page.link)]).toMatchObject([
      { kind: "post", version: post.version },
      { kind: "page", version: page.version },
    ]);
    expect((await rowOf((await newLink(m, "page")).link))?.kind).toBe("page");
  });
});

describe("security: a draft has few live links, each for a day", () => {
  it("given a link, then it ends 24 hours after it was made, and the answer says when", async () => {
    const before = now();
    const { link } = await draft(fugue(), "Some words.");
    const row = await rowOf(link);
    expect(row?.ends).toBe(link?.ends);
    expect((link?.ends ?? 0) - before).toBeGreaterThanOrEqual(86_400);
    expect((link?.ends ?? 0) - now()).toBeLessThanOrEqual(86_400);
    expect(LINK_SECS).toBe(86_400);
  });

  it("given more links than a draft may have, then the oldest end, and other drafts keep theirs", async () => {
    const m = fugue();
    const other = await draft(m, "Some words.", "page");
    const links = [(await draft(m, "Some words.")).link];
    for (let i = 0; i < LINKS_PER_DRAFT + 1; i++) links.push((await newLink(m)).link);
    const live = await Promise.all(links.map(async (l) => (await rowOf(l)) !== null));
    expect(live).toEqual([false, false, ...Array.from({ length: LINKS_PER_DRAFT }, () => true)]);
    expect(LINKS_PER_DRAFT).toBe(5);
    expect(await rowOf(other.link)).not.toBeNull();
  });

  it("given a draft that changes many times, then each link to an earlier text stays, so that its page can say the draft changed", async () => {
    const m = fugue();
    const links = [];
    for (let i = 0; i < LINKS_PER_DRAFT + 2; i++) links.push((await draft(m, `Text ${i}.`)).link);
    for (const link of links) expect(await rowOf(link)).not.toBeNull();
  });

  it("given links that ended, when another is made, then the ended rows go and live ones stay", async () => {
    const m = fugue();
    const kept = await draft(m, "Some words.", "page");
    const gone = await draft(m, "Some words.");
    await DB.prepare("UPDATE draft_links SET ends = ?1 WHERE kind = 'post'").bind(now()).run();
    const { link } = await newLink(m);
    expect(await rowOf(gone.link)).toBeNull();
    expect([await rowOf(kept.link), await rowOf(link)]).not.toContain(null);
    expect(await count("draft_links")).toBe(2);
  });
});

describe("security: only the Owner, with fugue:write, gets a link", () => {
  it("given claims without fugue:write, or for anyone else, then fugue.draft_link is refused and nothing is stored", async () => {
    const m = fugue();
    await draft(m, "Some words.");
    const before = await count("draft_links");
    const args = { slug: "first-post", kind: "post" };
    expect(await callWith(m, owner({ scopes: ["fugue:read", "fugue:read_private"] }), "fugue.draft_link", args)).toMatchObject({ kind: "err" });
    expect(await callWith(m, fugueClaims({ scopes: SCOPES }), "fugue.draft_link", args)).toEqual(REFUSED);
    expect(await count("draft_links")).toBe(before);
  });

  it.each([[{}], [{ slug: "first-post" }], [{ kind: "post" }], [{ slug: "first-post", kind: "note" }], [{ slug: "first-post", kind: "Post" }], [{ slug: 1, kind: "post" }], [{ slug: "first-post", kind: "post", origin: "https://elsewhere.example" }]])(
    "given the arguments %j, then they are refused: nothing but the slug and the kind is taken, so no caller names the site",
    async (args) => {
      expect(await callWith(fugue(), owner(), "fugue.draft_link", args)).toMatchObject({ kind: "err", code: "invalid_arguments" });
    },
  );
});

// ------------------------------------------------------------ acceptance

describe("given a site where drafts can be read", () => {
  it.each(KINDS)("when a %s draft is stored, then the answer holds a link on the site, and fugue.draft_link gives a new one", async (w) => {
    const m = fugue();
    const stored = await draft(m, "Some words.", w);
    const made = await newLink(m, w);
    expect(made).toEqual({ done: true, slug: "first-post", version: stored.version, link: { url: expect.any(String) as string, ends: expect.any(Number) as number } });
    expect(secretOf(made.link)).not.toBe(secretOf(stored.link));
    expect([await rowOf(stored.link), await rowOf(made.link)]).not.toContain(null);
  });

  it("when an earlier version is restored, then the answer holds a link to the new draft", async () => {
    const m = fugue();
    const { version } = await draft(m, "Some words.");
    await confirmed(m, owner(), "fugue.publish_post", { slug: "first-post", version, replaces: 0 });
    const restored = body<Stored>((await callWith(m, owner(), "fugue.restore_version", { slug: "first-post", version })) as ToolResult);
    expect(await rowOf(restored.link)).toMatchObject({ kind: "post", version: restored.version, code: (await coded())?.code });
  });

  it("when the draft has no draft code yet, then it gets one with its first link", async () => {
    const m = fugue();
    await draft(m, "Some words.");
    await forgetCodes();
    const row = await rowOf((await newLink(m)).link);
    expect(row?.code).toMatch(/^[0-9]{4}$/);
    expect((await coded())?.code).toBe(row?.code);
  });

  it("when a draft is refused, or there is none, then there is no link", async () => {
    const m = fugue();
    expect(await draft(m, "Some words.", "post", "Not A Slug")).toMatchObject({ stored: false });
    expect(await newLink(m)).toEqual({ done: false, refusal: "not_found" });
    await draft(m, "Some words.");
    expect(await newLink(m, "page")).toEqual({ done: false, refusal: "not_found" });
    expect(await count("draft_links")).toBe(1);
  });
});

describe("given a site where drafts can't be read yet", () => {
  it.each(KINDS)("when a %s draft is stored, then the answer has no link, and fugue.draft_link says that links are off", async (w) => {
    const m = fugue({ SITE_ORIGIN: undefined });
    expect(Object.keys(await draft(m, "Some words.", w)).sort()).toEqual(w === "post" ? ["diff", "discoverable", "slug", "stored", "version"] : ["diff", "slug", "stored", "version"]);
    expect(await newLink(m, w)).toEqual({ done: false, refusal: "draft_links_off" });
    expect(await newLink(m, w, "no-such-draft")).toEqual({ done: false, refusal: "draft_links_off" });
    expect(await count("draft_links")).toBe(0);
  });
});

describe("given the agent reads the Tools' words", () => {
  const words = Object.fromEntries(fugueManifest("0.0.0").tools.map((t) => [t.name, t.description]));

  it("then each Tool that answers with a link, or publishes a draft, says to give the Owner the link before asking to publish, if there is one", () => {
    for (const tool of ["fugue.draft_post", "fugue.draft_page", "fugue.restore_version"]) {
      expect(words[tool], tool).toContain("If the answer holds a link, give it to the Owner to read the draft before you ask to publish");
    }
    for (const tool of ["fugue.publish_post", "fugue.publish_page"]) expect(words[tool], tool).toContain("If you have a link to the draft, give it to the Owner first");
  });

  it("then what takes down or changes a public Page says to give the Owner its url from fugue.pages first, and a Post's says there is none (FU-1076)", () => {
    for (const tool of ["fugue.publish_page", "fugue.unpublish_page"]) {
      expect(words[tool], tool).toContain("look the Page up in fugue.pages");
      // FU-1082: told only to "give" it, an agent wrote "the staging link" and no address.
      expect(words[tool], tool).toContain("first write the Owner a message with that whole url in it");
      expect(words[tool], tool).toContain("Never write one yourself.");
    }
    expect(words["fugue.pages"]).toContain("the url where the site shows it");
    expect(words["fugue.unpublish_post"]).toContain("Posts have no page on the site yet");
  });

  it("then fugue.draft_link says what draft_links_off means, and never to make a link up", () => {
    expect(words["fugue.draft_link"]).toContain("draft_links_off: this site has no draft links yet");
    expect(words["fugue.draft_link"]).toContain("never write one yourself");
  });
});
