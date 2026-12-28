// The privacy notice and its Markdown twin (OVT-0009 acceptance 1, 2, 3, 5;
// security: no limit number, D-06; no email address, D-143), built from the
// facts the code holds: Counterpoint's retention table, Fermata's lifetimes
// and the components deployed here.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { checkMarkup } from "@polyphony/a11y-testkit/markup";
import { describe, expect, it } from "vitest";
import { COMPONENT_RE, NEVER_PRODUCTION } from "../../../../packages/testkit/src/environments.ts";
import type { SiteConfig } from "../../src/domain/config.ts";
import { COMPONENTS, COPY_DAYS, COPY_DAYS_MOST, FACTS, FORGET_ME_MISSES_MESSAGES, NEVER_LISTED, OWNER_SESSION_HOURS, REQUEST_LOG_DAYS, type Component } from "../../src/domain/legal/facts.ts";
import { duration, privacyPage, privacyView } from "../../src/domain/legal/privacy.ts";
import { renderPrivacyHtml } from "../../src/domain/pages.ts";
import { renderMarkdownPage } from "../../src/domain/render-markdown.ts";
import { route } from "../../src/domain/routes.ts";
import { RETENTION } from "../../src/shell/retention.ts";
import { FAKE_ASSETS, HOSTILE, SAMPLE_LIFETIMES, sampleConfig } from "../fixtures/site.ts";
import { hostileStrings } from "./generate.ts";

