// The a11y testkit's suite over Fermata's sign-in pages (D-121, FER-0003
// acceptance 7): axe in every mode, the keyboard walk, reflow, text
// spacing, 200% text, target size, the form's error summary with and
// without JavaScript, and the committed ARIA snapshot.
import { a11ySuite } from "@polyphony/a11y-testkit/browser";
import { fermataSite } from "../fixtures/a11y-site.ts";

a11ySuite(fermataSite);
