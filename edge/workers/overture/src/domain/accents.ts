// The accent set (D-88): the visitor's pick, stored only in their browser.
// The first is the default. public/connect/assets/accent.js and page.js
// carry the same list and key; a test holds them equal.
export const ACCENTS = ["indigo", "blue", "sky", "violet", "orange"] as const;
export type Accent = (typeof ACCENTS)[number];
export const DEFAULT_ACCENT: Accent = "indigo";
export const ACCENT_STORAGE_KEY = "overture-accent";
