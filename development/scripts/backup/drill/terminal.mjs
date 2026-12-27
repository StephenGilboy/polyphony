// The drill's terminal. From the moment it is opened nothing typed or pasted
// is ever shown, because the first thing asked for is a recovery key: what
// comes while no question is open is thrown away, and so is what is still
// waiting when the drill ends, before the shell could read it.

/** Its message is the drill's own words: it can be shown after copies have been opened. */
export class DrillError extends Error {}

export const STOPPED = "stopped, as asked";
const CTRL_C = "\x03";
const CTRL_D = "\x04";
/** Nothing has come for this long: a paste has arrived whole. */
const QUIET_MS = 150;
/** The same before the shell gets the terminal back, where a late paste would be shown and run. */
const LAST_QUIET_MS = 1000;

/**
 * Takes `input`, a terminal, over. `interrupted` is called at Ctrl-C, which
 * the terminal no longer turns into a signal. -> { ask, close }.
 */
export function openTerminal({ input, output, interrupted }) {
  let question = null;
  let gone = false;
  let lastByte = 0;
  const answer = (error) => {
    const q = question;
    question = null;
    if (q === null) return;
    output.write("\n");
    if (error === undefined) q.resolve(q.typed.trim());
    else q.reject(error);
  };
  const onData = (text) => {
    lastByte = Date.now();
    if (text.includes(CTRL_C)) return interrupted();
    if (question === null) return;
    // The marks some terminals put round a paste, then the arrow keys and their like.
    for (const c of text.replace(/\x1b\[[0-9;]*[A-Za-z~]/g, "")) {
      // The rest of the text after an Enter belongs to no question.
      if (c === "\r" || c === "\n") return answer();
      if (c === CTRL_D) return answer(new DrillError(STOPPED));
      if (c === "\x7f" || c === "\b") question.typed = question.typed.slice(0, -1);
      else if (c === "\x15") question.typed = "";
      else if (c >= " ") question.typed += c;
    }
  };
  const onGone = () => {
    gone = true;
    answer(new DrillError(STOPPED));
  };
  input.setRawMode(true);
  input.setEncoding("utf8");
  input.on("data", onData);
  for (const e of ["end", "close", "error"]) input.on(e, onGone);
  input.resume();

  /** Waits until nothing more is coming; `onData` throws it away. */
  const drain = async (quiet) => {
    lastByte = Date.now();
    while (!gone && Date.now() - lastByte < quiet) await new Promise((r) => setTimeout(r, 20));
  };
  return {
    /** Asks for one line, which is never shown. */
    async ask(text) {
      await drain(QUIET_MS);
      if (gone) throw new DrillError(STOPPED);
      return new Promise((resolve, reject) => {
        question = { resolve, reject, typed: "" };
        output.write(text);
      });
    },
    async close() {
      question = null;
      await drain(LAST_QUIET_MS);
      input.off("data", onData);
      input.pause();
      if (!gone) input.setRawMode(false);
    },
  };
}
