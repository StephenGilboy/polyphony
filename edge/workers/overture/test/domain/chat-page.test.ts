// The chat page (OVT-0006 PR 1): what a visitor sees at /chat, from a pure
// page model, with the chat configured and without (acceptance 1, 2, 8, 12
// to 15; D-85, D-122, D-123, D-375).
import { describe, expect, it } from "vitest";
import { chatPage, chatView, sessionLength } from "../../src/domain/chat-page.ts";
import type { ChatConfig } from "../../src/domain/chat/config.ts";
import { refusal } from "../../src/domain/chat/answers.ts";
import { CHAT_MODELS, DEFAULT_MODEL } from "../../src/domain/chat/models.ts";
import type { SiteConfig } from "../../src/domain/config.ts";
import { HTML_ROUTES, pageRegistry } from "../../src/domain/pages.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { FAKE_ASSETS, sampleConfig } from "../fixtures/site.ts";
import { SAMPLE_LIMITS, TEST_SITEKEY } from "../fixtures/chat.ts";

/** A made-up chat config: only what the page reads matters here. */
const chat = (over: Partial<ChatConfig> = {}): ChatConfig =>
  ({ sitekey: TEST_SITEKEY, secret: "x", sessionKey: new Uint8Array(32), sessionSeconds: 1_800, check: { kind: "test-pair" }, limits: { messageChars: SAMPLE_LIMITS.message_chars, historyTurns: SAMPLE_LIMITS.history_turns, historyChars: SAMPLE_LIMITS.history_chars } as ChatConfig["limits"], caps: {}, ...over }) as ChatConfig;

const htmlOf = (site: Partial<SiteConfig> = {}, c: ChatConfig | null = chat(), connectPage = false) => renderPage(chatView(chatPage(sampleConfig(site), c, FAKE_ASSETS, connectPage)));
const textOf = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const attrOf = (h: string, name: string): string => {
  const m = new RegExp(`${name}="([^"]*)"`).exec(h);
  if (m === null) throw new Error(`no ${name}`);
  return (m[1] ?? "").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
};
const selectOf = (h: string) => h.slice(h.indexOf("<select"), h.indexOf("</select>"));

