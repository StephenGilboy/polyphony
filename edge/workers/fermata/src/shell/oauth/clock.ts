// Fermata's clock for OAuth decisions: whole seconds, as the library and
// Counterpoint count them.
export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
