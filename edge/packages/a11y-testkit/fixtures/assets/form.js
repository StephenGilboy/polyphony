// The fixture form's client side (D-123): the same checks and the same error
// page as the server's answer, built with DOM calls only (Trusted Types).
// data-defect on the form switches on one defect for a defect fixture.
const form = document.querySelector("form[data-fixture-form]");

const RULES = [
  { name: "email", label: "Email", ok: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), message: "Enter an address like name@example.com" },
  { name: "code", label: "Sign-in code", ok: (v) => /^[0-9]{6}$/.test(v), message: "Enter the six digits from your authenticator app" },
];

/** Refused submits so far: the focus-back defect gets only the first one wrong. */
let refusals = 0;

function clearErrors() {
  document.getElementById("error-summary")?.remove();
  for (const rule of RULES) {
    const field = form.elements.namedItem(rule.name);
    document.getElementById(`${rule.name}-error`)?.remove();
    field.removeAttribute("aria-invalid");
    field.classList.remove("error-border");
    field.setAttribute("aria-describedby", `${rule.name}-hint`);
  }
}

function showErrors(failed, defect) {
  if (defect === "colour-only") {
    for (const rule of failed) form.elements.namedItem(rule.name).classList.add("error-border");
    return;
  }
  const summary = document.createElement("div");
  summary.className = "summary";
  summary.id = "error-summary";
  summary.tabIndex = -1;
  summary.setAttribute("aria-labelledby", "error-summary-title");
  const title = document.createElement("h2");
  title.id = "error-summary-title";
  title.textContent = "There is a problem";
  const list = document.createElement("ul");
  for (const rule of failed) {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = `#${rule.name}`;
    link.textContent = `${rule.label}: ${rule.message}`;
    item.append(link);
    list.append(item);
    const field = form.elements.namedItem(rule.name);
    const error = document.createElement("p");
    error.className = "error";
    error.id = `${rule.name}-error`;
    error.dataset.error = "";
    error.textContent = rule.message;
    field.closest(".field").append(error);
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", `${rule.name}-hint ${rule.name}-error`);
  }
  summary.append(title, list);
  form.before(summary);
  if (defect === "lose-input") for (const rule of failed) form.elements.namedItem(rule.name).value = "";
  if (defect === "focus-back" && refusals++ === 0) form.elements.namedItem("code").focus();
  else if (defect !== "no-focus") summary.focus();
}

if (form) {
  const defect = form.dataset.defect ?? "";
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearErrors();
    const failed = RULES.filter((rule) => !rule.ok(form.elements.namedItem(rule.name).value));
    if (failed.length > 0) showErrors(failed, defect);
  });
  const code = form.elements.namedItem("code");
  if (defect === "block-paste") code.addEventListener("paste", (event) => event.preventDefault());
  if (defect === "block-beforeinput") code.addEventListener("beforeinput", (event) => {
    if (event.inputType === "insertFromPaste") event.preventDefault();
  });
  if (defect === "refuse-paste") {
    // Throws away text that arrives while no key is down, as a paste does.
    let keyed = false;
    code.addEventListener("keydown", () => (keyed = true));
    code.addEventListener("keyup", () => (keyed = false));
    code.addEventListener("input", () => {
      if (!keyed) code.value = "";
    });
  }
}
