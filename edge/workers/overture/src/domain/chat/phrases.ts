// What the chat page calls a Tool call (OVT-0006, D-122): one short line in
// Glossary words, shown under the answer and announced once. Pure. The
// page never shows or speaks a Tool's raw name: a Tool it doesn't know (one
// added after this list) is "Used a tool". `{owner}` is the Owner's display
// name from config (D-104).

/** Each public Tool's phrase; `{owner}` becomes the Owner's display name. */
export const TOOL_PHRASES: Readonly<Record<string, string>> = {
  "tonic.profile": "Looked up {owner}'s profile",
  "tonic.work_history": "Looked up {owner}'s work history",
  "tonic.skills": "Looked up {owner}'s skills",
  "tonic.projects": "Looked up {owner}'s projects",
  "tonic.review_findings": "Looked up what reviews of {owner}'s work found",
  "tonic.contact": "Looked up how to contact {owner}",
  "tonic.search": "Searched {owner}'s profile",
  "fugue.latest": "Looked up the latest posts",
  "fugue.read": "Read a post",
  "fugue.search": "Searched the posts",
  "fugue.page": "Read a page",
  "repertoire.themes": "Looked up the lessons library's themes",
  "repertoire.search": "Searched {owner}'s lessons",
  "repertoire.read": "Read a lesson",
  "echo.hello": "Said hello through the echo test",
  "echo.say": "Ran the echo test",
};

export const UNKNOWN_TOOL = "Used a tool";

/** The phrase for a Tool call, or "Used a tool" for any name not in the list. */
export function toolPhrase(name: string, ownerName: string): string {
  const phrase = Object.hasOwn(TOOL_PHRASES, name) ? TOOL_PHRASES[name] : undefined;
  return phrase === undefined ? UNKNOWN_TOOL : phrase.replaceAll("{owner}", ownerName);
}

/** Every known Tool's phrase for this Owner, for the page to look up by name. */
export function phrasesFor(ownerName: string): Record<string, string> {
  return Object.fromEntries(Object.keys(TOOL_PHRASES).map((name) => [name, toolPhrase(name, ownerName)]));
}
