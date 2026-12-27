// The consent page's question to the Owner (FER-0017, D-449): will any agent
// use this app? The narrow answer comes first and neither is selected.
// Native radios in a named group (D-123) with no `required`, so the browser
// never stops the form, Deny needs no answer, and our own error is the one
// check in every browser. The form sends an answer, never a Scope.
import type { AgentsOffer } from "../oauth/agents_offer.ts";
import { html } from "./escape.ts";

/** Why the page came back: an approval without an answer, or one from a page that isn't this one any more. */
export type ConsentProblem = "no-answer" | "changed";

const PROBLEM_TEXT: Record<ConsentProblem, string> = {
  "no-answer": "Say if any of your agents will use this app",
  changed: "This page has changed. Check it and answer again.",
};

export const CODE_FOLLOWS = "<p>This is private access. After you approve, you'll be asked for a code from your authenticator app.</p>\n";

/** The error summary, or nothing. It leads to the question, or to the app's details when there is none. */
export function problemSummary(problem: ConsentProblem | undefined, asks: boolean): string {
  if (problem === undefined) return "";
  return `<div class="error-summary" tabindex="-1" autofocus aria-labelledby="error-summary-title">
<h2 id="error-summary-title">There is a problem</h2>
<ul><li><a href="#${asks ? "agents-yes" : "client"}">${PROBLEM_TEXT[problem]}</a></li></ul>
</div>
`;
}

function choice(value: "yes" | "no", label: string, missing: boolean, words: string): string {
  const id = `agents-${value}`;
  return `<label for="${id}"><input id="${id}" name="agents" type="radio" value="${value}" aria-describedby="${missing ? "agents-error " : ""}${id}-words"> ${label}</label>
<div id="${id}-words">
${words}</div>
`;
}

/** The radio group: what each answer gives, the wide one's from `scopes`, with whether that waits for a code. */
export function agentsQuestion(offer: AgentsOffer, scopes: readonly string[], ownerCode: boolean, problem: ConsentProblem | undefined): string {
  const agents = offer.agents.map((a) => `<li><code>${html(a.scope)}</code>${a.asked ? "" : " (not asked for)"}</li>`).join("\n");
  const asked = scopes.map((s) => `<li><code>${html(s)}</code></li>`).join("\n");
  const wide = `The app gets everything it asked for, and so does anything that uses the app.${offer.beyond ? " That includes things your agents don't need." : ""}${offer.publishes ? " <strong>It can publish in your name.</strong>" : ""}`;
  const missing = problem === "no-answer";
  return `<fieldset class="field" role="radiogroup"${missing ? ' aria-invalid="true"' : ""}>
<legend>Will any of your agents use this app?</legend>
${missing ? `<p class="error" id="agents-error" data-error>${PROBLEM_TEXT["no-answer"]}</p>\n` : ""}${choice(
    "yes",
    "Yes, even if I use it too",
    missing,
    `<p>The app gets these, whatever it asked for. It can read your profile, blog and Lessons, keep notes and propose Lessons. It can't publish.</p>
<ul>
${agents}
</ul>
${CODE_FOLLOWS}`,
  )}${choice(
    "no",
    "No, only me",
    missing,
    `<p>${wide}</p>
<ul>
${asked}
</ul>
${ownerCode ? CODE_FOLLOWS : ""}`,
  )}</fieldset>
`;
}