describe("given a visitor opens /chat with the chat configured", () => {
  const html = htmlOf();

  it("then they see the question box, the model picker with the default selected, a line saying nothing typed is stored, and a link to connect their own agent (acceptance 1)", () => {
    // D-123: a required control says so in words (FU-769's a11y run).
    expect(html).toMatch(/<label for="chat-question">Your question \(required\)<\/label>/);
    expect(html).toMatch(/<textarea id="chat-question" name="message"/);
    expect(html).toMatch(/<label for="chat-model">Model<\/label>/);
    expect(selectOf(html)).toMatch(new RegExp(`<option value="${DEFAULT_MODEL}" selected>`));
    expect(selectOf(html).match(/ selected/g)).toHaveLength(1);
    expect(textOf(html)).toContain("Nothing you type is stored.");
    expect(html).toMatch(/<a href="\/">Connect your own agent<\/a>/);
  });

  it("then the question box tells a screen reader where the answers are, since they come before it (FU-830)", () => {
    const box = /<textarea id="chat-question"[^>]*>/.exec(html)?.[0] ?? "";
    const note = /<p class="visually-hidden" id="chat-question-note">([^<]*)<\/p>/.exec(html)?.[1];
    expect(box).toContain('aria-describedby="chat-question-note"');
    expect(note).toBe("Answers appear above this box. Go to the previous heading to read them.");
    // The words hold only while the turns do come before the box.
    expect(html.indexOf('id="chat-turns"')).toBeGreaterThan(0);
    expect(html.indexOf('id="chat-turns"')).toBeLessThan(html.indexOf('id="chat-question"'));
  });

  it("then the picker lists the callable models under 'Runs here' and the others disabled, each saying in text to connect your own agent, with the connect link under the picker (acceptance 2, D-85)", () => {
    const select = selectOf(html);
    const runs = select.slice(select.indexOf('<optgroup label="Runs here">'), select.indexOf("</optgroup>"));
    for (const m of CHAT_MODELS.filter((m) => m.callable)) expect(runs).toContain(`value="${m.id}"`);
    const other = select.slice(select.indexOf('<optgroup label="Other providers'));
    for (const m of CHAT_MODELS.filter((m) => !m.callable)) {
      if (m.callable) continue;
      expect(other).toContain(`<option disabled>${m.label} (${m.provider}): connect your own agent to use this model</option>`);
    }
    expect(runs).not.toContain("disabled");
    const after = html.slice(html.indexOf("</select>"), html.indexOf("</select>") + 400);
    expect(after).toMatch(/Connect your own agent<\/a>/);
  });

  it("then the connect link goes to /connect once it exists, and to the home page until then (acceptance 2)", () => {
    expect(htmlOf({}, chat(), true)).toMatch(/<a href="\/connect">Connect your own agent<\/a>/);
    expect(htmlOf({}, chat(), true)).not.toMatch(/<a href="\/">Connect your own agent/);
  });

  it("then the conversation starts empty, saying so (acceptance 14)", () => {
    expect(textOf(html)).toContain("No questions yet. Ask one below.");
    expect(html).toMatch(/<ol class="turns" id="chat-turns"><\/ol>/);
  });

  it("then the note says how long a chat session lasts, from the chat config, before any question (acceptance 12, D-123)", () => {
    expect(textOf(html)).toContain("A chat session lasts 30 minutes.");
    expect(textOf(htmlOf({}, chat({ sessionSeconds: 7_200 })))).toContain("A chat session lasts 2 hours.");
    expect(textOf(htmlOf({}, chat({ sessionSeconds: 3_600 })))).toContain("A chat session lasts 1 hour.");
    expect(html.indexOf("A chat session lasts")).toBeLessThan(html.indexOf("</main>"));
  });

  it("then the form is hidden until the page's script shows it, and without JavaScript the page says the chat needs it and links to connecting an agent (acceptance 8)", () => {
    expect(html).toMatch(/<form class="ask" id="chat-form" hidden>/);
    const noscript = html.slice(html.indexOf("<noscript>"), html.indexOf("</noscript>"));
    expect(textOf(noscript)).toBe("The chat needs JavaScript. Connect your own agent instead.");
    expect(noscript).toMatch(/<a href="\/">Connect your own agent<\/a>/);
  });

  it("then one polite status region and one assertive alert region are ready for the conversation (D-122, D-123)", () => {
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toMatch(/<p class="status" id="chat-status" role="status"><\/p>/);
    expect(html).toMatch(/<p class="alert" id="chat-alert" role="alert"><\/p>/);
  });

  it("then the page carries the sitekey, the models, the question limit, the link places and the Tool phrases as data, nothing secret", () => {
    expect(attrOf(html, "data-sitekey")).toBe(TEST_SITEKEY);
    expect(attrOf(html, "data-message-chars")).toBe(String(SAMPLE_LIMITS.message_chars));
    // The history limits, so the page sends only what the service keeps (code review round 1 of PR 3, finding 1).
    expect(attrOf(html, "data-history-turns")).toBe(String(SAMPLE_LIMITS.history_turns));
    expect(attrOf(html, "data-history-chars")).toBe(String(SAMPLE_LIMITS.history_chars));
    expect(JSON.parse(attrOf(html, "data-models"))).toEqual(CHAT_MODELS.filter((m) => m.callable).map((m) => ({ id: m.id, label: m.label })));
    expect(JSON.parse(attrOf(html, "data-link-places"))).toContainEqual({ origin: "https://example.com", prefix: null });
    expect(JSON.parse(attrOf(html, "data-tool-phrases"))["tonic.profile"]).toBe("Looked up Example Owner's profile");
    expect(html).not.toContain("session-key");
  });

  it("security: then a config value holding quotes, angle brackets and ampersands comes back unchanged through the data attributes", () => {
    const owner = `Owner "Q" <b>&amp; 'x'`;
    const h = htmlOf({ ownerName: owner, links: [{ label: "L", href: `https://example.org/a?b="<&>'` }] });
    expect(JSON.parse(attrOf(h, "data-tool-phrases"))["tonic.profile"]).toBe(`Looked up ${owner}'s profile`);
    expect(attrOf(h, "data-fill")).toBe(`What is ${owner} working on right now?`);
    expect(JSON.parse(attrOf(h, "data-link-places"))).toContainEqual({ origin: "https://example.org", prefix: "/a" });
    expect(h).not.toContain("<b>");
  });

  it("then the example questions, about the Owner by name, are there to fill the box, hidden until the script runs", () => {
    const ex = html.slice(html.indexOf('id="chat-examples"'), html.indexOf("</ul>", html.indexOf('id="chat-examples"')));
    expect(html).toMatch(/<div class="examples" id="chat-examples" hidden>/);
    expect([...ex.matchAll(/data-fill="([^"]*)"/g)].map((m) => textOf(m[1] ?? ""))).toEqual([
      "What is Example Owner working on right now?",
      "What projects has Example Owner built?",
      "What are Example Owner's strongest technical skills?",
      "Summarize Example Owner's work history.",
      "How can I get in touch with Example Owner?",
    ]);
  });

  it("then it is a page of the site: the shell's assets, the header, one h1, and the footer's links", () => {
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(textOf(html)).toContain("Ask about Example Owner");
    expect(html).toContain('<p class="site-name">Example Site</p>');
    expect(html).toContain('href="/privacy"');
  });
});

