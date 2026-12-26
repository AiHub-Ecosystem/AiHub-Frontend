import { readEmbedOptions } from "./embed-session.js";
import { createSessionApi } from "./session-api.js";
import { createSessionMode } from "./session-mode.js";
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

const embed = readEmbedOptions(window.location.search, window.location.hash);
const parentOrigin = embed.parentOrigin;

function showNotice(text: string): void {
  if (!notice) {
    return;
  }
  notice.textContent = text;
  notice.hidden = text === "";
  sendResize();
}

const view = {
  render: (snapshot: Parameters<typeof render>[1]) =>
    render(root, snapshot, handlers),
  notice: showNotice,
  feedback: (questionNo: number, summary: string, text: string) => {
    renderFeedback(root, questionNo, summary, text);
    sendResize();
  },
  history: (attempts: Parameters<typeof renderHistory>[1]) => {
    if (history) {
      renderHistory(history, attempts);
      sendResize();
    }
  },
};

const send = createSender(
  (envelope, targetOrigin) => window.parent.postMessage(envelope, targetOrigin),
  parentOrigin,
  () => relaySession.currentRevision,
  () => relaySession.tooLarge()
);

/**
 * A failed load offers one button that tries again. It lives beside the
 * exercise so the learner never has to reload the frame.
 */
function showLoadFailure(text: string, canRetry: boolean): void {
  const message = document.createElement("p");
  message.textContent = text;
  root.replaceChildren(message);
  if (canRetry) {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => sessionMode?.load());
    root.append(retry);
  }
  sendResize();
}

/** Session mode calls AIHUB itself; the relay mode carries every message. */
const sessionMode = embed.sessionMode
  ? createSessionMode({
      api: createSessionApi({
        fetchImpl: (input, init) => fetch(input, init),
        token: embed.token ?? "",
      }),
      view,
      post: (message) => {
        if (parentOrigin) {
          window.parent.postMessage(message, parentOrigin);
        }
      },
      // Session mode has no revision: the exercise came over HTTP, not an
      // `init`, so every message it sends carries 0 (ADR-0283 decision 17).
      revision: () => 0,
      onLoadFailed: showLoadFailure,
    })
  : null;

const relaySession = new Session(send, view);
/** Whichever mode this URL chose owns the answers and the submit. */
const active = sessionMode?.session ?? relaySession;

const handlers = {
  answer: (questionNo: number, value: unknown) =>
    active.answer(questionNo, value),
  grade: (questionNo: number) => active.grade(questionNo),
  submit: () => active.submit(),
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
  // Session mode ignores every parent message, `init` and results included
  // (ADR-0283 decision 17); the exercise came from AIHUB, not from the host.
  if (sessionMode || !parentOrigin || event.origin !== parentOrigin) {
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
  relaySession.accept(
    parsed.message.type,
    parsed.message.revision,
    parsed.message.payload,
    parsed.message.correlation_id
  );
});

if (sessionMode) {
  if (!embed.token) {
    root.textContent = "This practice link is missing its session token.";
  } else {
    window.addEventListener("resize", sendResize);
    sessionMode.load();
  }
} else if (!parentOrigin) {
  root.textContent = "This practice item cannot be loaded.";
} else {
  send("ready", {});
  window.addEventListener("resize", sendResize);
}
