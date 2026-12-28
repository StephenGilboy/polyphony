// OVT-0011 PR 7 (the plan's pre-flight table): production keeps the words of
// its home page. While the live Overture may still take them from config, the
// release goes on only if `/` already comes from the home Page.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { ASKS, homeWords, PAUSE_MS, readsOldWords } from "../../../deploy/lib/home-words.mjs";
import { RETIRED_SITE_MEMBERS } from "../../../environments/lib/overture.mjs";

const [OLD, NEW] = ["a".repeat(40), "b".repeat(40)];
const page = { source: "page" };
const none = { source: "none" };
const config = { source: "config" };

/** `/` answers each of `answers` in turn, the last one ever after; a null answer is none at all. */
function world(answers, { tag = OLD, reads = (c) => (c === OLD ? true : c === NEW ? false : null) } = {}) {
  const w = {
    asked: [],
    slept: [],
    run: (host = "example.net") =>
      homeWords({
        host,
        liveTag: async () => (tag instanceof Error ? Promise.reject(tag) : tag),
        readsWords: reads,
        sleep: async (ms) => void w.slept.push(ms),
        fetchImpl: async (url, init) => {
          w.asked.push({ url, init });
          const a = answers[Math.min(w.asked.length, answers.length) - 1];
          if (a === null) throw new Error("secret-value");
          return new Response("the Owner's words", { status: a.status ?? 200, headers: a.source === undefined ? {} : { "polyphony-home-source": a.source } });
        },
      }),
  };
  return w;
}

describe("given production's live Overture still reads the words from config, or may", () => {
  it("then a version from before Fugue Pages, 200 with no header, is refused at once", async () => {
    const w = world([{}]);
    assert.match((await w.run()).why, /came without the polyphony-home-source header: production runs an Overture from before Fugue Pages, or PAGES is off there/);
    assert.equal(w.asked.length, 1);
  });

  it("then / from the home Page passes, asked once, without a credential", async () => {
    const w = world([page]);
    assert.deepEqual(await w.run(), { ok: "/ comes from the home Page" });
    assert.deepEqual(w.asked.map((a) => [a.url, a.init.method, a.init.headers, a.init.redirect]), [["https://example.net/", "GET", undefined, "manual"]]);
  });

  it("then config's words are asked about again, and pass once the Page shows: a gateway that was asleep", async () => {
    const w = world([config, config, page]);
    assert.ok((await w.run()).ok);
    assert.deepEqual(w.slept, [PAUSE_MS, PAUSE_MS]);
  });

  it("then config's words that stay are refused after a few asks, naming the three causes", async () => {
    const w = world([config]);
    assert.match((await w.run()).why, /no home Page is published on production, or it couldn't be read, or Lockdown is on/);
    assert.equal(w.asked.length, ASKS);
    assert.equal(w.slept.length, ASKS - 1);
  });

  for (const [name, answers, why] of [
    ["a 503", [{ status: 503 }], /^\/ answered 503$/],
    ["a redirect", [{ status: 302, source: "page" }], /^\/ answered 302$/],
    ["no answer", [null], /^\/ didn't answer$/],
    ["a 503, then no answer", [{ status: 503 }, null], /^\/ didn't answer$/],
  ])
    it(`then ${name} is asked about again and refused, naming what came last and never what was thrown`, async () => {
      const w = world(answers);
      assert.match((await w.run()).why, why);
      assert.equal(w.asked.length, ASKS);
    });

  it("then a 503 that turns into the Page passes, and one that turns into an answer without the header is refused", async () => {
    assert.ok((await world([{ status: 503 }, page]).run()).ok);
    assert.match((await world([{ status: 503 }, {}]).run()).why, /without the polyphony-home-source header/);
  });

  it("then with a live commit that can't be known, / decides", async () => {
    for (const tag of ["", "f".repeat(40), new Error("Cloudflare API answered 500")]) {
      assert.ok((await world([page], { tag }).run()).ok);
      assert.ok((await world([none], { tag }).run()).ok);
      assert.ok((await world([config], { tag }).run()).why);
    }
  });
});

describe("given there is nothing left to lose", () => {
  it("then a live version that no longer reads the words passes without asking /, so a deploy that repairs Overture isn't refused", async () => {
    const w = world([{ status: 503 }], { tag: NEW });
    assert.ok((await w.run()).ok);
    assert.equal(w.asked.length, 0);
    assert.ok((await world([{ status: 503 }], { tag: OLD }).run()).why);
  });

  it("then no live Overture passes without asking /", async () => {
    const w = world([null], { tag: null });
    assert.ok((await w.run()).ok);
    assert.equal(w.asked.length, 0);
  });
});

it("security: given a host that isn't a plain name, then nothing is asked", async () => {
  for (const host of [null, "", "example.net/x", "example.net@evil.example", "EXAMPLE.net"]) {
    const w = world([page]);
    assert.match((await w.run(host)).why, /POLYPHONY_PRODUCTION_HOST/);
    assert.equal(w.asked.length, 0);
  }
});

describe("given a commit, when Overture's source there is read", () => {
  it("then it says whether a var of the old words is read, and null when it can't tell", () => {
    const repo = mkdtempSync(join(tmpdir(), "home-words-"));
    const git = (...a) => execFileSync("git", ["-C", repo, "-c", "commit.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { encoding: "utf8", stdio: "pipe" }).trim();
    const file = join(repo, "edge/workers/overture/src/domain/config.ts");
    const commit = (text) => {
      if (text !== null) writeFileSync(file, text);
      git("add", "-A");
      git("commit", "-q", "--allow-empty", "-m", "x");
      return git("rev-parse", "HEAD");
    };
    try {
      git("init", "-q");
      mkdirSync(dirname(file), { recursive: true });
      const before = commit(null);
      for (const name of Object.values(RETIRED_SITE_MEMBERS)) assert.equal(readsOldWords(commit(`vars["${name}"]`), repo), true, name);
      assert.equal(readsOldWords(commit('vars["SITE_LINKS"]; const showcase = 1;'), repo), false);
      for (const unknown of [before, NEW, "", "HEAD", "--help", undefined]) assert.equal(readsOldWords(unknown, repo), null, String(unknown));
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
