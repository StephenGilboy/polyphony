// The part of `cloudflare:test` FER-0004's tests use beside FER-0002's
// (test/storage/cloudflare-test.d.ts).
declare module "cloudflare:test" {
  export function createExecutionContext(): ExecutionContext;
  export function waitOnExecutionContext(ctx: ExecutionContext): Promise<void>;
}
