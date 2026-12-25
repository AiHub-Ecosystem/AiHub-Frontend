import { createSender } from "./envelope.js";
import { isInboundType, parseEnvelope } from "./protocol.js";
import { render, renderFeedback, renderHistory } from "./render.js";
import { Session } from "./session.js";

const rootElement = document.getElementById("app");
if (!rootElement) {
  throw new Error("missing #app");
}
const root: HTMLElement = rootElement;
const notice = document.getElementById("notice");
const history = document.getElementById("history");

function validParentOrigin(): string | null {
  const value = new URLSearchParams(window.location.search).get("parent");
  if (!value) {
    return null;
  }
  try {
    return new URL(value).origin === value ? value : null;
  } catch {
    return null;
  }
}

const parentOrigin = validParentOrigin();

function showNotice(text: string): void {
  if (!notice) {
    return;
  }
  notice.textContent = text;
  notice.hidden = text === "";
  sendResize();
}

const send = createSender(
  (envelope, targetOrigin) => window.parent.postMessage(envelope, targetOrigin),
  parentOrigin,
  () => session.currentRevision,
  () => session.tooLarge()
);

const session = new Session(send, {
  render: (snapshot) => render(root, snapshot, handlers),
  notice: showNotice,
  feedback: (questionNo, summary, text) => {
    renderFeedback(root, questionNo, summary, text);
    sendResize();
  },
  history: (attempts) => {
    if (history) {
      renderHistory(history, attempts);
      sendResize();
    }
  },
});

const handlers = {
  answer: (questionNo: number, value: unknown) =>
    session.answer(questionNo, value),
  grade: (questionNo: number) => session.grade(questionNo),
  submit: () => session.submit(),
  resize: () => sendResize(),
};

function sendResize(): void {
  const width = Math.max(
    document.body?.scrollWidth ?? 0,
    document.documentElement.scrollWidth
  );
  const height = Math.max(
    document.body?.scrollHeight ?? 0,
    document.documentElement.scrollHeight
  );
  send("resize", { width, height });
}

window.addEventListener("message", (event: MessageEvent) => {
  if (!parentOrigin || event.origin !== parentOrigin) {
    return;
  }
  if (event.source !== window.parent) {
    return;
  }
  const parsed = parseEnvelope(event.data);
  if (parsed.kind === "drop") {
    return;
  }
  if (parsed.kind === "unsupported_version") {
    send(
      "error",
      { code: "UNSUPPORTED_VERSION", retryable: false, retry_after_ms: null },
      { correlationId: parsed.messageId, revision: parsed.revision }
    );
    return;
  }
  if (!isInboundType(parsed.message.type)) {
    return;
  }
  session.accept(
    parsed.message.type,
    parsed.message.revision,
    parsed.message.payload,
    parsed.message.correlation_id
  );
});

if (!parentOrigin) {
  root.textContent = "This practice item cannot be loaded.";
} else {
  send("ready", {});
  window.addEventListener("resize", sendResize);
}
