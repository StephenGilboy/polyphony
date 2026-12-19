// Generated from crates/antiphon-wasm/schema/sender_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A sender as the Worker passes it: `{"verified": SubjectId}` (built only
 * from `Subject::verified()`, FU-320) or `{"chat": chat session}`. One key,
 * once; anything else is `InvalidSender`.
 */
export type SenderWire =
  | {
      verified: string;
    }
  | {
      chat: string;
    };
