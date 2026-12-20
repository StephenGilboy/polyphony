// Motifs that misbehave when the probe asks for their manifest (CAD-0006
// PR 2). The `registry` test project binds each one as MOTIF_<NAME>, beside
// the real Echo and Tonic, so the Worker's own env (and so the registry's)
// holds them. Plain JS: no imports beyond the runtime's own.
import { WorkerEntrypoint } from "cloudflare:workers";

const manifest = (motif, contract, extra = {}) => JSON.stringify({ motif, contract, tools: [], ...extra });

/** Answers only long after any probe timeout. */
export class HangingManifestMotif extends WorkerEntrypoint {
  async manifest() {
    await new Promise((resolve) => setTimeout(resolve, 10_000));
    return manifest("hanging", this.env.CONTRACT);
  }
}

/** Throws with internal detail that must never reach storage or the log. */
export class ThrowingManifestMotif extends WorkerEntrypoint {
  async manifest() {
    throw new Error("internal detail: db at 10.0.0.7 refused the password hunter2");
  }
}

/** A well-formed manifest padded to 4 MiB, far over Counterpoint's limit. */
export class HugeManifestMotif extends WorkerEntrypoint {
  async manifest() {
    return manifest("huge", this.env.CONTRACT, { padding: "p".repeat(4 * 1024 * 1024) });
  }
}

/** Short, but nested far past Counterpoint's depth limit. */
export class DeepManifestMotif extends WorkerEntrypoint {
  async manifest() {
    return "[".repeat(50_000);
  }
}

/** A manifest with a lone surrogate: text that isn't well-formed UTF-16. */
export class IllFormedManifestMotif extends WorkerEntrypoint {
  async manifest() {
    return `${manifest("broken", this.env.CONTRACT)}\ud800`;
  }
}

/** Answers with something that isn't text at all. */
export class NotTextManifestMotif extends WorkerEntrypoint {
  async manifest() {
    return 42;
  }
}

/** A good manifest, bound as MOTIF_CADENCE: the reserved id. */
export class CadenceNamedMotif extends WorkerEntrypoint {
  async manifest() {
    return manifest("cadence", this.env.CONTRACT);
  }
}

export default { fetch: () => new Response("probe motifs", { status: 404 }) };
