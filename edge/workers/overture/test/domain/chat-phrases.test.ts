// What a Tool call is called on the page (OVT-0006, D-122): Glossary words,
// never the raw Tool name.
import { describe, expect, it } from "vitest";
import { TOOL_PHRASES, phrasesFor, toolPhrase } from "../../src/domain/chat/phrases.ts";

describe("given a Tool call shown or announced on the chat page", () => {
  it("then each public Tool has a phrase in Glossary words, naming the Owner where it speaks of them", () => {
    expect(toolPhrase("tonic.profile", "Example Owner")).toBe("Looked up Example Owner's profile");
    expect(toolPhrase("tonic.work_history", "Example Owner")).toBe("Looked up Example Owner's work history");
    expect(toolPhrase("fugue.search", "Example Owner")).toBe("Searched the posts");
  });

  it("then a Tool the page doesn't know is 'Used a tool', and no phrase ever holds a Tool's raw name", () => {
    for (const name of ["unknown.tool", "", "tonic.profile ", "__proto__", "constructor", "<script>"]) expect(toolPhrase(name, "Example Owner")).toBe("Used a tool");
    for (const [name, phrase] of Object.entries(phrasesFor("Example Owner"))) {
      expect(phrase).not.toContain(name);
      expect(phrase).not.toMatch(/[._]/);
    }
  });

  it("then the page's map holds exactly the known Tools", () => {
    expect(Object.keys(phrasesFor("X")).sort()).toEqual(Object.keys(TOOL_PHRASES).sort());
  });
});
