// Stands in for the Workers runtime's `cloudflare:workers` module when the
// probe is tested under node (INFRA-0005): only what the OAuth library
// imports.
export class WorkerEntrypoint {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
}
