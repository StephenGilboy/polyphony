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
  chatStream,
  formMarkup,
  formScript,
  refusedFields,
  renderPage,
  renderView,
  trapScript,
  type AssetIntegrity,
  type ChatMode,
  type FixturePage,
  type FixtureView,
  type FormDefect,
} from "./pages.ts";

const sri = (file: string) => `sha384-${createHash("sha384").update(readFileSync(new URL(`./assets/${file}`, import.meta.url))).digest("base64")}`;
const assets: AssetIntegrity = { tokens: sri("tokens.css"), site: sri("site.css"), accent: sri("accent.js"), trap: sri("trap.js"), form: sri("form.js"), chat: sri("chat.js") };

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

const formPage = (defect: FormDefect, action: string, title = "Contact form - Fixture", heading = "Contact form"): FixturePage => ({ assets, title, heading, body: formMarkup(defect, null, action), head: formScript(assets) });

/** The fixture Worker's pure validate-and-render: the form page again, with the summary, messages and values. */
const respondWith =
  (defect: FormDefect) =>
  (path: string, body: URLSearchParams): string =>
    renderPage({ ...formPage(defect, path), body: formMarkup(defect, { email: body.get("email") ?? "", code: body.get("code") ?? "", failed: refusedFields(body) }, path) });

const formCase = (path: string, defect: FormDefect): FormCase => ({
  path,
  form: "form[data-fixture-form]",
  invalid: { email: "not-an-address", code: "12" },
  respond: respondWith(defect),
});

const chatPage = (mode: ChatMode, title: string, heading: string, endpoint?: string): FixturePage => ({ assets, title, heading, body: chatMarkup(mode, endpoint), head: chatScript(assets) });

const chatCase = (path: string, endpoint?: string): ChatCase => ({
  path,
  input: "#question",
  prompt: "What does the fixture do?",
  ...(endpoint ? { endpoint: { path: endpoint, respond: () => chatStream() } } : {}),
  expect: { tools: [CHAT_TOOL], paragraphs: CHAT_PARAGRAPHS },
});

export const cleanSite: Site = {
  ...base,
  name: "clean",
  htmlRoutes: ["/", "/view", "/form", "/chat", "/chat-burst"],
  registry: [
    page("/", "Clean page - Fixture"),
    { path: "/view", kind: "view", title: "Clean view - Fixture", render: renderView },
    page("/form", "Contact form - Fixture"),
    page("/chat", "Ask the fixture - Fixture"),
    page("/chat-burst", "Ask in one burst - Fixture"),
  ],
  samples: {
    "/": [{ assets, title: "Clean page - Fixture", heading: "Clean page", body: CLEAN_BODY } satisfies FixturePage],
    "/view": [{ assets, title: "Clean view - Fixture", heading: "Clean view" } satisfies FixtureView],
    "/form": [formPage("", "/form")],
    "/chat": [chatPage("clean", "Ask the fixture - Fixture", "Ask the fixture")],
    "/chat-burst": [chatPage("clean", "Ask in one burst - Fixture", "Ask in one burst", "/chat-burst/answer")],
  },
  forms: [formCase("/form", "")],
  chats: [chatCase("/chat"), chatCase("/chat-burst", "/chat-burst/answer")],
};

/** A one-page site holding the form with one defect. */
function formSite(defect: FormDefect): Site {
  return { ...base, registry: [page("/", "Contact form - Fixture")], samples: { "/": [formPage(defect, "/")] }, forms: [formCase("/", defect)] };
}

/** A one-page site holding the chat with one defect. */
function chatSite(mode: ChatMode): Site {
  return { ...base, registry: [page("/", "Ask the fixture - Fixture")], samples: { "/": [chatPage(mode, "Ask the fixture - Fixture", "Ask the fixture")] }, chats: [chatCase("/")] };
}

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
  readonly expect: readonly string[];
}

/** One defect each, run through only the check it tests (the full matrix runs on the clean site). */
export const soundDefects: readonly SoundDefect[] = [
  { name: "no label", site: formSite("no-label"), run: "audit", expect: ["form:label on / at #email", "form:required-text on / at #email"] },
  { name: "radio group without a fieldset", site: formSite("no-fieldset"), run: "audit", expect: ["form:group on / at reply"] },
  { name: "disabled submit", site: formSite("disabled-submit"), run: "audit", expect: ["form:disabled-submit on / at button.button"] },
  { name: "paste blocked", site: formSite("block-paste"), run: "audit", expect: ["form:paste-blocked on / at #code"] },
  { name: "paste blocked on beforeinput", site: formSite("block-beforeinput"), run: "audit", expect: ["form:paste-blocked on / at #code"] },
  {
    name: "error only in colour",
    site: formSite("colour-only"),
    run: "flow",
    // A red border and nothing else: no summary, no aria-invalid, no message.
    expect: [
      "form:invalid on / at #email",
      "form:invalid on / at #code",
      "form:message on / at #email",
      "form:message on / at #code",
      "form:summary-link on / at #email",
      "form:summary-link on / at #code",
      "form:summary-focus on / at form[data-fixture-form]",
      "form:summary-spoken on / at form[data-fixture-form]",
    ],
  },
  {
    name: "focus not moved to the summary",
    site: formSite("no-focus"),
    run: "flow",
    // With JavaScript, nothing is spoken after submit either, since focus never arrives.
    expect: ["form:summary-focus on / at form[data-fixture-form]", "form:summary-spoken on / at form[data-fixture-form]"],
  },
  { name: "typed text lost", site: formSite("lose-input"), run: "flow", expect: ["form:lost-input on / at #email", "form:lost-input on / at #code"] },
  {
    name: "summary only in noscript",
    site: formSite("noscript"),
    run: "flow",
    // Without JavaScript it shows; a reader running with JavaScript never hears it.
    expect: ["form:noscript-unheard on / at form[data-fixture-form]", "form:summary-spoken on / at form[data-fixture-form]"],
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
