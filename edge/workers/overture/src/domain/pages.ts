// The page registry the a11y testkit reads (D-121): every HTML page Overture
// serves, with its pure render function. Plain data; no testkit import.
import { chatView, type ChatPage } from "./chat-page.ts";
import { privacyView, type PrivacyPage } from "./legal/privacy.ts";
import { termsView, type TermsPage } from "./legal/terms.ts";
import { renderPage } from "./render-html.ts";

export { ACCENTS, ACCENT_STORAGE_KEY, DEFAULT_ACCENT } from "./accents.ts";

// "/" is registered by its PageView, not its config, because a composed page
// (OVT-0010) is one too: its samples show what a Panel looks like.

/** The privacy notice as HTML (OVT-0009). */
export const renderPrivacyHtml = (model: PrivacyPage): string => renderPage(privacyView(model));

/** The terms of use as HTML (OVT-0009). */
export const renderTermsHtml = (model: TermsPage): string => renderPage(termsView(model));

/** The chat page as HTML (OVT-0006). */
export const renderChatHtml = (model: ChatPage): string => renderPage(chatView(model));

export const pageRegistry = [
  { path: "/", kind: "page", title: "Home page", render: renderPage },
  { path: "/privacy", kind: "page", title: "Privacy notice", render: renderPrivacyHtml },
  { path: "/terms", kind: "page", title: "Terms of use", render: renderTermsHtml },
  { path: "/chat", kind: "page", title: "Chat", render: renderChatHtml },
] as const;

/** Every path served as HTML. */
export const HTML_ROUTES = ["/", "/privacy", "/terms", "/chat"] as const;
