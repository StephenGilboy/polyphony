// Vite's `?raw`: a file's text. fixes.test.ts reads the word lists of the injection net with it.
declare module "*?raw" {
  const text: string;
  export default text;
}
