// The page registry the a11y testkit reads (D-121): every HTML page Overture
// serves, with its pure render function. Plain data; no testkit import.
import { renderHtml } from "./render-html.ts";

export { ACCENTS, ACCENT_STORAGE_KEY, DEFAULT_ACCENT } from "./accents.ts";

export const pageRegistry = [{ path: "/", kind: "page", title: "Home page", render: renderHtml }] as const;

/** Every path served as HTML. */
export const HTML_ROUTES = ["/"] as const;
