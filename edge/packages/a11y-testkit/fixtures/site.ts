// The testkit's fixture "Worker" (plan step 7): a registry, sample models,
// an HTML route list, a headers module copying D-86's CSP, a static assets
// folder and D-88's accent set. One clean site, and one site per defect,
// each with the exact findings the self-test expects of it.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { RegistryEntry, Site } from "../src/browser/site.ts";
import { CLEAN_BODY, renderPage, renderView, trapScript, type AssetIntegrity, type FixturePage, type FixtureView } from "./pages.ts";

const sri = (file: string) => `sha384-${createHash("sha384").update(readFileSync(new URL(`./assets/${file}`, import.meta.url))).digest("base64")}`;
const assets: AssetIntegrity = { tokens: sri("tokens.css"), site: sri("site.css"), accent: sri("accent.js"), trap: sri("trap.js") };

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
} as const;

const page = (path: string, title: string): RegistryEntry => ({ path, kind: "page", title, render: renderPage });

/** A one-page site whose page is the clean page with its body replaced. */
function onePage(model: Partial<FixturePage> & Pick<FixturePage, "body">, extra: Partial<Site> = {}): Site {
  const full: FixturePage = { assets, title: "Fixture page - Fixture", heading: "Fixture page", ...model };
  return { ...base, registry: [page("/", full.title)], samples: { "/": [full] }, ...extra };
}

export const cleanSite: Site = {
  ...base,
  htmlRoutes: ["/", "/view"],
  registry: [page("/", "Clean page - Fixture"), { path: "/view", kind: "view", title: "Clean view - Fixture", render: renderView }],
  samples: {
    "/": [{ assets, title: "Clean page - Fixture", heading: "Clean page", body: CLEAN_BODY } satisfies FixturePage],
    "/view": [{ assets, title: "Clean view - Fixture", heading: "Clean view" } satisfies FixtureView],
  },
};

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
    expect: ["axe:label on / at #q"],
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
    name: "unregistered page",
    site: onePage({ body: '<p>See the <a href="/hidden">hidden page</a> too.</p>' }, { htmlRoutes: ["/", "/hidden"] }),
    expect: ["registry:unregistered-page on (site) at /hidden", "registry:unregistered-page on / at /hidden"],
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
