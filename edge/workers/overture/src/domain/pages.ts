// The page registry the a11y testkit reads (D-121): every HTML page Overture
// serves, with its pure render function. Plain data; no testkit import.
import { privacyView, type PrivacyPage } from "./legal/privacy.ts";
import { termsView, type TermsPage } from "./legal/terms.ts";
import { renderHtml, renderPage } from "./render-html.ts";

export { ACCENTS, ACCENT_STORAGE_KEY, DEFAULT_ACCENT } from "./accents.ts";

/** The privacy notice as HTML (OVT-0009). */
export const renderPrivacyHtml = (model: PrivacyPage): string => renderPage(privacyView(model));

/** The terms of use as HTML (OVT-0009). */
export const renderTermsHtml = (model: TermsPage): string => renderPage(termsView(model));

export const pageRegistry = [
  { path: "/", kind: "page", title: "Home page", render: renderHtml },
  { path: "/privacy", kind: "page", title: "Privacy notice", render: renderPrivacyHtml },
  { path: "/terms", kind: "page", title: "Terms of use", render: renderTermsHtml },
] as const;

/** Every path served as HTML. */
export const HTML_ROUTES = ["/", "/privacy", "/terms"] as const;
