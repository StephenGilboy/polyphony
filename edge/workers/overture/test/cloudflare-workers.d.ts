// The part of workerd's `cloudflare:workers` module the tests use.
declare module "cloudflare:workers" {
  /** The Worker's bindings. */
  export const env: Readonly<Record<string, unknown>>;
}

/** The part of workerd's HTML parser the tests use. */
declare class HTMLRewriter {
  on(selector: string, handlers: { element?(e: { readonly tagName: string; readonly attributes: Iterable<[string, string]>; getAttribute(name: string): string | null }): void; text?(t: { readonly text: string }): void }): this;
  transform(r: Response): Response;
}
