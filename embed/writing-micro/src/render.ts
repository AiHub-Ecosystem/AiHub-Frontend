import {
  SHORT_WRITING_MAX_LENGTH,
  lettersForCount,
  listOptions,
  recordOptions,
  type AttemptSummary,
  type ExerciseType,
  type Snapshot,
  type SnapshotQuestion,
  type AnnotationSpan,
} from "./types.js";
import {
  coveredWords,
  isWordToken,
  rulesFor,
  spanForWordRange,
  tokenizeAnnotationText,
} from "./answers.js";
import { parseFeedback, type FeedbackRun } from "./feedback.js";

export interface RenderHandlers {
  answer(questionNo: number, value: unknown): void;
  grade(questionNo: number): void;
  submit(): void;
  resize(): void;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/** CSP allows data: images and same-origin relative paths only. */
export function allowedImageSource(
  value: unknown,
  base: string | undefined = globalThis.location?.href
): string | null {
  if (typeof value !== "string" || value === "" || !base) {
    return null;
  }
  if (value.startsWith("data:image/")) {
    return value;
  }
  // Resolve rather than pattern-match: the URL parser normalises "\" and
  // strips tabs, so "/\evil.com/x.png" and "/\t/evil.com/x.png" become
  // protocol-relative and must resolve to the embed's own origin here.
  try {
    return new URL(value, base).origin === new URL(base).origin ? value : null;
  } catch {
    return null;
  }
}

function labeledInput(
  type: "radio" | "checkbox",
  name: string,
  value: string,
  label: string,
  onChange: (checked: boolean) => void
): HTMLLabelElement {
  const wrapper = element("label");
  const input = element("input");
  input.type = type;
  input.name = name;
  input.value = value;
  input.addEventListener("change", () => onChange(input.checked));
  wrapper.append(input, document.createTextNode(` ${label}`));
  return wrapper;
}

function choiceControl(
  question: SnapshotQuestion,
  multiple: boolean,
  handlers: RenderHandlers
): HTMLElement {
  const group = element("div");
  group.className = "control";
  const name = `q-${question.questions_no}`;
  for (const [letter, text] of recordOptions(question)) {
    group.append(
      labeledInput(
        multiple ? "checkbox" : "radio",
        name,
        letter,
        `${letter}. ${text}`,
        () => {
          const value = multiple
            ? [
                ...group.querySelectorAll<HTMLInputElement>("input:checked"),
              ].map((input) => input.value)
            : letter;
          handlers.answer(
            question.questions_no,
            multiple && value.length === 0 ? undefined : value
          );
        }
      )
    );
  }
  return group;
}

function listControl(
  question: SnapshotQuestion,
  handlers: RenderHandlers
): HTMLElement {
  const group = element("div");
  group.className = "control";
  for (const text of listOptions(question)) {
    group.append(
      labeledInput(
        "radio",
        `q-${question.questions_no}`,
        text,
        text,
        (checked) => {
          if (checked) {
            handlers.answer(question.questions_no, text);
          }
        }
      )
    );
  }
  return group;
}

/** An `areaLimit` makes it a graded open answer; without one it is one line. */
function textControl(
  question: SnapshotQuestion,
  areaLimit: number | undefined,
  handlers: RenderHandlers
): HTMLElement {
  const group = element("div");
  group.className = "control";
  const input = element(areaLimit === undefined ? "input" : "textarea");
  if (input instanceof HTMLTextAreaElement) {
    input.rows = areaLimit! > SHORT_WRITING_MAX_LENGTH ? 14 : 6;
    input.maxLength = areaLimit!;
  } else {
    input.type = "text";
  }
  input.setAttribute(
    "aria-label",
    `Answer for question ${question.questions_no}`
  );
  input.addEventListener("input", () =>
    handlers.answer(question.questions_no, input.value)
  );
  group.append(input);
  if (areaLimit !== undefined) {
    const grade = element("button", "Grade answer");
    grade.type = "button";
    grade.addEventListener("click", () =>
      handlers.grade(question.questions_no)
    );
    group.append(grade);
  }
  return group;
}

function annotationControl(
  question: SnapshotQuestion,
  handlers: RenderHandlers
): HTMLElement {
  const box = element("div");
  box.className = "annotation-text";
  const tokens = tokenizeAnnotationText(question.text_for_annotation ?? "");
  let spans: AnnotationSpan[] = [];
  let anchor: number | null = null;
  const buttons: HTMLButtonElement[] = [];
  const paint = () => {
    const covered = coveredWords(tokens, spans);
    buttons.forEach((button, index) =>
      button.setAttribute(
        "aria-pressed",
        index === anchor || covered.has(index) ? "true" : "false"
      )
    );
  };
  for (const token of tokens) {
    if (!isWordToken(token)) {
      box.append(document.createTextNode(token.text));
      continue;
    }
    // Button order is words() order, the same index space spanForWordRange
    // and coveredWords use.
    const index = buttons.length;
    const word = element("button", token.text);
    word.type = "button";
    word.className = "word";
    word.setAttribute("aria-pressed", "false");
    word.addEventListener("click", () => {
      const covered = coveredWords(tokens, spans).has(index);
      if (covered) {
        spans = spans.filter(
          (span) => !(span.start <= token.start && token.end <= span.end)
        );
      } else if (anchor === null) {
        anchor = index;
      } else {
        const span = spanForWordRange(tokens, anchor, index);
        const overlaps =
          span &&
          spans.some(
            (other) => span.start < other.end && other.start < span.end
          );
        if (span && !overlaps) spans = [...spans, span];
        anchor = null;
      }
      paint();
      // [] is answered (the vector scores it incorrect), so a touched
      // question never silently becomes unanswered.
      handlers.answer(question.questions_no, spans);
      handlers.resize();
    });
    buttons.push(word);
    box.append(word);
  }
  return box;
}

function reorderControl(
  question: SnapshotQuestion,
  handlers: RenderHandlers
): HTMLElement {
  const box = element("div");
  box.className = "control";
  const options = listOptions(question);
  const sequence: string[] = [];
  const order = element("p", "Order: —");
  options.forEach((text, index) => {
    const letter = lettersForCount(options.length)[index]!;
    const button = element("button", `${letter}. ${text}`);
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => {
      const at = sequence.indexOf(letter);
      if (at >= 0) {
        sequence.splice(at, 1);
        button.setAttribute("aria-pressed", "false");
      } else {
        sequence.push(letter);
        button.setAttribute("aria-pressed", "true");
      }
      order.textContent =
        sequence.length > 0 ? `Order: ${sequence.join("-")}` : "Order: —";
      handlers.answer(
        question.questions_no,
        sequence.length > 0 ? [...sequence] : undefined
      );
      handlers.resize();
    });
    box.append(button);
  });
  box.prepend(order);
  return box;
}

