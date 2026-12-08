// How each screen reader words a role (ACC-0003): VoiceOver and NVDA in
// English, the hosted runners' language, and the virtual reader, which says
// ARIA role names. Matching is by these words and the accessible name, never
// by a reader's exact phrasing. Pure data.

export type ReaderId = "voiceover" | "nvda" | "virtual";

export interface Vocab {
  readonly reader: ReaderId;
  /** The reader's name for people, in findings. */
  readonly label: string;
  /** Per ARIA role, the folded word sequences that announce it (any one will do). */
  readonly roles: Readonly<Record<string, readonly string[]>>;
  /** Phrases that end a walk ("no next heading"), not stops; tested on the folded phrase. */
  readonly end: readonly RegExp[];
  /** Spans removed before matching (hints, "clickable"); tested on the raw phrase. */
  readonly noise: readonly RegExp[];
  /**
   * Phrases this reader stops on that the accessibility tree declares no
   * stop for, a known quirk of the reader rather than of the page; dropped
   * before comparing. Tested on the folded phrase.
   */
  readonly notStops: readonly RegExp[];
  /**
   * Whole sentences the reader says by itself, after a pause, about the item
   * in its cursor (VoiceOver's usage hints), never taken from the page. In a
   * live stream a heard phrase that is exactly one of these (folded) is the
   * reader's own and is not counted; anything longer or different still is.
   */
  readonly usageHints: readonly string[];
}

const common = {
  heading: ["heading"],
  link: ["link"],
  button: ["button"],
  radio: ["radio button"],
  checkbox: ["checkbox", "check box"],
  combobox: ["combo box", "combobox", "pop up button", "popup button"],
  search: ["search"],
} as const;

export const VOCAB: Readonly<Record<ReaderId, Vocab>> = {
  voiceover: {
    reader: "voiceover",
    label: "VoiceOver",
    roles: {
      ...common,
      textbox: ["edit text", "text field", "email field", "search text field", "secure edit text"],
      banner: ["banner"],
      navigation: ["navigation"],
      main: ["main"],
      contentinfo: ["content information"],
      complementary: ["complementary"],
      region: ["region"],
      form: ["form"],
      group: ["group"],
    },
    end: [/^$/, /^last (heading|landmark|item)\b/, /^(heading|landmark) not found\b/, /^end of /],
    notStops: [],
    // The hint for the chat's question box, which has focus before Enter; it
    // can come after the capture starts (seen in CI, ACC-0003).
    usageHints: ["You are currently on a text field. To enter text in this field, type."],
    noise: [/\byou are currently (on|in) [\s\S]*$/i, /\bto (click|activate|enter|select|interact)\b[\s\S]*$/i],
  },
  nvda: {
    reader: "nvda",
    label: "NVDA",
    roles: {
      ...common,
      textbox: ["edit", "editable text"],
      banner: ["banner landmark", "banner"],
      navigation: ["navigation landmark", "navigation"],
      main: ["main landmark"],
      contentinfo: ["content info landmark", "content information landmark", "content info"],
      complementary: ["complementary landmark", "complementary"],
      region: ["region"],
      form: ["form landmark", "form"],
      group: ["grouping", "group"],
    },
    end: [/^$/, /^no (next|previous) (heading|landmark)\b/],
    // NVDA's landmark key stops on every <form>, named or not, and calls an
    // unnamed one a "section" with its first field's label; HTML-AAM makes a
    // form a landmark only when it has a name, as the tree has it.
    notStops: [/^section\b/],
    // NVDA speaks no delayed usage hints: what it says on focus comes at
    // once, before Enter, and is the baseline the stream drops.
    usageHints: [],
    noise: [/\bclickable\b/gi],
  },
  virtual: {
    reader: "virtual",
    label: "the virtual reader",
    roles: {
      ...common,
      radio: ["radio"],
      textbox: ["textbox"],
      banner: ["banner"],
      navigation: ["navigation"],
      main: ["main"],
      contentinfo: ["contentinfo"],
      complementary: ["complementary"],
      region: ["region"],
      form: ["form"],
      group: ["group"],
    },
    end: [/^$/, /^end of /, /^no (next|previous)\b/],
    noise: [],
    // The virtual reader's landmark command stops on every <form>, named or
    // not; HTML-AAM makes a form a landmark only when it has a name, as the
    // tree (and so the expected stops) has it.
    notStops: [/^form$/],
    usageHints: [],
  },
};
