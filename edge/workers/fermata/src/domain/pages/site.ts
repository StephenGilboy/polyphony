// What Fermata's pages need from config (FER-0003 PR 2): the site's name,
// the privacy note's address, the HSTS switch (D-262, Overture's spelling:
// `on` or `off`, missing is `on`) and the key Sign-in links are hashed
// under. Pure. A problem names the setting, never its value. Only the link
// and sign-in pages read this, so a missing setting answers 503 there and
// leaves OAuth's metadata, token and register untouched.
import { safeHref } from "./escape.ts";

export type PageConfig = { readonly siteName: string; readonly privacyHref: string; readonly hsts: boolean; readonly linkKey: string };
export type PageConfigRead = { readonly ok: true; readonly value: PageConfig } | { readonly ok: false; readonly problems: readonly string[] };

const KEY = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
/** Whether text holds a C0 or C1 control character. */
const hasControl = (text: string): boolean => [...text].some((c) => {
  const n = c.charCodeAt(0);
  return n < 0x20 || (n >= 0x7f && n <= 0x9f);
});

export function readPageConfig(env: Readonly<Record<string, unknown>>): PageConfigRead {
  const problems: string[] = [];
  const siteName = env["SITE_NAME"];
  const nameOk = typeof siteName === "string" && /\S/.test(siteName) && siteName.length <= 80 && !hasControl(siteName);
  if (!nameOk) problems.push("SITE_NAME");
  const privacy = typeof env["PRIVACY_HREF"] === "string" ? safeHref(env["PRIVACY_HREF"]) : null;
  if (privacy === null) problems.push("PRIVACY_HREF");
  const hstsRaw = env["HSTS"];
  const hsts = hstsRaw === undefined || hstsRaw === "on" ? true : hstsRaw === "off" ? false : undefined;
  if (hsts === undefined) problems.push("HSTS");
  const linkKey = env["SIGN_IN_LINK_KEY"];
  const keyOk = typeof linkKey === "string" && KEY.test(linkKey);
  if (!keyOk) problems.push("SIGN_IN_LINK_KEY");
  if (!nameOk || privacy === null || hsts === undefined || !keyOk) return { ok: false, problems };
  return { ok: true, value: { siteName: siteName as string, privacyHref: privacy, hsts, linkKey: linkKey as string } };
}