describe("given the chat is not configured", () => {
  const html = htmlOf({}, null);

  it("then /chat says the chat isn't available right now and links to connecting an agent, with no question box (acceptance 13)", () => {
    expect(textOf(html)).toContain("The chat isn't available right now.");
    expect(html).toMatch(/<a href="\/">Connect your own agent<\/a>/);
    expect(html).not.toMatch(/<textarea|<select|<form|data-sitekey/);
  });
});

describe("given a session's length in seconds", () => {
  it("then it is said in whole minutes, hours or days, the largest unit that fits", () => {
    expect(sessionLength(60)).toBe("A chat session lasts 1 minute.");
    expect(sessionLength(1_800)).toBe("A chat session lasts 30 minutes.");
    expect(sessionLength(5_400)).toBe("A chat session lasts 90 minutes.");
    expect(sessionLength(86_400)).toBe("A chat session lasts 1 day.");
  });
});

describe("given the page registry", () => {
  it("then /chat is registered and served as HTML", () => {
    expect(pageRegistry.map((p) => p.path)).toContain("/chat");
    expect(HTML_ROUTES).toContain("/chat");
  });
});

describe("given the chat page's scripts (OVT-0006 PR 3)", () => {
  it("then with the chat configured the page loads chat.js as a module with its SRI and Turnstile's script with explicit rendering, async and without SRI", () => {
    const html = htmlOf();
    expect(html).toContain(`<script type="module" src="${FAKE_ASSETS.chat.href}" integrity="${FAKE_ASSETS.chat.integrity}"></script>`);
    expect(html).toContain('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" async defer></script>');
    expect(html.match(/<script/g)).toHaveLength(4);
  });

  it("then without chat config neither script loads", () => {
    const html = htmlOf({}, null);
    expect(html).not.toContain("chat.js");
    expect(html).not.toContain("challenges.cloudflare.com");
  });

  it("then the page carries the service's own refusal messages for the checks it makes before sending, so both say the same words (D-123)", () => {
    for (const connectPage of [false, true]) {
      const r = JSON.parse(attrOf(htmlOf({}, chat(), connectPage), "data-refusals")) as Record<string, string>;
      expect(Object.keys(r).sort()).toEqual(["failed", "human", "model", "too_long"]);
      for (const code of ["failed", "human", "model", "too_long"] as const) expect(r[code]).toBe(refusal(code, connectPage).body.message);
    }
  });
});
