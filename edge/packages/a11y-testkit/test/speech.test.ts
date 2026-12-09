// ACC-0003 (acceptance 5): what a real or virtual screen reader says on a
// heading, landmark or Tab walk, held to the stops the page's accessibility
// tree declares, by role and name, never by exact wording.
import { describe, expect, it } from "vitest";
import { findingKey } from "../src/findings.ts";
import { checkFormHeard, compareStops, defectMismatches, fold, keepFirstTry, matchesStop, type Stop, type WalkWhere } from "../src/speech.ts";
import { VOCAB } from "../src/speech-vocab.ts";

const where = (reader: WalkWhere["reader"], walk: WalkWhere["walk"]): WalkWhere => ({ reader, walk, page: "/", mode: reader });
const keys = (fs: readonly { check: string; rule: string; page: string; selector: string }[]) => fs.map(findingKey);

const HEADINGS: Stop[] = [
  { role: "heading", level: 1, name: "Trial chat" },
  { role: "heading", level: 2, name: "Ask the trial" },
];
const LANDMARKS: Stop[] = [
  { role: "banner", name: "" },
  { role: "navigation", name: "Main" },
  { role: "main", name: "" },
  { role: "contentinfo", name: "" },
];
const TAB: Stop[] = [
  { role: "link", name: "Skip to content" },
  { role: "textbox", name: "Your question" },
  { role: "button", name: "Ask" },
];

describe("fold", () => {
  it("given a name with different case, spacing and the punctuation a reader adds, then it folds to the same words", () => {
    expect(fold("  Ask the   TRIAL, ")).toBe("ask the trial");
    expect(fold("Trial chat.")).toBe(fold("trial chat"));
  });

  it("given an address as written and as NVDA speaks it, then they fold to the same words", () => {
    expect(fold("Enter an address like name@example.com")).toBe(fold("Enter an address like name at example dot com"));
    expect(fold("Six digits. Enter the six digits")).toBe("six digits enter the six digits");
  });
});

describe("matching one phrase to one stop, per reader's vocabulary", () => {
  it("given VoiceOver's and NVDA's heading phrases, then each matches its heading by level and name", () => {
    expect(matchesStop("heading level 1 Trial chat", HEADINGS[0] as Stop, VOCAB.voiceover)).toBe("match");
    expect(matchesStop("main landmark, Trial chat, heading, level 1", HEADINGS[0] as Stop, VOCAB.nvda)).toBe("match");
    expect(matchesStop("heading, Trial chat, level 1", HEADINGS[0] as Stop, VOCAB.virtual)).toBe("match");
    // The right name at the wrong level is a role difference.
    expect(matchesStop("heading level 3 Trial chat", HEADINGS[0] as Stop, VOCAB.voiceover)).toBe("role");
  });

  it("given landmarks with and without names, then each reader's words for the role are understood", () => {
    expect(matchesStop("Main navigation", LANDMARKS[1] as Stop, VOCAB.voiceover)).toBe("match");
    expect(matchesStop("navigation landmark, Main", LANDMARKS[1] as Stop, VOCAB.nvda)).toBe("match");
    expect(matchesStop("content information Trial footer group", LANDMARKS[3] as Stop, VOCAB.voiceover)).toBe("match");
    expect(matchesStop("content info landmark", LANDMARKS[3] as Stop, VOCAB.nvda)).toBe("match");
    expect(matchesStop("contentinfo", LANDMARKS[3] as Stop, VOCAB.virtual)).toBe("match");
    expect(matchesStop("banner", LANDMARKS[0] as Stop, VOCAB.voiceover)).toBe("match");
  });

  it("given a text field, then VoiceOver's \"edit text\" and NVDA's \"edit\" are both a textbox, and NVDA's clickable noise is ignored", () => {
    expect(matchesStop("Your question edit text main", TAB[1] as Stop, VOCAB.voiceover)).toBe("match");
    expect(matchesStop("Your question, edit, blank", TAB[1] as Stop, VOCAB.nvda)).toBe("match");
    // VoiceOver calls an input of type email an "email field" (this branch's real runs).
    expect(matchesStop("Your question (required) We reply to this address. required invalid data email field main", TAB[1] as Stop, VOCAB.voiceover)).toBe("match");
    expect(matchesStop("clickable, Ask, button", TAB[2] as Stop, VOCAB.nvda)).toBe("match");
    expect(matchesStop("Ask button. You are currently on a button. To click this button, press Control-Option-Space.", TAB[2] as Stop, VOCAB.voiceover)).toBe("match");
  });

  it("given a phrase with the right role but another name, then it is a name difference; with neither, no match", () => {
    expect(matchesStop("heading level 2 Beta", { role: "heading", level: 2, name: "Gamma" }, VOCAB.voiceover)).toBe("name");
    expect(matchesStop("Ask button", TAB[1] as Stop, VOCAB.voiceover)).toBe("none");
  });
});

