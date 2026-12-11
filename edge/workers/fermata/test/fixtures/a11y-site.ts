// The site Fermata hands the a11y testkit (D-121, FER-0003 acceptance 7):
// its page registry, sample page models, headers module and the sign-in
// form's error case (the error state is checked by the form flow, which
// submits it, not as a page sample: its summary takes focus on load). The pages use Overture's shell files (D-261); the
// testkit serves Overture's committed assets folder at /assets/, so the
// samples point there with SRI hashes of the same files. Test-only: the
// Worker itself names the files only through @polyphony/site-shell.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pageHeaders } from "../../src/domain/pages/headers.ts";
import { HTML_ROUTES, type PageAssets, type SignInForm, pageRegistry, renderSignIn } from "../../src/domain/pages/pages.ts";

export const ASSETS_DIR = fileURLToPath(new URL("../../../overture/public/connect/assets/", import.meta.url));

const sri = (file: string) => `sha384-${createHash("sha384").update(readFileSync(`${ASSETS_DIR}${file}`)).digest("base64")}`;

const assets: PageAssets = {
  tokens: { href: "/assets/tokens.css", integrity: sri("tokens.css") },
  site: { href: "/assets/overture.css", integrity: sri("overture.css") },
  accent: { href: "/assets/accent.js", integrity: sri("accent.js") },
};

const shell = { siteName: "Example Site", assets };
const longShell = { siteName: "An Example Site With A Rather Long Name For Phone Widths", assets };
const form: SignInForm = { action: "/oauth/authorize", email: "", linkLifetime: 900, privacyHref: "https://example.test/privacy" };

/** The sign-in form's own check for the a11y run: empty or not shaped like an address. */
function respond(_path: string, body: URLSearchParams): string {
  const email = body.get("email") ?? "";
  const error = email.trim() === "" ? "email-missing" : "email-invalid";
  return renderSignIn({ ...shell, form: { ...form, email, error } });
}

export const fermataSite = {
  name: "fermata",
  registry: pageRegistry,
  samples: {
    "/oauth/authorize": [{ ...shell, form }, { ...longShell, form: { ...form, email: "someone@example.test" } }],
    "/oauth/authorize/sent": [{ ...shell, linkLifetime: 900 }],
    "/oauth/link/consent": [
      { ...shell, clientLabel: "Fixture Client", redirectHost: "client.example.test", scopes: ["echo:read"], action: "/oauth/link/sample" },
      { ...longShell, clientLabel: "A Fixture Client With A Long Descriptive Name", redirectHost: "a-rather-long-subdomain.client-example-host.example.test", scopes: ["echo:read", "tonic:read", "fugue:read"], action: "/oauth/link/sample" },
    ],
    "/oauth/link/used": [{ ...shell, form: { ...form, email: "someone@example.test" } }],
    "/oauth/link/expired": [{ ...shell, form: { ...form, email: "someone@example.test" } }],
    "/oauth/link/other-browser": [shell],
    "/oauth/link/start-again": [shell],
  },
  htmlRoutes: HTML_ROUTES,
  headers: pageHeaders(true),
  assetsDir: ASSETS_DIR,
  // Overture's accent set and storage key (D-88), which accent.js reads.
  accents: ["indigo", "blue", "sky", "violet", "orange"],
  accentStorageKey: "overture-accent",
  forms: [{ path: "/oauth/authorize", form: "form", invalid: { email: "not-an-address" }, respond }],
  chats: [],
};