function controlFor(
  type: ExerciseType,
  question: SnapshotQuestion,
  handlers: RenderHandlers
): HTMLElement {
  const rules = rulesFor(type);
  switch (rules.control) {
    case "radio":
      return choiceControl(question, false, handlers);
    case "checkbox":
      return choiceControl(question, true, handlers);
    case "list":
      return listControl(question, handlers);
    case "text":
      return textControl(question, undefined, handlers);
    case "area":
      return textControl(question, rules.maxLength, handlers);
    case "spans":
      return annotationControl(question, handlers);
    case "order":
      return reorderControl(question, handlers);
  }
}

function questionSection(
  type: ExerciseType,
  question: SnapshotQuestion,
  handlers: RenderHandlers,
  sessionMode: boolean
): HTMLElement {
  const section = element("section");
  section.className = "question";
  section.dataset["question"] = String(question.questions_no);
  section.append(element("h2", `Question ${question.questions_no}`));
  section.append(element("p", question.question_text));
  const hints = Array.isArray(question.hint)
    ? question.hint.filter((hint) => typeof hint === "string" && hint !== "")
    : typeof question.hint === "string" && question.hint !== ""
      ? [question.hint]
      : [];
  for (const hint of hints) {
    section.append(element("p", hint));
  }
  if (sessionMode) {
    if (question.has_image === true) {
      const slot = element("div");
      slot.className = "question-image";
      slot.dataset["imageQuestion"] = String(question.questions_no);
      slot.append(element("p", "Loading image…"));
      section.append(slot);
    }
  } else {
    const image = allowedImageSource(question.question_image);
    if (image) {
      const img = element("img");
      // The frame is sized before the image arrives, so size it again after.
      img.addEventListener("load", handlers.resize);
      img.src = image;
      img.alt = "";
      section.append(img);
    } else if (
      typeof question.question_image === "string" &&
      question.question_image
    ) {
      section.append(element("p", "Image unavailable."));
    }
  }
  section.append(controlFor(type, question, handlers));
  return section;
}

