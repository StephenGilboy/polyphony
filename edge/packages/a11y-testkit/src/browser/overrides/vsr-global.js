// Only for an engine that refuses import() from an evaluated script: loads
// the pinned virtual screen reader as a module and hands it to the recorder.
import { virtual } from "./vsr.js";

window.__a11yVirtual = virtual;
