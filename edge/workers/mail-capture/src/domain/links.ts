// What the capture store keeps of a message (INFRA-0007, D-280;
// acceptance 3): only the links in its plain-text part that point at
// staging's own host over https on the default port with no userinfo, each
// at most MAX_LINK_CHARS, distinct, at most MAX_LINKS, in the order they
// appear. Nothing else of the message is kept. Pure.
import { MAX_LINK_CHARS, MAX_LINKS } from "./limits.ts";

const CANDIDATE_RE = /https:\/\/[^\s<>"'`()[\]{}]+/gi;
const TRAILING_RE = /[.,;:!?]+$/;

export function linksIn(text: string, host: string): string[] {
  const kept: string[] = [];
  for (const match of text.matchAll(CANDIDATE_RE)) {
    const candidate = match[0].replace(TRAILING_RE, "");
    if (candidate.length > MAX_LINK_CHARS) continue;
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" || url.hostname !== host || url.port !== "" || url.username !== "" || url.password !== "") continue;
    if (url.href.length > MAX_LINK_CHARS || kept.includes(url.href)) continue;
    kept.push(url.href);
    if (kept.length === MAX_LINKS) break;
  }
  return kept;
}