const ALLOWED_DATA_IMAGE_URL = /^data:image\/(?:jpeg|png|webp);base64,/;

/** Replaces a session-mode image placeholder with a verified data: image. */
export function renderQuestionImage(
  root: HTMLElement,
  questionNo: number,
  dataUrl: string | null,
  alt: string,
  onResize?: () => void
): void {
  const slot = root.querySelector(`[data-image-question="${questionNo}"]`);
  if (!slot) {
    return;
  }
  if (dataUrl === null || !ALLOWED_DATA_IMAGE_URL.test(dataUrl)) {
    slot.replaceChildren(element("p", "Image unavailable."));
    onResize?.();
    return;
  }
  const img = element("img");
  img.addEventListener("load", () => onResize?.());
  img.addEventListener("error", () => {
    slot.replaceChildren(element("p", "Image unavailable."));
    onResize?.();
  });
  img.src = dataUrl;
  img.alt = alt;
  slot.replaceChildren(img);
  onResize?.();
}

function appendRuns(target: HTMLElement, runs: readonly FeedbackRun[]): void {
  for (const { text, tag } of runs) {
    target.append(tag ? element(tag, text) : document.createTextNode(text));
  }
}

/** Puts a question's latest grade under it, replacing the previous one. */
export function renderFeedback(
  root: HTMLElement,
  questionNo: number,
  summary: string,
  text: string
): void {
  const section = root.querySelector(`[data-question="${questionNo}"]`);
  if (!section) {
    return;
  }
  section.querySelector(".feedback")?.remove();
  const panel = element("div");
  panel.className = "feedback";
  if (summary !== "") {
    panel.append(element("strong", summary));
  }
  for (const { tag, lines, start } of parseFeedback(text)) {
    const block = element(tag);
    if (start !== undefined) {
      block.setAttribute("start", String(start));
    }
    for (const runs of lines) {
      const target = tag === "p" ? block : element("li");
      appendRuns(target, runs);
      if (target !== block) {
        block.append(target);
      }
    }
    panel.append(block);
  }
  if (panel.hasChildNodes()) {
    section.append(panel);
  }
}

function formatAttemptScore(score: AttemptSummary["score"]): string[] {
  if (score === null) {
    return ["Not fully graded yet"];
  }
  if (!score) {
    return [];
  }
  if ("aggregate" in score) {
    return [`Average score: ${score.aggregate}`];
  }
  return [`${score.correct_count}/${score.total} correct`];
}

/** Shows the stored attempts of an exercise; hidden when it has no history. */
export function renderHistory(
  container: HTMLElement,
  attempts: readonly AttemptSummary[] | null
): void {
  container.hidden = attempts === null;
  if (attempts === null) {
    container.replaceChildren();
    return;
  }
  const title = element("h2", "Attempt history");
  if (attempts.length === 0) {
    container.replaceChildren(title, element("p", "No attempts yet."));
    return;
  }
  const list = element("ol");
  for (const attempt of attempts) {
    const receivedAt = new Date(attempt.server_receipt_time ?? "");
    const parts = [
      ...(Number.isNaN(receivedAt.getTime())
        ? []
        : [receivedAt.toLocaleString()]),
      `Status: ${attempt.status}`,
      ...(typeof attempt.aggregate === "number"
        ? [`Average score: ${attempt.aggregate}`]
        : []),
      ...formatAttemptScore(attempt.score),
    ];
    list.append(element("li", parts.join(" · ")));
  }
  container.replaceChildren(title, list);
}

export function render(
  root: HTMLElement,
  snapshot: Snapshot,
  handlers: RenderHandlers,
  options: { sessionMode?: boolean } = {}
): void {
  const fragment = document.createDocumentFragment();
  const { instruction } = snapshot.meta;
  if (typeof instruction === "string" && instruction !== "") {
    fragment.append(element("h1", instruction));
  }
  const sessionMode = options.sessionMode === true;
  for (const question of snapshot.exercise) {
    fragment.append(
      questionSection(snapshot.meta.type, question, handlers, sessionMode)
    );
  }
  const submit = element("button", "Submit attempt");
  submit.type = "button";
  submit.className = "submit";
  submit.addEventListener("click", handlers.submit);
  fragment.append(submit);
  root.replaceChildren(fragment);
  handlers.resize();
}
