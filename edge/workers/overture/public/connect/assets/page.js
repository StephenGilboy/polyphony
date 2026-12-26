// Progressive enhancement for Overture's pages (D-80): without it nothing is
// missing but the copy buttons and the accent picker, which start hidden.
// Text goes in with textContent only; the one localStorage key is written
// only when the visitor picks an accent.
(() => {
  const ACCENTS = ["indigo","blue","sky","violet","orange"];
  const KEY = "overture-accent";

  const url = document.getElementById("mcp-url");
  const button = document.getElementById("copy-url");
  const status = document.getElementById("copy-status");
  const clipboard = typeof navigator === "object" && navigator !== null ? navigator.clipboard : undefined;
  if (url && button && status && clipboard && typeof clipboard.writeText === "function") {
    button.hidden = false;
    button.addEventListener("click", () => {
      status.textContent = "";
      clipboard.writeText(url.textContent ?? "").then(
        () => {
          status.textContent = "Copied the address.";
        },
        () => {
          status.textContent = "Couldn't copy. Select the address and copy it by hand.";
        },
      );
    });
  }

  // Each example question's Copy button copies the question beside it.
  const questionStatus = document.getElementById("question-status");
  if (questionStatus && clipboard && typeof clipboard.writeText === "function") {
    for (const b of Array.from(document.querySelectorAll("[data-copy-from]"))) {
      const from = document.getElementById(b.dataset.copyFrom ?? "");
      if (!from) continue;
      b.hidden = false;
      b.addEventListener("click", () => {
        questionStatus.textContent = "";
        clipboard.writeText(from.textContent ?? "").then(
          () => {
            questionStatus.textContent = "Copied the question.";
          },
          () => {
            questionStatus.textContent = "Couldn't copy. Select the question and copy it by hand.";
          },
        );
      });
    }
  }

  const picker = document.getElementById("accent-picker");
  if (!picker) return;
  const choices = Array.from(document.querySelectorAll("[data-accent-choice]"));
  const mark = () => {
    const current = document.documentElement.dataset.accent ?? ACCENTS[0];
    for (const c of choices) c.setAttribute("aria-pressed", String(c.dataset.accentChoice === current));
  };
  for (const c of choices) {
    c.addEventListener("click", () => {
      const pick = c.dataset.accentChoice;
      if (typeof pick !== "string" || !ACCENTS.includes(pick)) return;
      document.documentElement.dataset.accent = pick;
      try {
        window.localStorage.setItem(KEY, pick);
      } catch {
        // Storage unavailable: the pick lasts for this page only.
      }
      mark();
    });
  }
  mark();
  picker.hidden = false;
})();