const page = (over: Partial<SiteConfig> = {}) => privacyPage(sampleConfig(over), FAKE_ASSETS, RETENTION);
const html = (over: Partial<SiteConfig> = {}) => renderPrivacyHtml(page(over));
const markdown = (over: Partial<SiteConfig> = {}) => renderMarkdownPage(privacyView(page(over)));
const textOf = (h: string) => h.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
const htmlHeadings = (h: string) => [...h.matchAll(/<h([12])[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => `${m[1]}:${textOf(m[2] ?? "")}`);
const mdHeadings = (m: string) => [...m.matchAll(/^(#{1,2}) (.*)$/gm)].map((x) => `${x[1]?.length}:${(x[2] ?? "").replace(/\\(.)/g, "$1")}`);
const sectionOf = (h: string, heading: string) => {
  const start = h.indexOf(`>${heading.replace(/'/g, "&#39;")}</h2>`);
  const next = h.indexOf("<h2", start + 1);
  return textOf(h.slice(start, next < 0 ? undefined : next));
};
const EVERY: Component[] = [...COMPONENTS];
/** antiphon-core's schedule (D-99, D-448), which its own test holds to the code. */
const MESSAGES = JSON.parse(readFileSync(new URL("../../../../../crates/antiphon-core/data/retention.json", import.meta.url), "utf8")) as { spam_days: number; handled_days: number; unhandled_days: number };

describe("given a site named after its Owner", () => {
  it("then the opening sentence says what this site collects, not what the Owner's name collects (FU-745)", () => {
    const text = textOf(html({ siteName: "Example Owner" }));
    expect(text).toContain("What this site collects about you, why, how long it is kept, who processes it and how it is deleted. Example Owner runs this site.");
    expect(text).not.toContain("What Example Owner collects");
  });
});

describe("given the facts each component holds", () => {
  it("then every Worker under edge/workers/ has facts or is one the deploy never sends to production", () => {
    // A Worker is a directory with a component's name and a wrangler.jsonc; other tests make scratch directories (.motif-template-check-*) beside them while they run.
    const root = new URL("../../../", import.meta.url);
    const workers = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && COMPONENT_RE.test(d.name) && existsSync(new URL(`${d.name}/wrangler.jsonc`, root)))
      .map((d) => d.name)
      .sort();
    expect([...COMPONENTS, ...NEVER_LISTED].sort()).toEqual(workers);
    expect([...NEVER_LISTED]).toEqual([...NEVER_PRODUCTION]);
    for (const c of COMPONENTS) expect(FACTS[c].name, c).not.toBe("");
  });

  it("then every row of the retention table is listed by some component, so nothing kept goes unsaid", () => {
    const listed = new Set(COMPONENTS.flatMap((c) => FACTS[c].retention));
    expect(RETENTION.map((r) => r.record).filter((r) => !listed.has(r))).toEqual([]);
  });

  it("then with the chat released (OVT-0007), Overture says what the chat collects, that questions go to Workers AI and aren't stored, and its pages still refuse POST", () => {
    expect(FACTS.overture.collects.join(" ")).toMatch(/questions you type into the chat/);
    expect(FACTS.overture.collects.join(" ")).toMatch(/chat session cookie/);
    expect(FACTS.overture.kept.join(" ")).toMatch(/not stored: each question is sent to Cloudflare Workers AI/);
    expect(FACTS.overture.kept.join(" ")).toMatch(/Cloudflare Turnstile checks you/);
    expect(FACTS.overture.processors).toMatch(/Workers AI/);
    for (const path of ["/", "/index.md", "/privacy", "/privacy.md", "/terms", "/terms.md"]) expect(route("POST", new URL(`https://example.com${path}`), "https://example.com")).toEqual({ kind: "method-not-allowed" });
  });
});

describe("given a visitor opens /privacy", () => {
  it("then for each live component it says what is collected, why, how long it is kept and who processes it, then logs, deleting and contact", () => {
    const h = html({ live: EVERY });
    expect(htmlHeadings(h)).toEqual(["1:Privacy notice", ...COMPONENTS.map((c) => `2:${FACTS[c].name}`), "2:Request logs", "2:Deleting your data", "2:Contact", "2:About this site"]);
    for (const c of COMPONENTS) {
      const s = sectionOf(h, FACTS[c].name);
      for (const x of FACTS[c].collects) expect(s, c).toContain(x);
      expect(s, c).toContain(`Why: ${FACTS[c].why}`);
      expect(s, c).toContain("How long it is kept:");
      expect(s, c).toContain("Who processes it:");
    }
    expect(sectionOf(h, "Deleting your data")).toContain("Records are deleted on the schedule above.");
    expect(sectionOf(h, "Deleting your data")).toContain("revoke your connections on the Grants page");
    // FER-0010 (FU-642): the Grants page's Forget me, linked, and what it does.
    expect(sectionOf(h, "Deleting your data")).toContain("press Forget me there: every connection is revoked and your email address is deleted at once");
    expect(h).toContain('<a href="https://example.com/oauth/grants">Grants page</a>');
    expect(markdown({ live: EVERY })).toContain("[Grants page](https://example.com/oauth/grants) and press");
    expect(sectionOf(h, "Request logs")).toContain(`up to ${REQUEST_LOG_DAYS} days`);
    expect(sectionOf(h, "Contact")).toContain("Jurisdiction: Example Country");
    expect(h).toContain('<a href="https://example.com/contact">https://example.com/contact</a>');
    expect(h).toContain("Nothing is sold, and nothing is used for advertising.");
  });

  it("then each retention period on the page is the table's, from what it counts from", () => {
    const fermata = sectionOf(html({ live: ["fermata"] }), FACTS.fermata.name);
    expect(fermata).toContain("1 day after it is made: a Sign-in link");
    expect(fermata).toContain("90 days after your last Grant ends: the email address a Visitor signed in with.");
    expect(fermata).toContain("366 days after it is written: Audit log entries");
    expect(fermata).toContain("1 day after the Grant ends: a Pending owner grant");
    for (const r of RETENTION) expect(fermata).toContain(`${duration(r.keep_hours * 3600)}`);
  });

  it("then the page renders the table it is given, so a changed period changes the page", () => {
    const changed = RETENTION.map((r) => (r.record === "audit_log" ? { ...r, keep_hours: 48 } : r));
    const before = sectionOf(renderPrivacyHtml(privacyPage(sampleConfig({ live: ["fermata"] }), FAKE_ASSETS, RETENTION)), FACTS.fermata.name);
    const after = sectionOf(renderPrivacyHtml(privacyPage(sampleConfig({ live: ["fermata"] }), FAKE_ASSETS, changed)), FACTS.fermata.name);
    expect(before).toContain("366 days after it is written: Audit log entries");
    expect(after).toContain("2 days after it is written: Audit log entries");
    expect(after).not.toContain("366 days");
  });

  it("then it says how long the nightly copies last, as the bucket's own rules hold them, and what Forget me can't reach at once (OPS-0005)", () => {
    const h = html({ live: ["fermata", "backup"] });
    expect(sectionOf(h, FACTS.backup.name)).toContain("A sealed copy lasts up to 30 days, and 90 at the most.");
    expect(sectionOf(h, FACTS.backup.name)).toContain("kept with a second company, Backblaze");
    expect(sectionOf(h, FACTS.backup.name)).toContain("Backblaze stores the second copy, and has no key that opens it.");
    expect(sectionOf(h, FACTS.fermata.name)).toContain("If you use Forget me, your SubjectId and the time are kept for 90 days");
    const deleting = sectionOf(h, "Deleting your data");
    expect(deleting).toContain("Sealed copies made before you pressed it still hold your address until they are deleted, up to about 30 days later (90 at the most).");
    expect(deleting).toContain("everyone who has used Forget me since it was made is removed again");
    expect(deleting).toContain("a request made since the last good copy may need making again");
    const production = readFileSync(new URL("../../../../../infra/roots/production/terraform.tfvars", import.meta.url), "utf8");
    expect(production).toContain(`backup = { r2 = true, keep = { lock_days = ${COPY_DAYS}, delete_days = ${COPY_DAYS_MOST} } }`);
    expect(production).toContain(`fermata = { d1 = true, kv = true, r2 = true, keep = { delete_days = ${COPY_DAYS_MOST} } }`);
    // Where no copy is made, the page doesn't speak of one.
    expect(html({ live: ["fermata"] })).not.toContain("Sealed copies");
  });

  it("then Fermata's facts name its Grants page sessions and every cookie it sets", () => {
    const fermata = sectionOf(html({ live: ["fermata"] }), FACTS.fermata.name);
    expect(fermata).toContain("Grants page sessions");
    expect(fermata).toMatch(/cookies.*sign-in link.*Grants page.*pending confirmation.*Owner's own pages/);
  });

  it("then it says how long the Owner's own session lasts, as Counterpoint has it, and what is kept of it (FER-0013)", () => {
    const rules = readFileSync(new URL("../../../../../crates/counterpoint/src/owner_session.rs", import.meta.url), "utf8");
    expect(rules).toContain(`pub const OWNER_SESSION_SECS: u64 = ${OWNER_SESSION_HOURS} * 3600;`);
    expect(rules).toContain("pub const OWNER_SESSION_IDLE_SECS: u64 = 3600;");
    const fermata = sectionOf(html({ live: ["fermata"] }), FACTS.fermata.name);
    expect(fermata).toContain(`ends after ${OWNER_SESSION_HOURS} hours, after an hour unused, when the browser closes or at sign-out`);
    expect(fermata).toContain("1 day after it is made: the Owner's session on their own pages");
    expect(fermata).toContain("1 day after it is made: one thing the Owner was about to confirm on their own pages");
    expect(fermata).toContain("1 day after it is made: one thing the Owner asked for that waits for a mailed code, which no Visitor has: a keyed hash of that code");
    expect(fermata).toContain("with the record of anything the Owner was about to confirm there, which works for ten minutes");
    expect(readFileSync(new URL("../../../../../crates/counterpoint/src/owner_totp.rs", import.meta.url), "utf8")).toMatch(/pub const PENDING_LIFETIME_SECS: u64 = (600|10 \* 60);/);
  });

  it("then the request logs say what a line holds: the SubjectId, the Grant's id and the Tool's name", () => {
    const logs = sectionOf(html(), "Request logs");
    for (const w of ["SubjectId", "Grant's id", "Tool"]) expect(logs).toContain(w);
  });

  it("then Fermata's lifetimes on the page are the configured ones, so changing the config changes the page", () => {
    expect(sectionOf(html(), FACTS.fermata.name)).toContain("a sign-in link works for 15 minutes. A Visitor's Grant lasts 30 days and the Owner's 7 days; an access token lasts at most 1 hour.");
    const changed = sectionOf(html({ lifetimes: { ...SAMPLE_LIFETIMES, sign_in_link: 600, grant_visitor: 864_000 } }), FACTS.fermata.name);
    expect(changed).toContain("a sign-in link works for 10 minutes. A Visitor's Grant lasts 10 days");
  });

  it("then a component that is not live here is not listed, and without Fermata there is no Grants page to point to", () => {
    const h = html({ live: ["overture", "motif-echo"] });
    expect(htmlHeadings(h)).toEqual(["1:Privacy notice", `2:${FACTS.overture.name}`, `2:${FACTS["motif-echo"].name}`, "2:Request logs", "2:Deleting your data", "2:Contact", "2:About this site"]);
    expect(h).not.toContain(FACTS.fermata.name);
    expect(h).not.toContain("Grants page");
  });

  it("then the page is listed in its components' fixed order, whatever order the config gives", () => {
    expect(htmlHeadings(html({ live: ["motif-echo", "fermata"] })).slice(1, 3)).toEqual([`2:${FACTS.fermata.name}`, `2:${FACTS["motif-echo"].name}`]);
  });

  it("then the title names the page and contains its h1, and the markup is valid", async () => {
    const h = html({ live: EVERY });
    expect(h).toContain("<title>Privacy notice - Example Site</title>");
    expect(await checkMarkup(h)).toEqual([]);
  });
});

describe("given Antiphon is live (ANT-0007)", () => {
  const antiphon = () => sectionOf(html({ live: EVERY }), FACTS["motif-antiphon"].name);

  it("then how long a Message is kept is antiphon-core's schedule, so the page can't drift from it (FU-768)", () => {
    expect(MESSAGES.unhandled_days).toBe(365);
    expect(antiphon()).toContain(`A Message is deleted ${MESSAGES.handled_days} days after the Owner has dealt with it, or a year after it arrived if not.`);
    expect(antiphon()).toContain(`may stay until ${MESSAGES.handled_days} days after it was last dealt with, if that is later`);
    expect(antiphon()).toContain(`One judged to be spam is deleted ${MESSAGES.spam_days} days after it was judged, or sooner if it was already due.`);
    expect(antiphon()).toContain(`a fingerprint of the text is kept for ${MESSAGES.spam_days} days, or for as long as the Message is kept if that is longer`);
  });

  it("then it says twice that Forget me doesn't reach Messages: in Antiphon's section and beside Forget me itself (until FU-093)", () => {
    const deleting = "Deleting your data";
    expect(antiphon()).toContain("Forget me doesn't yet reach anything kept here: not your Messages, the records of what you sent, or a mark.");
    expect(sectionOf(html({ live: EVERY }), deleting)).toContain(`until they age out. ${FORGET_ME_MISSES_MESSAGES}`);
    expect(markdown({ live: EVERY })).toContain(FORGET_ME_MISSES_MESSAGES);
    expect(sectionOf(html({ live: EVERY.filter((c) => c !== "motif-antiphon") }), deleting)).not.toContain(FORGET_ME_MISSES_MESSAGES);
  });

  it("then it says that a blocked sender's words aren't stored, and tells nobody that they are blocked", () => {
    expect(antiphon()).toContain("The Owner can mark a sender as known or blocked.");
    expect(antiphon()).not.toMatch(/you (are|were|have been) (marked|blocked)/i);
  });
});

describe("given /privacy with Accept text/markdown", () => {
  it("then the twin has the same headings, in the same order, and the same facts", () => {
    const h = html({ live: EVERY });
    const m = markdown({ live: EVERY });
    expect(mdHeadings(m)).toEqual(htmlHeadings(h));
    for (const c of COMPONENTS) for (const x of FACTS[c].collects) expect(m).toContain(x);
    expect(m).toContain("a sign-in link works for 15 minutes");
    expect(m).toContain("[https://example.com/contact](https://example.com/contact)");
    expect(m).toContain("[Privacy notice](/privacy)");
  });
});

describe("security: given the privacy page", () => {
  it("then the only numbers on it are retention periods, lifetimes, and how long the logs and the copies last: no limit number (D-06)", () => {
    const allowed = new Set<string>([REQUEST_LOG_DAYS, COPY_DAYS, COPY_DAYS_MOST, OWNER_SESSION_HOURS].map(String));
    for (const r of RETENTION) allowed.add(duration(r.keep_hours * 3600).split(" ")[0] ?? "");
    for (const days of Object.values(MESSAGES)) allowed.add(String(days));
    for (const s of Object.values(SAMPLE_LIFETIMES)) allowed.add(duration(s).split(" ")[0] ?? "");
    for (const body of [textOf(html({ live: EVERY })), markdown({ live: EVERY })]) {
      const numbers = [...body.matchAll(/\d+/g)].map((m) => m[0]);
      expect(numbers.filter((n) => !allowed.has(n))).toEqual([]);
    }
  });

  it("then no email address appears on it (D-143: contact is a link)", () => {
    for (const body of [html({ live: EVERY }), markdown({ live: EVERY })]) expect(body).not.toMatch(/[^\s"'<>()]+@[^\s"'<>()]+\.[a-z]/i);
  });

  it("then every hostile config string renders as text: no new element, attribute, link or Markdown line", () => {
    const tags = (h: string) => (h.match(/<[a-zA-Z!/]/g) ?? []).length;
    const hrefs = (h: string) => (h.match(/href=/g) ?? []).length;
    const mdLinks = (m: string) => (m.match(/\]\(/g) ?? []).length;
    const lines = (m: string) => m.split("\n").length;
    const hostile = (v: string): Partial<SiteConfig> => ({ siteName: v, ownerName: v, jurisdiction: v, live: EVERY });
    const [bh, bm] = [html(hostile("plain")), markdown(hostile("plain"))];
    for (const v of [...HOSTILE, ...hostileStrings(300)]) {
      const [h, m] = [html(hostile(v)), markdown(hostile(v))];
      expect(tags(h), v).toBe(tags(bh));
      expect(hrefs(h), v).toBe(hrefs(bh));
      expect(mdLinks(m), v).toBe(mdLinks(bm));
      expect(lines(m), v).toBe(lines(bm));
    }
  });
});

describe("given a number of seconds", () => {
  it("then it is said in the largest unit that divides it, singular for one", () => {
    expect([86_400, 172_800, 3_600, 5_400, 60, 90, 1].map(duration)).toEqual(["1 day", "2 days", "1 hour", "90 minutes", "1 minute", "90 seconds", "1 second"]);
  });
});
