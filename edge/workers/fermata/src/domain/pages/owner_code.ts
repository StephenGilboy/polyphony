// What the Owner sees when a code can't go on (FER-0007, D-34): another
// request already waits, or this one has ended. The screen with the code
// itself is ./connect.ts's (D-464).
import { html } from "./escape.ts";
import { type Shell, lifetimeInWords, page } from "./pages.ts";

/** Where the screen posts once a request waits: the pending is named by its own cookie, never by anything in the form. */
export const OWNER_CODE_ACTION = "/oauth/owner-grant";

const FOOTER = "This would give the app private access, so it takes a code from your authenticator app.";

/** When a Pending owner grant is already waiting: nothing new is held. */
export function renderOwnerWaiting(m: Shell & { readonly lifetime: number }): string {
  return page(
    m,
    "A request is already waiting",
    `<p>Another request for private access is waiting for a code. Finish it or wait ${lifetimeInWords(m.lifetime)}, then start again.</p>`,
    "A request is already waiting",
    FOOTER,
  );
}

export type OwnerEndedReason = "denied" | "expired" | "gone";

const ENDED: Record<OwnerEndedReason, { readonly title: string; readonly words: string }> = {
  denied: { title: "Request denied", words: "Too many codes were wrong, so this request was denied and nothing was granted." },
  expired: { title: "Request expired", words: "This request waited too long for a code and has expired. Nothing was granted." },
  gone: { title: "Request ended", words: "This request has ended, or this browser didn't start it. Nothing was granted by this page." },
};

/** When a posted code finds no live Pending owner grant for this browser: why, in words, and no form. */
export function renderOwnerEnded(m: Shell & { readonly reason: OwnerEndedReason }): string {
  const e = ENDED[m.reason];
  return page(m, e.title, `<p>${html(e.words)}</p>\n<p>Go back to your app and start again.</p>`, e.title, FOOTER);
}
