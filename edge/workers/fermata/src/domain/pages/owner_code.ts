// The Owner code page (FER-0007, D-34, D-123): after the Owner approves a
// request for a Private scope, the authenticator's code releases it. A
// native labelled field that accepts paste and password managers, an
// error summary that takes focus and names the field, and words that
// never echo the code. Posts to /oauth/owner-grant; the pending is named
// by its own cookie, never by anything in the form.
import type { ClientIdentity } from "../oauth/client_identity.ts";
import { DEVICE_NOTE_ID, deviceNote, sourceLine } from "./client_lines.ts";
import { html } from "./escape.ts";
import { type Shell, lifetimeInWords, page } from "./pages.ts";

export const OWNER_CODE_ACTION = "/oauth/owner-grant";

export type OwnerCodeError = "refused" | "locked";

export interface OwnerCodePage extends Shell {
  readonly clientLabel: string;
  readonly redirectHost: string;
  /** Where the app's name comes from, and whether access goes to this device (FER-0014). */
  readonly identity: ClientIdentity;
  readonly scopes: readonly string[];
  /** How long the pending waits, in seconds (Counterpoint's PENDING_LIFETIME_SECS). */
  readonly lifetime: number;
  readonly error?: OwnerCodeError;
  /** What was typed before a refused submit, kept so nothing is lost (D-123). */
  readonly typed?: string;
}

const ERROR_TEXT: Record<OwnerCodeError, string> = {
  refused: "That code didn't work. Enter the next code from your authenticator app, or a backup code you haven't used.",
  locked: "Too many codes were wrong in the last hour. Nothing was released. Try again later.",
};

const FOOTER = "A code from your authenticator app is needed because this app asked for private access.";

export function renderOwnerCode(m: OwnerCodePage): string {
  const scopes = m.scopes.map((s) => `<li><code>${html(s)}</code></li>`).join("\n");
  const error = m.error === undefined ? "" : ERROR_TEXT[m.error];
  const summary =
    m.error === undefined
      ? ""
      : `<div class="error-summary" tabindex="-1" autofocus aria-labelledby="error-summary-title">
<h2 id="error-summary-title">There is a problem</h2>
<ul><li><a href="#code">${html(error)}</a></li></ul>
</div>
`;
  return page(
    m,
    "Enter your code",
    `${summary}<section class="panel" aria-labelledby="client">
<h2 id="client">${html(m.clientLabel)}</h2>
${sourceLine(m.identity.source)}
<p>With the right code, you go back to <strong>${html(m.redirectHost)}</strong>, and it can use:</p>
<ul>
${scopes}
</ul>
${deviceNote(m.identity, "code")}<form method="post" action="${OWNER_CODE_ACTION}" novalidate aria-label="Your code">
<div class="field">
<label for="code">Code from your authenticator app or a backup code</label>
<p class="hint" id="code-hint" data-hint>The 6-digit code from your authenticator app, or one of your backup codes. This request waits for ${lifetimeInWords(m.lifetime)}.</p>
${m.error === undefined ? "" : `<p class="error" id="code-error" data-error>${html(error)}</p>\n`}<input id="code" name="code" type="text" autocomplete="one-time-code" spellcheck="false"${m.typed === undefined ? "" : ` value="${html(m.typed)}"`} aria-describedby="code-hint${m.error === undefined ? "" : " code-error"}${m.identity.returnsToDevice ? ` ${DEVICE_NOTE_ID}` : ""}"${m.error === undefined ? "" : ' aria-invalid="true"'}>
</div>
<button class="button" id="release" type="submit">Continue</button>
</form>
<p>Didn't start this? Close this page. Nothing is granted without the code.</p>
</section>`,
    "Enter your code",
    FOOTER,
  );
}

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
