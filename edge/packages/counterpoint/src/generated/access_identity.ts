// Generated from crates/counterpoint/schema/access_identity.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Who Access admitted, from a checked assertion.
 */
export type AccessIdentity =
  | {
      /**
       * The service token's client id.
       */
      client_id: string;
      kind: "ServiceToken";
    }
  | {
      /**
       * The email address, as Access gives it.
       */
      email: string;
      kind: "User";
    };
