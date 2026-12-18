// The QR code on the authenticator setup page (FER-0012): the otpauth URI
// as inline SVG, drawn by uqr (pinned, no I/O), so the page makes no image
// request and the CSP allows nothing new. Shell, because uqr is a
// third-party package (D-30); the page puts the string in as it is.
import { renderSVG } from "uqr";
import { otpauthUri } from "../../domain/owner_grant/enrolment.ts";

export function setupQr(siteName: string, secret: string): string {
  return renderSVG(otpauthUri(siteName, secret), { ecc: "M", pixelSize: 6, border: 4 }).replace("<svg ", '<svg role="img" aria-label="QR code for your authenticator app" ');
}
