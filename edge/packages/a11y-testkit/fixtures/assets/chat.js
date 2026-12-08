// The fixture chat (D-122): the answer streams into an aria-busy article,
// which is not a live region; one polite status region announces
// "Answering", each Tool line, each paragraph once it is complete, then
// "Answer complete", with a queue that speaks at most once a second. Focus
// stays in the question box (the blur defect takes it away). data-chat on
// the section switches on one defect; data-endpoint makes it read its answer
// from the Worker in one burst.
const chat = document.querySelector("section[data-chat]");

const TOOL = "Looked up the profile";
const ANSWER = "The fixture answers in two short paragraphs.\n\nThis is the second one, and it is complete.";
const GAP_MS = 1000;
const TOKEN_MS = 50;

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
    status.textContent = next;
    speaking = true;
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
    return {
      tool(line) {
        speak(line);
      },
      token(t) {
        if (t === "\n\n") {
          if (paragraph) speak(text);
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
    if (mode === "blur") input.blur();
    speak("Answering");
    const sink = answer(question);
    const endpoint = section.dataset.endpoint;
    if (endpoint) {
      fetch(endpoint, { method: "POST", body: question })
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
    events().forEach((e, i) => setTimeout(() => play(sink, [e]), (i + 1) * TOKEN_MS));
  });
}

if (chat) setup(chat);