describe("compareStops", () => {
  it("given NVDA stopping on an unnamed form, which it calls a section, then that stop is its quirk and nothing is found", () => {
    expect(compareStops(LANDMARKS, ["banner landmark, Fixture", "Main, navigation landmark", "main landmark, Trial chat, heading, level 1", "section, Your question", "content info landmark", "no next landmark"], VOCAB.nvda, where("nvda", "landmarks"))).toEqual([]);
  });

  it("given a walk that starts inside the first landmark (nothing comes before it), then that landmark counts as reached, and only then", () => {
    const view: Stop[] = [{ role: "main", name: "" }];
    expect(compareStops(view, ["no next landmark"], VOCAB.nvda, where("nvda", "landmarks"), { arrival: "heading, level 1, Clean view", startsInFirst: true })).toEqual([]);
    expect(compareStops(view, ["no next landmark"], VOCAB.nvda, where("nvda", "landmarks"), { arrival: "heading, level 1, Clean view" }).map((f) => f.rule)).toEqual(["missing-stop"]);
    expect(compareStops(view, ["main", "end of main"], VOCAB.virtual, where("virtual", "landmarks"), { startsInFirst: true })).toEqual([]);
  });

  it("given the virtual reader stopping on an unnamed form, which the tree declares no landmark, then that stop is its quirk and nothing is found", () => {
    expect(compareStops(LANDMARKS, ["banner", "navigation, Main", "main", "form", "contentinfo"], VOCAB.virtual, where("virtual", "landmarks"))).toEqual([]);
    expect(compareStops(LANDMARKS, ["banner", "Main navigation", "main", "form", "content information"], VOCAB.voiceover, where("voiceover", "landmarks")).map((f) => f.rule)).toEqual(["extra-stop"]);
  });

  it("given every stop heard in order, then nothing is found, whatever the case and spacing", () => {
    expect(compareStops(HEADINGS, ["heading level 1 TRIAL   chat", "heading level 2 ask the trial", "Last heading heading level 2 Ask the trial"], VOCAB.voiceover, where("voiceover", "headings"))).toEqual([]);
    expect(compareStops(HEADINGS, ["main landmark, Trial chat, heading, level 1", "Ask the trial, heading, level 2", "no next heading"], VOCAB.nvda, where("nvda", "headings"))).toEqual([]);
  });

  it("given a missing landmark, then it is sr:missing-stop at its index", () => {
    const f = compareStops(LANDMARKS, ["banner", "Main navigation", "content information"], VOCAB.voiceover, where("voiceover", "landmarks"));
    expect(keys(f)).toEqual(["sr:missing-stop on / at landmarks[2]"]);
    expect(f[0]?.mode).toBe("voiceover");
  });

  it("given a stop the page doesn't declare, then it is sr:extra-stop", () => {
    expect(keys(compareStops(HEADINGS, ["heading level 1 Trial chat", "heading level 2 Something else entirely", "heading level 2 Ask the trial"], VOCAB.voiceover, where("voiceover", "headings")))).toEqual([
      "sr:extra-stop on / at headings[1]",
    ]);
  });

  it("given two stops heard the other way round, then it is sr:order", () => {
    expect(keys(compareStops(TAB, ["Skip to content link", "Ask button", "Your question edit text"], VOCAB.voiceover, where("voiceover", "tab")))).toEqual(["sr:order on / at tab[1]"]);
  });

  it("given the right name with another role, then sr:role; the right role with another name, then sr:name", () => {
    expect(keys(compareStops(TAB, ["Skip to content link", "Your question, button", "Ask, button"], VOCAB.nvda, where("nvda", "tab")))).toEqual(["sr:role on / at tab[1]"]);
    // /expect-mismatch's headings: the page has h1 Alpha and h2 Beta; the hand-written stops say Gamma and Delta.
    const hand: Stop[] = [
      { role: "heading", level: 1, name: "Alpha" },
      { role: "heading", level: 2, name: "Gamma" },
      { role: "heading", level: 3, name: "Delta" },
    ];
    expect(keys(compareStops(hand, ["heading level 1 Alpha", "heading level 2 Beta", "Heading not found"], VOCAB.voiceover, where("voiceover", "headings")))).toEqual([
      "sr:name on / at headings[1]",
      "sr:missing-stop on / at headings[2]",
    ]);
  });

  it("given the phrase the reader said on arriving at the page, then it counts for the first stop if it matches and is ignored if not", () => {
    expect(compareStops(LANDMARKS, ["Main navigation", "main", "content information"], VOCAB.voiceover, where("voiceover", "landmarks"), { arrival: "banner Fixture" })).toEqual([]);
    expect(compareStops(HEADINGS, ["heading level 1 Trial chat", "heading level 2 Ask the trial"], VOCAB.voiceover, where("voiceover", "headings"), { arrival: "Guidepup Marker" })).toEqual([]);
  });

  it("given each finding, then its message names the reader, the walk, the index and the phrase heard", () => {
    const [f] = compareStops(HEADINGS, ["heading level 1 Trial chat", "heading level 2 Beta"], VOCAB.voiceover, where("voiceover", "headings"));
    expect(f?.message).toMatch(/VoiceOver/);
    expect(f?.message).toMatch(/heading walk/);
    expect(f?.message).toMatch(/heading level 2 Beta/);
  });
});

