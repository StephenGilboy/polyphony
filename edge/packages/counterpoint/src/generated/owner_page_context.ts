// Generated from crates/counterpoint-wasm/schema/owner_page_context.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type SubjectId = string;

/**
 * Who a call from one of the Owner's pages is for, as it travels from the
 * Gateway's shell (CAD-0014, D-429). It names no Grant, Scope or Tool: those
 * come from the closed list, or from Fermata's answer.
 */
export interface OwnerPageContext {
  /**
   * Cadence's issuer in this environment, from config (D-104).
   */
  issuer: string;
  /**
   * The configured Owner, or null for none, when every call is refused.
   */
  owner?: SubjectId | null;
  /**
   * The request the call belongs to.
   */
  request: string;
  /**
   * Who the browser's Owner session stands for, as Fermata answered it.
   */
  subject: SubjectId | "chat";
}
