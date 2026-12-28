// Wrangler hands a `.bin` import over as its bytes.
declare module "*.bin" {
  const bytes: ArrayBuffer;
  export default bytes;
}
