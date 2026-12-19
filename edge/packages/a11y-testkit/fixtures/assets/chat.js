// The fixture chat (D-122): the answer streams into an aria-busy article,
// which is not a live region; one polite status region announces
// "Answering", each Tool line, each paragraph once it is complete, then
// "Answer complete", with a queue that speaks at most once a second. Focus
// stays in the question box (the blur defect takes it away). data-chat on
// the section switches on one defect; data-endpoint makes it read its answer
// from the Worker in one burst; data-session makes it first ask the site's
// human-check stub (window.fixtureHuman, a /__site/ script) for a token and
// post it to a session endpoint, as a real chat does. ACC-0003's repeat defects say the first
// paragraph again: right after itself (repeat-adjacent) or after the second
// (repeat-apart). The same text twice in a row is cleared, then set again a
// moment later, so the region really changes.
const chat = document.querySelector("section[data-chat]");

const TOOL = "Looked up the profile";
const ANSWER = "The fixture answers in two short paragraphs.\n\nThis is the second one, and it is complete.";
const GAP_MS = 1000;
const TOKEN_MS = 50;
// The chatter defect's tokens come slower, so a real reader speaks some of
// the growing strings (VoiceOver spoke none of them at 50 ms in one of this
// branch's runs); four a second is still far more than the once a second
// D-122 allows.
const CHATTER_TOKEN_MS = 250;
const REFILL_MS = 50;

function setup(section) {
  const mode = section.dataset.chat ?? "clean";
  const status = document.getElementById("status");
  const chatter = document.getElementById("chatter");
  const turns = document.getElementById("turns");
  const ask = section.querySelector("form");
  const input = ask.elements.namedItem("question");

  const queue = [];
  let speaking = false;
  const pump = () => {
    const next = queue.shift();
    if (next === undefined) {
      speaking = false;
      return;
    }
    speaking = true;
    if (status.textContent === next) {
      status.textContent = "";
      setTimeout(() => {
        status.textContent = next;
      }, REFILL_MS);
    } else {
      status.textContent = next;
    }
    setTimeout(pump, GAP_MS);
  };
  const speak = (text) => {
    queue.push(text);
    if (!speaking) pump();
  };

  const turn = (heading) => {
    const article = document.createElement("article");
    const h = document.createElement("h3");
    h.textContent = heading;
    article.append(h);
    turns.append(article);
    return article;
  };

  function answer(question) {
    const asked = turn("You asked");
    const q = document.createElement("p");
    q.textContent = question;
    asked.append(q);
    const article = turn("Answer from Fixture");
    if (mode === "live-article") article.setAttribute("aria-live", "polite");
    else article.setAttribute("aria-busy", "true");
    let paragraph = null;
    let text = "";
    let first = null;
    return {
      tool(line) {
        speak(line);
      },
      token(t) {
        if (t === "\n\n") {
          if (paragraph) {
            speak(text);
            if (first === null) {
              first = text;
              if (mode === "repeat-adjacent") speak(text);
            }
          }
          paragraph = null;
          text = "";
          return;
        }
        if (!paragraph) {
          paragraph = document.createElement("p");
          article.append(paragraph);
        }
        text = text === "" ? t : `${text} ${t}`;
        paragraph.textContent = text;
        if (mode === "every-token") chatter.textContent = text;
        if (mode === "partial" && text.split(" ").length === 3) speak(text);
      },
      done() {
        if (paragraph) speak(text);
        if (mode === "repeat-apart" && first !== null) speak(first);
        article.removeAttribute("aria-busy");
        speak("Answer complete");
      },
    };
  }

  function events() {
    const out = [{ type: "tool", line: TOOL }];
    ANSWER.split("\n\n").forEach((p, i) => {
      if (i > 0) out.push({ type: "token", text: "\n\n" });
      for (const word of p.split(" ")) out.push({ type: "token", text: word });
    });
    out.push({ type: "done" });
    return out;
  }

  function play(sink, list) {
    for (const e of list) {
      if (e.type === "tool") sink.tool(e.line);
      else if (e.type === "token") sink.token(e.text);
      else sink.done();
    }
  }

  ask.addEventListener("submit", (event) => {
    event.preventDefault();
    const question = input.value;
    // Sending keeps focus in the question box, even from the send button.
    if (mode === "blur") input.blur();
    else input.focus();
    speak("Answering");
    const sink = answer(question);
    const endpoint = section.dataset.endpoint;
    const session = section.dataset.session;
    const opened = session
      ? fetch(session, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: window.fixtureHuman?.() ?? null }) })
          .then((r) => r.json())
          .then((answer) => answer.ok === true)
      : Promise.resolve(true);
    if (endpoint) {
      opened
        .then((ok) => (ok ? fetch(endpoint, { method: "POST", body: question }) : Promise.reject(new Error("no session"))))
        .then((r) => r.text())
        .then((body) => {
          const list = body
            .split("\n")
            .filter((line) => line.startsWith("data: "))
            .map((line) => JSON.parse(line.slice("data: ".length)));
          play(sink, list);
        });
      return;
    }
    const pace = mode === "every-token" ? CHATTER_TOKEN_MS : TOKEN_MS;
    events().forEach((e, i) => setTimeout(() => play(sink, [e]), (i + 1) * pace));
  });
}

if (chat) setup(chat);
