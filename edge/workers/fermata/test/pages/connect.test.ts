// FER-0026 (D-464): the one screen that connects an app of the Owner's, as
// markup and words. Each sentence is fixed text here, because the Owner
// decides by it. What each request gets is connects.test.ts's.
import { describe, expect, it } from "vitest";
import { clientIdentity } from "../../src/domain/oauth/client_identity.ts";
import { type ConnectPage, renderConnect } from "../../src/domain/pages/connect.ts";
import { connectWords } from "../../src/domain/pages/connect_words.ts";

const AGENTS = ["fugue:read", "fugue:read_private", "fugue:write", "repertoire:propose", "repertoire:read", "repertoire:shelf", "tonic:read"];
const APP = "<strong>Claude</strong>";
const shell = {
  siteName: "Example Site",
  assets: { tokens: { href: "/a/tokens.css", integrity: "sha384-a" }, site: { href: "/a/overture.css", integrity: "sha384-b" }, accent: { href: "/a/accent.js", integrity: "sha384-c" } },
};
const screen = (over: Partial<ConnectPage> = {}, host = "claude.ai") =>
  renderConnect({ ...shell, clientLabel: "Claude", redirectHost: host, identity: clientIdentity("Xy12AbCd34", host), kind: "agents", scopes: AGENTS, action: "/oauth/link/abc", ...over });

describe("what the screen says an app can do", () => {
  it("then the agents' set is one sentence, which speaks of every Scope in it, and a second that the app shows the blog's question, never that the Owner is sure to be asked", () => {
    expect(connectWords("agents", "Claude", AGENTS)).toBe(
      `${APP} and your agents can read your profile, blog and Lessons, write drafts for your blog, keep notes, and propose Lessons. Your blog asks before anything goes public, and ${APP} shows you the question.`,
    );
  });

  it("then a set with a Scope its sentence doesn't speak of is said in phrases instead", () => {
    expect(connectWords("agents", "Claude", [...AGENTS, "tonic:write"])).toBe(`${APP} can read your blog's drafts and what readers send you; keep notes; propose Lessons; change your profile without asking you first; and write on your blog, and publish there once ${APP} says you agreed. Connect only apps you trust.`);
  });

  it("then Private Scopes an app asked for are one phrase each, set apart by semicolons where a phrase has a comma of its own", () => {
    expect(connectWords("private", "Laptop", ["tonic:read", "tonic:write"])).toBe("<strong>Laptop</strong> can change your profile without asking you first. Connect only apps you trust.");
    expect(connectWords("private", "Laptop", ["repertoire:shelf", "repertoire:propose"])).toBe("<strong>Laptop</strong> can keep notes and propose Lessons. Connect only apps you trust.");
    expect(connectWords("private", "Laptop", ["fugue:write", "repertoire:curate"])).toBe(
      "<strong>Laptop</strong> can read and publish your Lessons, and take them down without asking you first; and write on your blog, and publish there once <strong>Laptop</strong> says you agreed. Connect only apps you trust.",
    );
  });

  it("security: then what a Scope does without asking is said: Lessons taken down, senders blocked", () => {
    expect(connectWords("private", "Laptop", ["repertoire:curate"])).toBe("<strong>Laptop</strong> can read and publish your Lessons, and take them down without asking you first. Connect only apps you trust.");
    expect(connectWords("private", "Laptop", ["antiphon:write"])).toBe(
      "<strong>Laptop</strong> can sort the messages people send you, block who sent them, and change your contact form's public words, all without asking you first. Connect only apps you trust.",
    );
  });

  it("then Public Scopes only are what any visitor's app gets", () => {
    expect(connectWords("plain", "Laptop", ["tonic:read"])).toBe("<strong>Laptop</strong> can use what any visitor's app can use here. It can't see or change anything private.");
  });

  it("security: an app's name inside a sentence is marked as its own, escaped, and cut", () => {
    expect(connectWords("plain", "<b>x</b>", [])).toContain("<strong>&lt;b&gt;x&lt;/b&gt;</strong> can");
    expect(connectWords("plain", "😀".repeat(41), [])).toContain(`<strong>${"😀".repeat(40)}…</strong> can`);
    expect(connectWords("plain", "y".repeat(40), [])).toContain(`<strong>${"y".repeat(40)}</strong> can`);
  });
});

describe("given the Owner's screen, when it renders", () => {
  it("then it shows the app, where it returns to, the sentence, the code, Connect and Cancel, with no question and no Scope", () => {
    const page = screen();
    const at = ['<h2 id="client">Claude</h2>', "nobody has checked it", "<p>It returns to <strong>claude.ai</strong>.</p>", "and your agents can", "Choose Cancel", '<form method="post" action="/oauth/link/abc"', 'name="page" value="agents"', '<label for="code">', 'value="approve">Connect</button>', 'value="deny">Cancel</button>'].map((s) => page.indexOf(s));
    expect(at.every((n) => n > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The one place that holds Scope names is the hidden field that says what this screen showed.
    expect(page).toContain(`<input type="hidden" name="shown" value="${AGENTS.join(" ")}">`);
    expect(page.replace(/<input type="hidden" name="shown"[^>]*>/, "")).not.toMatch(/radio|fieldset|<ul>|[a-z]+:(read|write|shelf|propose)\b/);
    expect(page).not.toContain("error-summary");
  });

  it("then the code is a native, labelled one-time-code field that takes a backup code too", () => {
    const page = screen();
    expect(page).toContain('<label for="code">Code from your authenticator app or a backup code</label>');
    expect(page).toMatch(/<input id="code" name="code" type="text" autocomplete="one-time-code"[^>]*aria-describedby="code-hint">/);
    expect(page).toContain("The 6-digit code from your authenticator app, or one of your backup codes.");
    expect(page).not.toMatch(/inputmode|waits for/);
    expect(page).not.toContain('name="request"');
    const waiting = screen({ waits: 600, request: "ab" });
    expect(waiting).toContain("This request waits for 10 minutes.");
    expect(waiting).toContain('<input type="hidden" name="request" value="ab">');
  });

  it("then Public Scopes only need no code, and the page doesn't speak of one", () => {
    const page = screen({ kind: "plain", scopes: ["tonic:read"] });
    expect(page).toContain('name="page" value="plain"');
    expect(page).toContain('name="shown" value="tonic:read"');
    expect(page).not.toMatch(/name="code"|authenticator/);
  });

  it.each([
    ["code-missing", "Enter a code from your authenticator app, or a backup code"],
    ["refused", "That code didn&#39;t work. Enter the next code from your authenticator app, or a backup code you haven&#39;t used."],
    ["locked", "Too many codes were wrong in the last hour. Nothing was released. Try again later."],
  ] as const)("then %s is named in a summary that takes focus and beside the field, and what was typed is kept, escaped", (problem, words) => {
    const page = screen({ problem, typed: '1"><b>' });
    expect(page).toContain("<title>Error: Connect an app - Example Site</title>");
    expect(page).toMatch(/<div class="error-summary" tabindex="-1" autofocus[^>]*>/);
    expect(page).toContain(`<a href="#code">${words}</a>`);
    expect(page).toContain(`<p class="error" id="code-error" data-error>${words}</p>`);
    expect(page).toContain('value="1&quot;&gt;&lt;b&gt;" aria-describedby="code-hint code-error" aria-invalid="true"');
  });

  it("then a page that changed says so, leads to the app, and marks no field as wrong", () => {
    const page = screen({ problem: "changed" });
    expect(page).toContain('<a href="#client">This page has changed. Check it and answer again.</a>');
    expect(page).not.toContain("aria-invalid");
  });
});
