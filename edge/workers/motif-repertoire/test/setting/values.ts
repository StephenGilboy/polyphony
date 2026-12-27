// The values of REPERTOIRE_PROPOSE the Worker is started with, each in a copy
// of its own (vitest.config.ts): only the exact word opens handing in.
export const SETTINGS: readonly { readonly binding: string; readonly value: string | undefined; readonly open: boolean }[] = [
  { binding: "SET_OPEN", value: "open", open: true },
  { binding: "SET_CLOSED", value: "closed", open: false },
  { binding: "SET_MISSING", value: undefined, open: false },
  { binding: "SET_EMPTY", value: "", open: false },
  { binding: "SET_CASE", value: "Open", open: false },
  { binding: "SET_SPACE", value: "open ", open: false },
  { binding: "SET_TRUE", value: "true", open: false },
];
