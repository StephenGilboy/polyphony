// What the Owner's screen says an app can do (FER-0026, D-464): a few plain
// sentences, each true for every request that reaches it, and never a Scope
// name. Pure. The words come from the Scopes that will be granted.
import type { ScreenKind } from "../oauth/connects.ts";
import { html } from "./escape.ts";

/** An app's name inside our sentences: its own words, marked as such by <strong>, and cut so that they stay ours. */
const NAME_MAX = 40;
function named(label: string): string {
  const letters = Array.from(label);
  return `<strong>${html(letters.length > NAME_MAX ? `${letters.slice(0, NAME_MAX).join("")}…` : label)}</strong>`;
}

/** What each Private Scope allows, after "<App> can". `app` is the name as the sentence shows it. A test fails for a Private Scope without one. */
export const PRIVATE_PHRASES: Readonly<Record<string, (app: string) => string>> = Object.freeze({
  "antiphon:read_private": () => "read the messages people send you",
  "antiphon:write": () => "sort the messages people send you, block who sent them, and change your contact form's public words, all without asking you first",
  "arpeggio:read_private": () => "read your private Boards",
  "arpeggio:write": () => "change and publish your Boards without asking you first",
  "cadence:read_private": () => "see how every part of this site is running",
  "fugue:read_private": () => "read your blog's drafts and what readers send you",
  "repertoire:shelf": () => "keep notes",
  "repertoire:propose": () => "propose Lessons",
  // Repertoire asks before a Lesson is published, and not before one is withdrawn, which deletes its text for good.
  "repertoire:curate": () => "read and publish your Lessons, and take them down without asking you first",
  "tonic:write": () => "change your profile without asking you first",
  // Fugue asks the app, and the app answers (D-462): so never that the Owner is sure to be asked
  "fugue:write": (app) => `write on your blog, and publish there once ${app} says you agreed`,
});

/** The set's sentence, part by part, in reading order: each part is said when the set holds all of its Scopes. */
const SET_PARTS: readonly { readonly scopes: readonly string[]; readonly says: string }[] = Object.freeze([
  { scopes: ["fugue:read", "repertoire:read", "tonic:read"], says: "read your profile, blog and Lessons" },
  { scopes: ["fugue:read_private", "fugue:write"], says: "write drafts for your blog" },
  { scopes: ["repertoire:shelf"], says: "keep notes" },
  { scopes: ["repertoire:propose"], says: "propose Lessons" },
]);

function listed(parts: readonly string[]): string {
  if (parts.length < 2) return parts.join("");
  return `${parts.slice(0, -1).join(", ")}${parts.length > 2 ? "," : ""} and ${parts.at(-1) ?? ""}`;
}

/** The same, set apart by semicolons where a part has a comma of its own. */
function phrased(parts: readonly string[]): string {
  if (parts.length < 2 || !parts.some((p) => p.includes(","))) return listed(parts);
  return `${parts.slice(0, -1).join("; ")}; and ${parts.at(-1) ?? ""}`;
}

/** The agents' set in words, or null when it holds a Scope these words don't speak of: the screen then falls back to the phrases. */
function setWords(app: string, scopes: readonly string[]): string | null {
  const parts = SET_PARTS.filter((p) => p.scopes.every((s) => scopes.includes(s)));
  const said = parts.flatMap((p) => p.scopes);
  if (scopes.some((s) => !said.includes(s))) return null;
  const can = `${app} and your agents can ${listed(parts.map((p) => p.says))}.`;
  return scopes.includes("fugue:write") ? `${can} Your blog asks before anything goes public, and ${app} shows you the question.` : can;
}

function privateWords(app: string, scopes: readonly string[]): string {
  const phrases = Object.entries(PRIVATE_PHRASES).flatMap(([scope, says]) => (scopes.includes(scope) ? [says(app)] : []));
  return `${app} can ${phrased(phrases)}. Connect only apps you trust.`;
}

/** The sentences for `scopes`, as HTML: the app's name is escaped here. */
export function connectWords(kind: ScreenKind, label: string, scopes: readonly string[]): string {
  const app = named(label);
  if (kind === "plain") return `${app} can use what any visitor's app can use here. It can't see or change anything private.`;
  return (kind === "agents" ? setWords(app, scopes) : null) ?? privateWords(app, scopes);
}
