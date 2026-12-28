// The testkit's fixture "Worker" (plan step 7): a registry, sample models,
// an HTML route list, a headers module copying D-86's CSP, a static assets
// folder and D-88's accent set. One clean site, and one site per defect,
// each with the exact findings the self-test expects of it.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ChatCase, FormCase, RegistryEntry, Site } from "../src/browser/site.ts";
import {
  CHAT_PARAGRAPHS,
  CHAT_TOOL,
  CLEAN_BODY,
  chatMarkup,
  chatScript,
  HUMAN_STUB,
  humanStubScript,
  chatStream,
  formMarkup,
  formScript,
  refusedFields,
  renderBare,
  renderPage,
  renderView,
  trapScript,
  lateScrollScript,
  type AssetIntegrity,
  type ChatMode,
  type FixturePage,
  type FixtureView,
  type FormDefect,
} from "./pages.ts";

const sri = (file: string) => `sha384-${createHash("sha384").update(readFileSync(new URL(`./assets/${file}`, import.meta.url))).digest("base64")}`;
const assets: AssetIntegrity = { tokens: sri("tokens.css"), site: sri("site.css"), accent: sri("accent.js"), trap: sri("trap.js"), lateScroll: sri("late-scroll.js"), form: sri("form.js"), chat: sri("chat.js") };

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
].join("; ");

