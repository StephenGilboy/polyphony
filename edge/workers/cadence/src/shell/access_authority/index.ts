// Staging's TokenAuthority (D-140): the Owner's agent signs in through an
// Access service token, which CAD-0010 maps to the Owner's Subject and a
// Grant. Until then it refuses every request.
//
// TODO(CAD-0010): replace this module, and only this module: map the
// verified `context.access` (a ServiceToken's client_id, FU-152) to the
// call context; never re-verify the assertion or read CF-Access-* headers.
import type { TokenAuthority } from "../authority.ts";

export function accessAuthority(): TokenAuthority {
  return {
    async authenticate() {
      return { ok: false, status: 401 };
    },
  };
}
