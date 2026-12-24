// FER-0017 PR 3: the consent page's question, as markup and words (D-449,
// D-123): two native radios in the approved order, neither selected, each
// saying what it gives. And the rule for when there is a question at all.
import { ownerAgentScopes } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { type AgentsOffer, agentsOffer } from "../../src/domain/oauth/agents_offer.ts";
import { clientIdentity } from "../../src/domain/oauth/client_identity.ts";
import { type ConsentPage, renderConsent } from "../../src/domain/pages/pages.ts";
import { identityOf } from "../fixtures/config.ts";

const ALL_LIVE = ["antiphon", "arpeggio", "echo", "fugue", "repertoire", "tonic"];
const AGENTS = ["repertoire:propose", "repertoire:read", "repertoire:shelf"];
const owner = identityOf("staging").ownerSubjectId;
const ownerSubject = { subjectId: owner, kind: "Owner" as const };
const visitor = { subjectId: "FixtureVisitor".padEnd(43, "A"), kind: "Visitor" as const };
const offerFor = (asked: string | undefined, live: readonly string[] = ALL_LIVE) => agentsOffer(ownerSubject, asked, owner, live);

const shell = {
  siteName: "Example Site",
  assets: { tokens: { href: "/a/tokens.css", integrity: "sha384-a" }, site: { href: "/a/overture.css", integrity: "sha384-b" }, accent: { href: "/a/accent.js", integrity: "sha384-c" } },
};
const base = (host = "client.example.test"): ConsentPage => ({ ...shell, clientLabel: "Fixture Client", redirectHost: host, identity: clientIdentity("Xy12AbCd34", host), scopes: ["tonic:read"], action: "/oauth/link/abc" });
/** The page for an app that asked for `asked`, as the shell would model it. */
function asking(asked: string, over: Partial<ConsentPage> = {}, host?: string): string {
  const question = offerFor(asked);
  if (question === null) throw new Error("no question");
  return renderConsent({ ...base(host), scopes: asked.split(" "), question, ...over });
}
/** One answer's part of the page: from its radio to the next one, or to the end of the group. */
const part = (page: string, which: "yes" | "no") => (page.split(`id="agents-${which}"`)[1] ?? "").split(which === "yes" ? 'id="agents-no"' : "</fieldset>")[0] ?? "";

describe("when the page asks the Owner about agents", () => {
  it("then it marks which of the three the app didn't name; no Scope named counts as the Public ones", () => {
    const marks = (o: AgentsOffer | null) => o?.agents.map((a) => a.asked);
    expect(offerFor("repertoire:read")?.agents.map((a) => a.scope)).toEqual(AGENTS);
    expect(marks(offerFor("repertoire:read"))).toEqual([false, true, false]);
    expect(marks(offerFor(undefined))).toEqual([false, true, false]);
    expect(marks(offerFor("tonic:read"))).toEqual([false, false, false]);
    expect(marks(offerFor(`${AGENTS.join(" ")} repertoire:curate`))).toEqual([true, true, true]);
  });

  it("then not for exactly the three, a Visitor, Repertoire not live, or a request that is refused", () => {
    expect(offerFor(AGENTS.join(" "))).toBeNull();
    expect(offerFor(`offline_access ${[...AGENTS].reverse().join(" ")}`)).toBeNull();
    expect(agentsOffer(visitor, "tonic:read", owner, ALL_LIVE)).toBeNull();
    expect(offerFor("tonic:read", ["tonic"])).toBeNull();
    for (const bad of ["fugue:*", "nosuch:thing"]) expect(offerFor(bad), bad).toBeNull();
  });

  it("then it knows whether the wide answer publishes, and whether it goes past the three", () => {
    for (const s of ["antiphon:write", "arpeggio:write", "fugue:write", "repertoire:curate", "tonic:write"]) expect(offerFor(s), s).toMatchObject({ publishes: true, beyond: true });
    expect(offerFor("tonic:read")).toMatchObject({ publishes: false, beyond: true });
    expect(offerFor("repertoire:read repertoire:shelf")).toMatchObject({ publishes: false, beyond: false });
  });
});