describe("the form heard after submit", () => {
  it("given the summary's name heard after submit and each message on focus, then nothing is found", () => {
    expect(checkFormHeard({ afterSubmit: ["There is a problem, group"], summary: "There is a problem", fields: [{ selector: "#email", message: "Enter an address like name@example.com", heard: "Email (required), edit, invalid entry, Enter an address like name@example.com" }] }, where("nvda", "tab"))).toEqual([]);
  });

  it("given no summary heard and a message not spoken on focus, then sr:summary-unheard and sr:message-unheard", () => {
    const f = checkFormHeard({ afterSubmit: ["Send button"], summary: "There is a problem", fields: [{ selector: "#code", message: "Enter the six digits", heard: "Sign-in code edit text" }] }, where("voiceover", "tab"));
    expect(keys(f)).toEqual(["sr:summary-unheard on / at There is a problem", "sr:message-unheard on / at #code"]);
  });
});

describe("keepFirstTry: of two tries at a walk the reader ended early, the better one counts", () => {
  const hand: Stop[] = [
    { role: "heading", level: 1, name: "Alpha" },
    { role: "heading", level: 2, name: "Gamma" },
    { role: "heading", level: 3, name: "Delta" },
  ];
  const vo = (heard: string[]) => compareStops(hand, heard, VOCAB.voiceover, where("voiceover", "headings"), { arrival: "main" });

  it("given fewer findings on one try, then that try counts", () => {
    expect(keepFirstTry(vo(["heading level 1 Alpha", "heading level 2 Beta", "Last heading heading level 2 Beta"]), vo(["Heading not found"]))).toBe(true);
    expect(keepFirstTry(vo(["Heading not found"]), vo(["heading level 1 Alpha", "heading level 2 Beta", "Last heading heading level 2 Beta"]))).toBe(false);
  });

  it("given as many findings on each, then the try that reached more stops counts, whichever came first (VoiceOver, run 48197700014)", () => {
    // Both give two findings, but the second never reached Beta: a stop it missed is not a stop misnamed.
    const reached = vo(["heading level 1 Alpha", "heading level 2 Beta", "Last heading heading level 2 Beta"]);
    const stalled = vo(["Heading not found", "heading level 1 Alpha", "Last heading heading level 1 Alpha"]);
    expect(reached).toHaveLength(stalled.length);
    expect(keepFirstTry(reached, stalled)).toBe(true);
    expect(keepFirstTry(stalled, reached)).toBe(false);
  });

  it("given the same findings on each, then the second try counts", () => {
    const one = vo(["heading level 1 Alpha", "heading level 2 Beta", "Last heading heading level 2 Beta"]);
    expect(keepFirstTry(one, one)).toBe(false);
  });

  it("given a try that reached more stops but found more besides, then fewer findings still wins", () => {
    const more = vo(["heading level 1 Alpha", "heading level 2 Beta", "heading level 2 Other", "Last heading heading level 2 Other"]);
    const fewer = vo(["heading level 1 Alpha", "Last heading heading level 1 Alpha"]);
    expect(more.length).toBeGreaterThan(fewer.length);
    expect(keepFirstTry(more, fewer)).toBe(false);
  });
});

describe("defectMismatches: a defect fixture finds what it must, and only what it may", () => {
  const f = (rule: string, selector: string) => ({ check: "sr", rule, page: "/", mode: "nvda", selector, help: "", message: "" });

  it("given exactly the findings it must give, by key or by name, then nothing is left over", () => {
    expect(defectMismatches([f("announce-count", "P1")], ["sr:announce-count on / at P1"], [])).toEqual([]);
    expect(defectMismatches([f("announce-unexpected", "The"), f("announce-unexpected", "The fixture")], ["sr:announce-unexpected"], [])).toEqual([]);
  });

  it("given a finding it may give, then it is allowed; one it may not, or a must that is missing, is named", () => {
    expect(defectMismatches([f("announce-unexpected", "The"), f("announce-count", "P1")], ["sr:announce-unexpected"], ["sr:announce-count"])).toEqual([]);
    expect(defectMismatches([f("order", "tab[1]")], ["sr:announce-unexpected"], [])).toEqual(["missing: sr:announce-unexpected", "unexpected: sr:order on / at tab[1]"]);
    expect(defectMismatches([], [], [])).toEqual([]);
  });
});
