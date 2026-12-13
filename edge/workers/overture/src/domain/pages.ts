// The page registry the a11y testkit reads (D-121): every HTML page Overture
// serves, with its pure render function. Plain data; no testkit import.
import { privacyView, type PrivacyPage } from "./legal/privacy.ts";
import { renderHtml, renderPage } from "./render-html.ts";

export { ACCENTS, ACCENT_STORAGE_KEY, DEFAULT_ACCENT } from "./accents.ts";

/** The privacy notice as HTML (OVT-0009). */
export const renderPrivacyHtml = (model: PrivacyPage): string => renderPage(privacyView(model));

export const pageRegistry = [
  { path: "/", kind: "page", title: "Home page", render: renderHtml },
  { path: "/privacy", kind: "page", title: "Privacy notice", render: renderPrivacyHtml },
] as const;

/** Every path served as HTML. */
export const HTML_ROUTES = ["/", "/privacy"] as const;
