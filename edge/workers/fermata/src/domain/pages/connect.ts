// The one screen that connects an app of the Owner's (FER-0026, D-464,
// D-34, D-123): the app, where it returns to, what it can do in plain
// sentences, the code where one is needed, Connect and Cancel. It asks no
// question and lists no Scopes; its form names them, so that an approval
// counts only for what was shown. The same screen comes back for a refused
// code; it then posts to the request that waits (/oauth/owner-grant), which
// its own cookie names. The form names the request too, only to be compared:
// a code typed in a tab that shows another request releases nothing.
import type { ClientIdentity } from "../oauth/client_identity.ts";
import type { ScreenKind } from "../oauth/connects.ts";
import { shownScopes } from "../sign_in/links.ts";
import { DEVICE_NOTE_ID, deviceNote, sourceLine } from "./client_lines.ts";
import { connectWords } from "./connect_words.ts";
import { html, oauthPath } from "./escape.ts";
import { type Shell, lifetimeInWords, page, problemSummary } from "./pages.ts";

/** Why the screen came back: no code, a page that isn't this one any more, a wrong code, or codes locked for the hour. */
export type ConnectProblem = "code-missing" | "changed" | "refused" | "locked";

export interface ConnectPage extends Shell {
  readonly clientLabel: string;
  /** The host the app's return address sends the person back to. */
  readonly redirectHost: string;
  /** Where the app's name comes from, and whether access goes to this device (FER-0014). */
  readonly identity: ClientIdentity;
  /** What the sentences speak of; every kind but `plain` needs the Owner's code. */
  readonly kind: ScreenKind;
  /** The Scopes that will actually be granted. */
  readonly scopes: readonly string[];
  /** Where Connect and Cancel post: the link's own path, or OWNER_CODE_ACTION once the request waits. */
  readonly action: string;
  readonly problem?: ConnectProblem;
  /** What was typed before a refused submit, kept so nothing is lost (D-123). */
  readonly typed?: string;
  /** Once a request waits for a right code: for how long, in seconds. */
  readonly waits?: number;
  /** Once a request waits: its mark, which the form names. */
  readonly request?: string;
}

const PROBLEM_TEXT: Record<ConnectProblem, string> = {
  "code-missing": "Enter a code from your authenticator app, or a backup code",
  changed: "This page has changed. Check it and answer again.",
  refused: "That code didn't work. Enter the next code from your authenticator app, or a backup code you haven't used.",
  locked: "Too many codes were wrong in the last hour. Nothing was released. Try again later.",
};

const FOOTER = "Nothing is granted until you connect.";
const FOOTER_CODE = "This would give the app private access, so it takes a code from your authenticator app.";

function codeField(m: ConnectPage): string {
  const wrong = m.problem !== undefined && m.problem !== "changed" ? PROBLEM_TEXT[m.problem] : null;
  const waits = m.waits === undefined ? "" : ` This request waits for ${lifetimeInWords(m.waits)}.`;
  return `<div class="field">
<label for="code">Code from your authenticator app or a backup code</label>
<p class="hint" id="code-hint" data-hint>The 6-digit code from your authenticator app, or one of your backup codes.${waits}</p>
${wrong === null ? "" : `<p class="error" id="code-error" data-error>${html(wrong)}</p>\n`}<input id="code" name="code" type="text" autocomplete="one-time-code" spellcheck="false"${m.typed === undefined ? "" : ` value="${html(m.typed)}"`} aria-describedby="code-hint${wrong === null ? "" : " code-error"}${m.identity.returnsToDevice ? ` ${DEVICE_NOTE_ID}` : ""}"${wrong === null ? "" : ' aria-invalid="true"'}>
</div>
`;
}

export function renderConnect(m: ConnectPage): string {
  const code = m.kind !== "plain";
  // Its own title once the request waits, so the two pages differ in a tab or a screen reader (WCAG 2.4.2).
  const title = m.waits === undefined ? "Connect an app" : "Connect an app: enter a code";
  const summary = m.problem === undefined ? "" : problemSummary(PROBLEM_TEXT[m.problem], m.problem === "changed" ? "client" : "code");
  return page(
    m,
    m.problem === undefined ? title : `Error: ${title}`,
    `${summary}<section class="panel" aria-labelledby="client">
<h2 id="client">${html(m.clientLabel)}</h2>
${sourceLine(m.identity.source)}
<p>It returns to <strong>${html(m.redirectHost)}</strong>.</p>
<p>${connectWords(m.kind, m.clientLabel, m.scopes)}</p>
${deviceNote(m.identity, "connect")}<p>Didn't start this? Choose Cancel. Nothing is granted.</p>
<form method="post" action="${html(oauthPath(m.action) ?? "/oauth/link")}" novalidate aria-label="Connect">
<input type="hidden" name="page" value="${m.kind}">
<input type="hidden" name="shown" value="${html(shownScopes(m.scopes))}">
${m.request === undefined ? "" : `<input type="hidden" name="request" value="${html(m.request)}">\n`}${code ? codeField(m) : ""}<button class="button" type="submit" name="decision" value="approve"${m.identity.returnsToDevice ? ` aria-describedby="${DEVICE_NOTE_ID}"` : ""}>Connect</button>
<button class="button" type="submit" name="decision" value="deny">Cancel</button>
</form>
</section>`,
    "Connect an app",
    code ? FOOTER_CODE : FOOTER,
  );
}
