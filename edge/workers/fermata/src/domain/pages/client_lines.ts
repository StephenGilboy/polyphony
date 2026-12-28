// The words about an app that the consent page and the Owner's screen
// share (FER-0014): where its name comes from, and the box when access goes
// to this device. The box is plain page text in reading order, never a live
// region: it is there when the page loads. Its class is in the markup
// contract (D-261, @polyphony/site-shell).
import type { ClientIdentity, ClientSource } from "../oauth/client_identity.ts";
import { html } from "./escape.ts";

/** The line under the app's name. */
export function sourceLine(source: ClientSource): string {
  return source.kind === "published"
    ? `<p>This app's details come from <strong>${html(source.host)}</strong>. Check that it's the app you meant.</p>`
    : "<p>This app chose its own name, and nobody has checked it.</p>";
}

/** The box's id, which the approving button's description and the code field's both name. */
export const DEVICE_NOTE_ID = "device-note";

const DEVICE_NOTE = {
  consent: { sends: "Approving sends access to a program on this device.", only: "Approve only if you started this sign-in yourself, just now." },
  connect: { sends: "Connecting sends access to a program on this device.", only: "Connect only if you started this sign-in yourself, just now." },
} as const;

/** The box and its line break, or nothing when access goes to a website. */
export function deviceNote(identity: ClientIdentity, page: keyof typeof DEVICE_NOTE): string {
  if (!identity.returnsToDevice) return "";
  const { sends, only } = DEVICE_NOTE[page];
  return `<div class="missing" id="${DEVICE_NOTE_ID}">
<p><strong>${sends}</strong> Any program here could be using this app's name. ${only}</p>
</div>
`;
}
