// The consent page as it comes back after an approval with no answer, or
// after it changed (FER-0017), under the testkit's whole suite: axe in every
// look, the keyboard, reflow, zoom and the ARIA snapshot. The suite's own
// form flow types into a field, which a radio group has none of. The error
// summary takes focus on load, which the keyboard walk can't start from
// (FU-803), so only its autofocus is taken out here; forms.spec.ts checks
// the focus itself.
import { a11ySuite } from "@polyphony/a11y-testkit/browser";
import { type ConsentPage, renderConsent } from "../../src/domain/pages/pages.ts";
import { consentQuestion, fermataSite } from "../fixtures/a11y-site.ts";

const PATH = "/oauth/link/consent";

a11ySuite({
  ...fermataSite,
  name: "fermata-problem",
  registry: [{ path: PATH, kind: "page", title: "Approve access", render: (m: ConsentPage) => renderConsent(m).replace(" autofocus", "") }],
  htmlRoutes: [PATH],
  samples: {
    [PATH]: [
      { ...consentQuestion, problem: "no-answer" },
      { ...consentQuestion, siteName: "Example Site That Changed", problem: "changed" },
    ],
  },
  forms: [],
});
