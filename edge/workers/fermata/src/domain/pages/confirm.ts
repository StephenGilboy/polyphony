// The confirm page (FER-0013, D-426): what is about to happen, in
// Counterpoint's fixed words and counts, and the field for an Owner code.
// Pure, in Overture's shell like the other pages. Nothing sent by another
// Worker is shown, no name and no text.
import { GRANTS_PATH } from "../grants_view/grants_view.ts";
import { CONFIRM_PATH } from "../grants_view/owner_confirmation.ts";
import { html } from "./escape.ts";
import { type OwnerStepError, SIGN_OUT, STEP_ERROR } from "./grants.ts";
import { type Shell, lifetimeInWords, page } from "./pages.ts";

const TITLE = "Confirm with a code";
const FOOTER = "One code confirms one thing, once: what this page says.";

export interface ConfirmPage extends Shell {
  /** Counterpoint's words for the kind and its counts. */
  readonly sentence: string;
  readonly reference: string;
  /** How long one waits from its opening, in seconds (Counterpoint's PENDING_LIFETIME_SECS). */
  readonly lifetime: number;
  readonly error?: OwnerStepError;
  /** What was typed before a refused code, kept so nothing is lost (D-123). */
  readonly typed?: string;
  /** The app still shows a code from the 30 seconds that a code was already used in. */
  readonly wait?: true;
}

const WAIT = "Wait for the next code. Your app is still showing one from the same 30 seconds as the code you just used. When it changes, enter the new one. Nothing was counted.";

export function renderConfirm(m: ConfirmPage): string {
  const error = m.error === undefined ? "" : STEP_ERROR[m.error];
  const top =
    m.error !== undefined
      ? `<div class="error-summary" tabindex="-1" autofocus aria-labelledby="error-summary-title">
<h2 id="error-summary-title">There is a problem</h2>
<ul><li><a href="#confirm-code">${html(error)}</a></li></ul>
</div>
`
      : m.wait === true
        ? `<p class="status" role="status" tabindex="-1" autofocus>${html(WAIT)}</p>\n`
        : "";
  return page(
    m,
    m.error === undefined ? TITLE : `Error: ${TITLE}`,
    `${top}<section class="panel" aria-labelledby="what">
<h2 id="what">${html(m.sentence)}</h2>
<p>Nothing happens without a code. This waits ${html(lifetimeInWords(m.lifetime))} from when you opened it.</p>
<form method="post" action="${CONFIRM_PATH}" novalidate aria-label="${TITLE}">
<input type="hidden" name="c" value="${html(m.reference)}">
<div class="field">
<label for="confirm-code">Code from your authenticator app or a backup code</label>
<p class="hint" id="confirm-code-hint" data-hint>The 6-digit code from your authenticator app, or one of your backup codes.</p>
${m.error === undefined ? "" : `<p class="error" id="confirm-code-error" data-error>${html(error)}</p>\n`}<input id="confirm-code" name="code" type="text" autocomplete="one-time-code" spellcheck="false"${m.typed === undefined ? "" : ` value="${html(m.typed)}"`} aria-describedby="confirm-code-hint${m.error === undefined ? "" : " confirm-code-error"}"${m.error === undefined ? "" : ' aria-invalid="true"'}>
</div>
<button class="button" type="submit">Confirm</button>
</form>
<p>Not what you expected? Close this page.</p>
</section>
${SIGN_OUT}`,
    TITLE,
    FOOTER,
  );
}

/** With no live Owner session in this browser: the same whatever the address holds. */
export function renderConfirmSignedOut(m: Shell): string {
  const title = "You are not signed in here.";
  return page(m, title, `<p>Nothing was confirmed. <a href="${GRANTS_PATH}">Sign in</a> on your connections page, then go back to where you were and start again.</p>`, title, FOOTER);
}

/**
 * none: no open Confirmation of this session has this reference, whatever
 * the reason; late: it was there and went while the code was checked;
 * locked: the lockout ended it.
 */
export type ConfirmEndedReason = "none" | "late" | "locked";

const ENDED: Record<ConfirmEndedReason, { readonly title: string; readonly words: string }> = {
  none: { title: "There is nothing to confirm here", words: "It was already used, a newer one took its place, or it waited longer than ten minutes. No code was checked." },
  late: { title: "There is nothing to confirm any more", words: "This changed or ended before your code arrived, so the code did nothing." },
  locked: { title: "Too many wrong codes", words: "Too many codes were wrong in the last hour, so this has ended. Nothing was done. Try again later." },
};

/** When there is nothing a code could confirm: why, in words, and no field. */
export function renderConfirmEnded(m: Shell & { readonly reason: ConfirmEndedReason }): string {
  const e = ENDED[m.reason];
  return page(m, e.title, `<p>${html(e.words)}</p>\n<p>Go back to the page you came from and start again.</p>\n${SIGN_OUT}`, e.title, FOOTER);
}