describe("given the question, when the consent page renders", () => {
  it("then yes comes first and only me second, in one named group, with no answer selected and nothing required", () => {
    const page = asking("tonic:read");
    expect(page).toContain("<legend>Will any of your agents use this app?</legend>");
    expect(page.indexOf("Yes, even if I use it too</label>")).toBeGreaterThan(-1);
    expect(page.indexOf("No, only me</label>")).toBeGreaterThan(page.indexOf("Yes, even if I use it too</label>"));
    expect(page.match(/<input id="agents-(yes|no)" name="agents" type="radio" value="\1"/g)).toHaveLength(2);
    expect(page).not.toMatch(/\s(checked|required)[\s>=]/);
    expect(page).toContain('<input type="hidden" name="page" value="question">');
    expect(page).toContain("<p>If you approve, you go back to <strong>client.example.test</strong>.</p>");
    expect(page).not.toContain("error-summary");
  });

  it("then yes says what the app gets and marks what it didn't ask for, and that a code follows", () => {
    const yes = part(asking("repertoire:read"), "yes");
    expect(yes).toContain("The app gets these three, whatever it asked for. It can read Lessons, keep notes and propose Lessons. It can't publish.");
    expect(yes).toContain("<li><code>repertoire:propose</code> (not asked for)</li>\n<li><code>repertoire:read</code></li>\n<li><code>repertoire:shelf</code> (not asked for)</li>");
    expect(yes).toContain("After you approve, you'll be asked for a code from your authenticator app.");
    // The words count the set.
    const set = ownerAgentScopes();
    expect(set.ok && set.value).toHaveLength(3);
  });

  it("then only me says who else gets it, and lists what was asked for", () => {
    const no = part(asking("repertoire:read tonic:read"), "no");
    expect(no).toContain("The app gets everything it asked for, and so does anything that uses the app.");
    expect(no).toContain("That includes things your agents don't need.");
    expect(no).toContain("<li><code>repertoire:read</code></li>\n<li><code>tonic:read</code></li>");
    expect(no).not.toContain("It can publish in your name.");
    expect(no).not.toContain("authenticator");
  });

  it("then only me warns when it can publish, says that a code follows for private access, and leaves out what isn't true", () => {
    expect(part(asking("antiphon:write", { ownerCode: true }), "no")).toContain("It can publish in your name.");
    expect(part(asking("antiphon:write", { ownerCode: true }), "no")).toContain("you'll be asked for a code");
    expect(part(asking("repertoire:read"), "no")).not.toContain("things your agents don't need");
  });

  it("then each radio is described by its own words", () => {
    const page = asking("tonic:read");
    for (const which of ["yes", "no"]) {
      expect(page).toContain(`value="${which}" aria-describedby="agents-${which}-words"`);
      expect(page).toContain(`<div id="agents-${which}-words">`);
    }
  });

  it.each([undefined, "no-answer", "changed"] as const)("then the box about this device stays between the question and the buttons (problem: %s)", (problem) => {
    const page = asking("tonic:read", problem === undefined ? {} : { problem }, "127.0.0.1:33418");
    const at = ["<form", "</fieldset>", 'id="device-note"', "Didn't start this?", 'value="approve" aria-describedby="device-note"', 'value="deny"'].map((s) => page.indexOf(s));
    expect(at.every((n) => n > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("then an answer that is missing is named in a summary that takes focus and beside the question", () => {
    const page = asking("tonic:read", { problem: "no-answer" });
    expect(page).toContain("<title>Error: Approve access - Example Site</title>");
    expect(page).toMatch(/<div class="error-summary" tabindex="-1" autofocus[^>]*>/);
    expect(page).toContain('<a href="#agents-yes">Say if any of your agents will use this app</a>');
    expect(page).toContain('<p class="error" id="agents-error" data-error>Say if any of your agents will use this app</p>');
    expect(page).toContain('<fieldset class="field" role="radiogroup" aria-describedby="agents-error" aria-invalid="true">');
  });

  it("then a page that changed says so, and marks no field as wrong", () => {
    const page = asking("tonic:read", { problem: "changed" });
    expect(page).toContain('<a href="#agents-yes">This page has changed. Check it and answer again.</a>');
    expect(page).not.toContain("aria-invalid");
  });

  it("security: then an app's name, host or Scope can't add markup beside the question", () => {
    const evil = `"><script>alert(1)</script>`;
    const question: AgentsOffer = { agents: [{ scope: evil, asked: false }], publishes: true, beyond: true };
    const page = renderConsent({ ...base(), clientLabel: evil, redirectHost: evil, scopes: [evil], question });
    expect(page).not.toContain("<script>alert");
  });
});

describe("given no question, when the consent page renders", () => {
  it("then it is the page it was, and its form says so", () => {
    const page = renderConsent(base());
    expect(page).toContain("and this app can use:</p>\n<ul>\n<li><code>tonic:read</code></li>\n</ul>");
    expect(page).toContain('<input type="hidden" name="page" value="plain">');
    expect(page).not.toMatch(/agents|radio|fieldset/);
  });

  it("then a page that changed sends the person back to what it says about the app", () => {
    expect(renderConsent({ ...base(), problem: "changed" })).toContain('<a href="#client">This page has changed. Check it and answer again.</a>');
  });
});
