import { readEmbedOptions } from "./embed-session.js";
import { createSessionApi } from "./session-api.js";
import { createSessionMode, type SessionMode } from "./session-mode.js";
import { createSender, type Send } from "./envelope.js";
import { isInboundType, parseEnvelope, type Envelope } from "./protocol.js";
import {
  render,
  renderFeedback,
  renderHistory,
  renderQuestionImage,
  renderSubmitted,
  setSubmitting,
} from "./render.js";
import { Session, type SessionView } from "./session.js";
import type { Snapshot } from "./types.js";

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

const handlers = {
  answer: (questionNo: number, value: unknown) =>
    active.answer(questionNo, value),
  grade: (questionNo: number) => active.grade(questionNo),
  submit: () => active.submit(),
  retry: () => active.retry(),
  resize: () => sendResize(),
};

let lastSnapshot: Snapshot | null = null;
const cachedImages = new Map<number, { dataUrl: string | null; alt: string }>();

const view: SessionView = {
  render: (snapshot) => {
    if (snapshot !== lastSnapshot) {
      lastSnapshot = snapshot;
      cachedImages.clear();
    }
    render(
      root,
      snapshot,
      handlers,
      embed.sessionMode ? { sessionMode: true } : undefined
    );
    if (embed.sessionMode) {
      for (const [questionNo, image] of cachedImages) {
        renderQuestionImage(
          root,
          questionNo,
          image.dataUrl,
          image.alt,
          sendResize
        );
      }
      sendResize();
    }
  },
  notice: showNotice,
  feedback: (questionNo, summary, text) => {
    renderFeedback(root, questionNo, summary, text);
    sendResize();
  },
  setSubmitting: (submitting) => {
    setSubmitting(root, submitting);
  },
  submitted: (outcome) => {
    // Clear any in-flight submit notice so the result card is the sole status.
    showNotice("");
    renderSubmitted(root, outcome, handlers);
  },
  history: (attempts) => {
    if (history) {
      renderHistory(history, attempts);
      sendResize();
    }
  },
  image: (questionNo, dataUrl, alt) => {
    cachedImages.set(questionNo, { dataUrl, alt });
    renderQuestionImage(root, questionNo, dataUrl, alt, sendResize);
  },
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

const post = (envelope: Envelope, targetOrigin: string) =>
  window.parent.postMessage(envelope, targetOrigin);

/** One sender per mode: only its own messages carry its own revision. */
function senderFor(revision: () => number, onTooLarge: () => void): Send {
  return createSender(post, parentOrigin, revision, onTooLarge);
}

/**
 * A failed load offers one button that tries again. It lives beside the
 * exercise so the learner never has to reload the frame.
 */
function showLoadFailure(text: string, canRetry: boolean): void {
  showNotice("");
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
let send: Send;
let relaySession: Session | null = null;
let sessionMode: SessionMode | null = null;
let active: Session;

if (embed.sessionMode) {
  // Session mode has no revision: the exercise came over HTTP, not an `init`,
  // so every message it sends carries 0.
  send = senderFor(
    () => 0,
    () => undefined
  );
  sessionMode = createSessionMode({
    api: createSessionApi({
      fetchImpl: (input, init) => fetch(input, init),
      token: embed.token ?? "",
    }),
    view,
    send,
    onLoadFailed: showLoadFailure,
  });
  active = sessionMode.session;
} else {
  const relaySend = senderFor(
    () => relay.currentRevision,
    () => relay.tooLarge()
  );
  const relay = new Session(relaySend, view);
  send = relaySend;
  relaySession = relay;
  active = relay;
}

window.addEventListener("message", (event: MessageEvent) => {
  // Session mode ignores every parent message, `init` and results included;
  // the exercise came from AIHUB, not from the host.
  if (!relaySession || !parentOrigin || event.origin !== parentOrigin) {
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
  // Two session URLs differ only in the fragment, so setting `src` again
  // does not reload the document; the hash change is the only signal.
  window.addEventListener("hashchange", () => {
    window.location.reload();
  });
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
