// Run by test/node/node-entry.test.ts under the pinned Node, with no flags:
// loads @polyphony/fugue through its `node` condition and prints where it
// resolved and the shared scenario's answers.
import { scenario } from "./scenario.ts";

process.stdout.write(JSON.stringify({ resolved: import.meta.resolve("@polyphony/fugue"), answers: await scenario() }));