/** D-86's headers module, as the fixtures' Worker would export it. */
export const fixtureHeaders: Readonly<Record<string, string>> = {
  "content-security-policy": CSP,
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

const base = {
  htmlRoutes: ["/"],
  headers: fixtureHeaders,
  assetsDir: fileURLToPath(new URL("./assets/", import.meta.url)),
  accents: ["indigo", "blue", "sky", "violet", "orange"],
  accentStorageKey: "fixture-accent",
  forms: [] as readonly FormCase[],
  chats: [] as readonly ChatCase[],
} as const;

const page = (path: string, title: string): RegistryEntry => ({ path, kind: "page", title, render: renderPage });

/** A one-page site whose page is the clean page with its body replaced. */
function onePage(model: Partial<FixturePage> & Pick<FixturePage, "body">, extra: Partial<Site> = {}): Site {
  const full: FixturePage = { assets, title: "Fixture page - Fixture", heading: "Fixture page", ...model };
  return { ...base, registry: [page("/", full.title)], samples: { "/": [full] }, ...extra };
}

// ------------------------------------------- forms and chats (ACC-0002)

interface FormPageOptions {
  readonly title?: string;
  readonly heading?: string;
  /** false: no form.js, so the server answers every submit, with JavaScript on too (D-123). */
  readonly script?: boolean;
}

const formPage = (defect: FormDefect, action: string, o: FormPageOptions = {}): FixturePage => ({
  assets,
  title: o.title ?? "Contact form - Fixture",
  heading: o.heading ?? "Contact form",
  body: formMarkup(defect, null, action),
  ...(o.script === false ? {} : { head: formScript(assets) }),
});

/** The fixture Worker's pure validate-and-render: the form page again, with the summary, messages and values. */
const respondWith =
  (defect: FormDefect, o: FormPageOptions) =>
  (path: string, body: URLSearchParams): string =>
    renderPage({ ...formPage(defect, path, o), body: formMarkup(defect, { email: body.get("email") ?? "", code: body.get("code") ?? "", failed: refusedFields(body) }, path) });

const formCase = (path: string, defect: FormDefect, o: FormPageOptions = {}): FormCase => ({
  path,
  form: "form[data-fixture-form]",
  invalid: { email: "not-an-address", code: "12" },
  respond: respondWith(defect, o),
});

const PLAIN_FORM = { title: "Contact form without script - Fixture", heading: "Contact form without script", script: false } as const;

const chatPage = (mode: ChatMode, title: string, heading: string, endpoint?: string, session?: string): FixturePage => ({
  assets,
  title,
  heading,
  body: chatMarkup(mode, endpoint, session),
  head: chatScript(assets) + (session ? humanStubScript : ""),
});

/** The session endpoint: a session only for the stub's token, with a cookie, as a Worker's session handler answers. */
const SESSION_ENDPOINT = { path: "/chat-session/start", type: "json", cookie: "fixture_session=1; Path=/; Secure; HttpOnly; SameSite=Strict", respond: (body: string) => JSON.stringify({ ok: (JSON.parse(body) as { token?: unknown }).token === "fixture-token" }) } as const;

const chatCase = (path: string, endpoint?: string): ChatCase => ({
  path,
  input: "#question",
  prompt: "What does the fixture do?",
  ...(endpoint ? { endpoints: [{ path: endpoint, type: "stream", respond: () => chatStream() }] } : {}),
  expect: { tools: [CHAT_TOOL], paragraphs: CHAT_PARAGRAPHS },
});

export const cleanSite: Site = {
  ...base,
  name: "clean",
  htmlRoutes: ["/", "/view", "/form", "/form-plain", "/chat", "/chat-burst", "/chat-session"],
  registry: [
    page("/", "Clean page - Fixture"),
    { path: "/view", kind: "view", title: "Clean view - Fixture", render: renderView },
    page("/form", "Contact form - Fixture"),
    page("/form-plain", PLAIN_FORM.title),
    page("/chat", "Ask the fixture - Fixture"),
    page("/chat-burst", "Ask in one burst - Fixture"),
    page("/chat-session", "Ask after a check - Fixture"),
  ],
  samples: {
    "/": [{ assets, title: "Clean page - Fixture", heading: "Clean page", body: CLEAN_BODY } satisfies FixturePage],
    "/view": [{ assets, title: "Clean view - Fixture", heading: "Clean view" } satisfies FixtureView],
    "/form": [formPage("", "/form")],
    "/form-plain": [formPage("", "/form-plain", PLAIN_FORM)],
    "/chat": [chatPage("clean", "Ask the fixture - Fixture", "Ask the fixture")],
    "/chat-burst": [chatPage("clean", "Ask in one burst - Fixture", "Ask in one burst", "/chat-burst/answer")],
    "/chat-session": [chatPage("clean", "Ask after a check - Fixture", "Ask after a check", "/chat-session/answer", SESSION_ENDPOINT.path)],
  },
  // /form answers on the page with form.js; /form-plain has no script, so the server answers with JavaScript on as well.
  forms: [formCase("/form", ""), formCase("/form-plain", "", PLAIN_FORM)],
  chats: [chatCase("/chat"), chatCase("/chat-burst", "/chat-burst/answer"), { ...chatCase("/chat-session", "/chat-session/answer"), send: 'form.ask button[type="submit"]', endpoints: [SESSION_ENDPOINT, { path: "/chat-session/answer", type: "stream", respond: () => chatStream() }] }],
  stubs: { "/__site/human.js": HUMAN_STUB },
};

/** A one-page site holding the form with one defect; `action` other than "/" posts where no form case answers. */
function formSite(defect: FormDefect, action = "/"): Site {
  return { ...base, registry: [page("/", "Contact form - Fixture")], samples: { "/": [formPage(defect, action)] }, forms: [formCase("/", defect)] };
}

/** A one-page site holding the chat with one defect. */
function chatSite(mode: ChatMode): Site {
  return { ...base, registry: [page("/", "Ask the fixture - Fixture")], samples: { "/": [chatPage(mode, "Ask the fixture - Fixture", "Ask the fixture")] }, chats: [chatCase("/")] };
}

/** A page with two visually hidden phrases side by side: their text spills past each 1 px box onto the other's, but neither is ever seen. */
export const hiddenTextSite: Site = onePage({
  body: '<p>Opened<span class="visually-hidden"> in a new tab, which a screen reader says</span><span class="visually-hidden"> and a second hidden phrase beside it</span>.</p>\n<p>The next paragraph.</p>',
});

/**
 * A clean page whose second button sits below the fold and is scrolled
 * into view only after the Tab that focuses it has returned, as WebKit
 * does; the walk must find nothing (nightly runs 49205022978, 50644486003, 50961600301).
 */
export const lateScrollSite: Site = onePage({
  head: lateScrollScript(assets),
  body: [
    '<p><button class="button" id="before" type="button">Before</button></p>',
    ...Array.from({ length: 30 }, (_, i) => `<p>Paragraph ${i + 1} between the two buttons.</p>`),
    '<p><button class="button" id="late" type="button">Scrolled in late</button></p>',
    ...Array.from({ length: 10 }, (_, i) => `<p>Paragraph ${i + 31} after the buttons.</p>`),
  ].join("\n"),
});

/** A page whose name holds two-digit numbers, for the exact ARIA snapshot comparison. */
export const numbersSite: Site = {
  ...base,
  name: "numbers",
  registry: [page("/", "Step 12 of 20 - Fixture")],
  samples: { "/": [{ assets, title: "Step 12 of 20 - Fixture", heading: "Step 12 of 20", body: '<p>Twelve of twenty steps are done.</p>\n<p><button class="button" id="next" type="button">Next step</button></p>' } satisfies FixturePage] },
};

export interface SoundDefect {
  readonly name: string;
  readonly site: Site;
  /** The one check this fixture exercises: the form audit and paste check, the error flow, or the chat. */
  readonly run: "audit" | "flow" | "chat";
  /** findingKey of each finding; for "flow", followed by " (with JavaScript)" or " (without JavaScript)", the path that found it. */
  readonly expect: readonly string[];
}

const SUMMARY = "form[data-fixture-form]";
const withJs = (keys: readonly string[]) => keys.map((k) => `${k} (with JavaScript)`);
const withoutJs = (keys: readonly string[]) => keys.map((k) => `${k} (without JavaScript)`);
const bothPaths = (keys: readonly string[]) => [...withJs(keys), ...withoutJs(keys)];

/** A page that asks a chat endpoint for something with GET (an image here; an EventSource would do the same). */
const getsEndpoint: Site = {
  ...onePage({ body: '<p><img src="/ask/answer" alt="" width="1" height="1"></p>' }),
  chats: [{ path: "/", input: "#question", prompt: "What does the fixture do?", endpoints: [{ path: "/ask/answer", type: "stream", respond: () => chatStream() }], expect: { tools: [CHAT_TOOL], paragraphs: CHAT_PARAGRAPHS } }],
};

/** One defect each, run through only the check it tests (the full matrix runs on the clean site). */
export const soundDefects: readonly SoundDefect[] = [
  { name: "no label", site: formSite("no-label"), run: "audit", expect: ["form:label on / at #email", "form:required-text on / at #email"] },
  { name: "radio group without a fieldset", site: formSite("no-fieldset"), run: "audit", expect: ["form:group on / at reply"] },
  { name: "disabled submit", site: formSite("disabled-submit"), run: "audit", expect: ["form:disabled-submit on / at button.button"] },
  { name: "paste blocked", site: formSite("block-paste"), run: "audit", expect: ["form:paste-blocked on / at #code"] },
  { name: "paste blocked on beforeinput", site: formSite("block-beforeinput"), run: "audit", expect: ["form:paste-blocked on / at #code"] },
  // Nothing is cancelled, but a script empties the field when text arrives without a key press.
  { name: "pasted text thrown away", site: formSite("refuse-paste"), run: "audit", expect: ["form:paste-refused on / at #code"] },
  {
    name: "hints not tied by aria-describedby",
    site: formSite("describedby"),
    run: "audit",
    // The email's aria-describedby names an id that doesn't exist; nothing names the code's hint.
    expect: ["form:describedby on / at #email", "form:describedby on / at #code-hint"],
  },
  {
    name: "autocomplete not valid",
    site: onePage({
      body: '<p><label for="mail">Email (required)</label> <input class="input" id="mail" type="email" autocomplete="emailaddress" required></p>\n<p><label for="pw">Password (required)</label> <input class="input" id="pw" type="password" autocomplete="OFF" required></p>',
    }),
    run: "audit",
    // A token the autofill grammar doesn't know, and a password field that turns autofill off (in
    // capitals, which the check must catch too; lower case would also trip the no-rule-off guard).
    expect: ["form:autocomplete on / at #mail", "form:autocomplete on / at #pw"],
  },
  { name: "chat endpoint asked with GET", site: getsEndpoint, run: "audit", expect: ["network:unexpected-get on / at /ask/answer"] },
  {
    name: "error only in colour",
    site: formSite("colour-only"),
    run: "flow",
    // A red border and nothing else, on both paths: no summary, no aria-invalid, no message.
    expect: bothPaths([
      "form:invalid on / at #email",
      "form:invalid on / at #code",
      "form:message on / at #email",
      "form:message on / at #code",
      "form:summary-link on / at #email",
      "form:summary-link on / at #code",
      `form:summary-focus on / at ${SUMMARY}`,
      `form:summary-spoken on / at ${SUMMARY}`,
    ]),
  },
  {
    name: "focus not moved to the summary",
    site: formSite("no-focus"),
    run: "flow",
    // With JavaScript, nothing is spoken after submit either, since focus never arrives; without
    // it, the reader starts on the answer and hears the summary when it is reached.
    expect: [...withJs([`form:summary-focus on / at ${SUMMARY}`, `form:summary-spoken on / at ${SUMMARY}`]), ...withoutJs([`form:summary-focus on / at ${SUMMARY}`])],
  },
  {
    name: "focus put back in the last field on the first refused submit only",
    site: formSite("focus-back"),
    run: "flow",
    // The page got the first click, so the check must not click again and judge the second answer (FU-1068).
    expect: withJs([`form:summary-focus on / at ${SUMMARY}`, `form:summary-spoken on / at ${SUMMARY}`]),
  },
  { name: "typed text lost", site: formSite("lose-input"), run: "flow", expect: bothPaths(["form:lost-input on / at #email", "form:lost-input on / at #code"]) },
  {
    name: "summary only in noscript",
    site: formSite("noscript"),
    run: "flow",
    // form.js shows the summary normally. Without JavaScript it shows; a reader running with JavaScript never hears it.
    expect: withoutJs([`form:noscript-unheard on / at ${SUMMARY}`, `form:summary-spoken on / at ${SUMMARY}`]),
  },
  {
    name: "form posting where no form case answers",
    site: formSite("", "/elsewhere"),
    run: "flow",
    // form.js answers on the page, so only the server's path posts, to a path the Worker doesn't answer.
    expect: withoutJs(["network:unexpected-post on / at /elsewhere", `form:not-handled on / at ${SUMMARY}`]),
  },
  {
    name: "chat announcing every token in a second live region",
    site: chatSite("every-token"), run: "chat",
    // The chatter's last token completes each paragraph, so each is heard twice as well.
    expect: ["chat:too-often on / at #chatter", "chat:partial on / at #chatter", "chat:paragraph on / at The fixture answers in two short paragraphs.", "chat:paragraph on / at This is the second one, and it is complete."],
  },
  { name: "chat announcing a partial paragraph", site: chatSite("partial"), run: "chat", expect: ["chat:partial on / at #status"] },
  {
    name: "chat whose answer article is a live region",
    site: chatSite("live-article"),
    run: "chat",
    // Not busy, and a live region: it speaks each growing paragraph, the last time whole.
    expect: ["chat:busy on / at article", "chat:busy on / at (no busy article)", "chat:partial on / at #turns > article:nth-of-type(2)", "chat:too-often on / at #turns > article:nth-of-type(2)", "chat:paragraph on / at The fixture answers in two short paragraphs.", "chat:paragraph on / at This is the second one, and it is complete."],
  },
  // Sounds right, but sending takes focus out of the question box.
  { name: "chat moving focus away", site: chatSite("blur"), run: "chat", expect: ["chat:focus-moved on / at #question"] },
];

/** The field's focus stop, for the stability test. */
export const fieldSite: Site = cleanSite;

export interface DefectFixture {
  readonly name: string;
  readonly site: Site;
  /** Every finding (`check:rule on <page> at <selector>`, findingKey) the run must yield, and nothing else. */
  readonly expect: readonly string[];
}

export const defectSites: readonly DefectFixture[] = [
  {
    name: "missing label",
    site: onePage({ body: '<p><input class="input" id="q" type="text"></p>' }),
    // The form audit names it too (ACC-0002).
    expect: ["axe:label on / at #q", "form:label on / at #q"],
  },
  {
    name: "low contrast",
    site: onePage({ body: '<p class="faint">Hard to read.</p>' }),
    expect: ["axe:color-contrast on / at .faint"],
  },
  {
    name: "focus trap",
    site: onePage({
      head: trapScript(assets),
      body: '<p><button class="button" id="trap" type="button">Stuck</button></p>\n<p><a class="nav" href="/">After the trap</a></p>',
    }),
    expect: ["walk:focus-trap on / at #trap"],
  },
  {
    name: "hidden focus ring",
    site: onePage({ body: '<p><button class="button nofocus" id="no-ring" type="button">No ring</button></p>' }),
    expect: ["focus:focus-not-visible on / at #no-ring"],
  },
  {
    name: "sticky header covering focus",
    site: onePage({ body: '<div class="cover"></div>\n<p><a class="nav" id="under" href="/">Under the cover</a></p>' }),
    expect: ["walk:focus-obscured on / at #under"],
  },
  {
    name: "small target",
    site: onePage({ body: '<p><button class="small" id="close" type="button" aria-label="Close">x</button></p>' }),
    expect: ["targets:target-size on / at #close"],
  },
  {
    name: "small target Tab does not reach",
    // tabindex="-1" keeps it out of the walk; a pointer can still hit it, so it is measured where it stands.
    site: onePage({ body: '<p><button class="small" id="no-tab" type="button" tabindex="-1" aria-label="Close">x</button></p>' }),
    expect: ["targets:target-size on / at #no-tab"],
  },
  {
    name: "animation under reduced motion",
    site: onePage({ body: '<p><span class="spin">Spinning</span></p>' }),
    expect: ["motion:animation on / at span.spin"],
  },
  {
    name: "clipped text under text spacing",
    site: onePage({ body: '<p class="clip">Fits until spaced.</p>' }),
    expect: ["text:clipped-text on / at p.clip"],
  },
  {
    name: "unregistered page served",
    // The Worker serves /hidden as HTML, the registry doesn't list it, and nothing links to it.
    site: onePage({ body: "<p>Nothing links anywhere else.</p>" }, { htmlRoutes: ["/", "/hidden"] }),
    expect: ["registry:unregistered-page on (site) at /hidden"],
  },
  {
    name: "link to an unregistered page",
    // The page links to /hidden, which is neither registered nor routed.
    site: onePage({ body: '<p>See the <a href="/hidden">hidden page</a> too.</p>' }),
    expect: ["registry:unregistered-page on / at /hidden"],
  },
  {
    name: "unrouted entry",
    // The registry lists /extra, a clean page, but the Worker serves no such route.
    site: {
      ...base,
      htmlRoutes: ["/"],
      registry: [page("/", "Fixture page - Fixture"), page("/extra", "Extra page - Fixture")],
      samples: {
        "/": [{ assets, title: "Fixture page - Fixture", heading: "Fixture page", body: "<p>One.</p>" } satisfies FixturePage],
        "/extra": [{ assets, title: "Extra page - Fixture", heading: "Extra page", body: "<p>Two.</p>" } satisfies FixturePage],
      },
    },
    expect: ["registry:unrouted-entry on /extra at /extra"],
  },
  {
    name: "title not naming the page",
    site: onePage({ title: "Welcome - Fixture", heading: "Fixture page", body: "<p>The title names something else.</p>" }),
    expect: ["registry:title-names-page on / at title"],
  },
  {
    name: "view without lang",
    site: {
      ...base,
      htmlRoutes: ["/", "/view"],
      registry: [page("/", "Fixture page - Fixture"), { path: "/view", kind: "view", title: "Fixture view - Fixture", render: renderView }],
      samples: {
        "/": [{ assets, title: "Fixture page - Fixture", heading: "Fixture page", body: "<p>One.</p>" } satisfies FixturePage],
        "/view": [{ assets, title: "Fixture view - Fixture", heading: "Fixture view", lang: false } satisfies FixtureView],
      },
    },
    // axe's html-has-lang names it too.
    expect: ["registry:missing-lang on /view at html", "axe:html-has-lang on /view at html"],
  },
  {
    name: "positive tabindex",
    site: onePage({ body: '<p><button class="button" id="first" type="button" tabindex="1">First</button></p>' }),
    // axe's best-practice tabindex rule names it too, on pages.
    expect: ["walk:positive-tabindex on / at #first", "axe:tabindex on / at #first"],
  },
  {
    name: "sideways scroll at 320",
    site: onePage({ body: '<p class="wide">A paragraph set wider than a phone.</p>' }),
    expect: ["reflow:sideways-scroll on / at html"],
  },
  {
    name: "no skip link",
    site: onePage({ body: "<p>Nothing to skip to.</p>", skipLink: false }),
    expect: ["walk:no-skip-link on / at #nav-home"],
  },
  {
    name: "duplicate title",
    site: {
      ...base,
      htmlRoutes: ["/", "/again"],
      registry: [page("/", "Fixture"), page("/again", "Fixture")],
      samples: {
        "/": [{ assets, title: "Fixture", heading: "Fixture", body: "<p>One.</p>" } satisfies FixturePage],
        "/again": [{ assets, title: "Fixture", heading: "Fixture", body: "<p>Two.</p>" } satisfies FixturePage],
      },
    },
    expect: ["registry:duplicate-title on /#0, /again#0 at title"],
  },
  {
    name: "outside request",
    // The CSP alone would stop this image; the fixture's headers allow its
    // origin so the router's own refusal is what is tested (security 2).
    site: onePage(
      { body: '<p><img src="https://outside.example/pixel.png" alt="A pixel" width="1" height="1"></p>' },
      { headers: { ...fixtureHeaders, "content-security-policy": CSP.replace("img-src 'self'", "img-src 'self' https://outside.example") } },
    ),
    expect: ["network:outside-request on / at https://outside.example"],
  },
];

// ------------------------------------------ real screen readers (ACC-0003)

export type HeardBy = "voiceover" | "nvda" | "virtual";

/** A stop a walk expects, written by hand (the walks read them from the tree otherwise). */
export interface HandStop {
  readonly role: string;
  readonly level?: number;
  readonly name: string;
}

export interface ReaderDefect {
  /** The site's name in result keys and transcript files. */
  readonly name: string;
  readonly site: Site;
  readonly scenario: "chat" | "form" | "walks";
  /** /expect-mismatch only: the stops its walks are held to, deliberately not the page's. */
  readonly stops?: { readonly headings: readonly HandStop[]; readonly landmarks: readonly HandStop[] };
  /** Per reader, each finding it must give: a findingKey, or a finding name (`sr:rule`) where the selector varies. */
  readonly must: Readonly<Record<HeardBy, readonly string[]>>;
  /** Finding names a real reader may also give here, and nothing else (a polite queue under load). */
  readonly may: readonly string[];
}

const [P1] = CHAT_PARAGRAPHS;
const all = (keys: readonly string[]): Record<HeardBy, readonly string[]> => ({ voiceover: keys, nvda: keys, virtual: keys });
const named = (name: string, site: Site): Site => ({ ...site, name });

/** Five fixtures that prove the screen reader checks bite on real speech (plan Approach 12). */
export const readerDefects: readonly ReaderDefect[] = [
  {
    // Every token goes into a second status region (aria-atomic by role), so each announcement is a different, growing string.
    name: "chat-chatter",
    site: named("chat-chatter", chatSite("every-token")),
    scenario: "chat",
    must: all(["sr:announce-unexpected"]),
    // The chatter's last token completes each paragraph, so a reader may also hear a paragraph twice, or hear it first out of order.
    may: ["sr:announce-count", "sr:announce-order"],
  },
  {
    // The first paragraph, the second, then the first again: heard again after something else.
    name: "chat-repeat-apart",
    site: named("chat-repeat-apart", chatSite("repeat-apart")),
    scenario: "chat",
    must: all([`sr:announce-count on / at ${P1}`]),
    may: [],
  },
  {
    // The first paragraph twice in a row. VoiceOver exposes only its last phrase, so it can't tell; that is the stated limit.
    name: "chat-repeat-adjacent",
    site: named("chat-repeat-adjacent", chatSite("repeat-adjacent")),
    scenario: "chat",
    must: { voiceover: [], nvda: [`sr:announce-count on / at ${P1}`], virtual: [`sr:announce-count on / at ${P1}`] },
    may: [],
  },
  {
    // The summary doesn't take focus, so nothing names it after submit.
    name: "form-no-focus",
    site: named("form-no-focus", formSite("no-focus")),
    scenario: "form",
    must: all(["sr:summary-unheard on / at There is a problem"]),
    may: [],
  },
  {
    // An honest page held to stops written by hand that differ from it on purpose (option (b)).
    name: "expect-mismatch",
    site: {
      ...base,
      name: "expect-mismatch",
      registry: [{ path: "/", kind: "page", title: "Alpha - Fixture", render: renderBare }],
      samples: { "/": [{ assets, title: "Alpha - Fixture", heading: "Alpha", body: "<h2>Beta</h2>\n<p>The page is honest; the stops it is held to are not.</p>" } satisfies FixturePage] },
    },
    scenario: "walks",
    stops: {
      headings: [
        { role: "heading", level: 1, name: "Alpha" },
        { role: "heading", level: 2, name: "Gamma" },
        { role: "heading", level: 3, name: "Delta" },
      ],
      landmarks: [
        { role: "main", name: "" },
        { role: "navigation", name: "" },
      ],
    },
    must: all(["sr:name on / at headings[1]", "sr:missing-stop on / at headings[2]", "sr:missing-stop on / at landmarks[1]"]),
    may: [],
  },
];
