import {
  EXERCISE_TYPES,
  letterForIndex,
  lettersForCount,
  spansFromSelectedWords,
  tokenizeAnnotationText,
  validateAnswers,
  type ExerciseType,
  type Snapshot,
} from "./answers.js";
import {
  createMessageId,
  isInboundType,
  isPlainObject,
  makeEnvelope,
  parseEnvelope,
  type Envelope,
  type OutboundType,
} from "./protocol.js";

const rootElement = document.getElementById("app");
if (!rootElement) {
  throw new Error("missing #app");
}
const root: HTMLElement = rootElement;
const notice = document.getElementById("notice");

const parentOrigin = validParentOrigin();
let revision = -1;
let snapshot: Snapshot | null = null;
let exerciseId: string | undefined;
const collected = new Map<number, unknown>();
const pending = new Set<string>();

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

function send(
  type: OutboundType,
  payload: Record<string, unknown>,
  correlationId?: string,
  envelopeRevision?: number
): string | undefined {
  if (!parentOrigin) {
    return undefined;
  }
  const envelope = makeEnvelope(
    type,
    payload,
    envelopeRevision ?? Math.max(revision, 0),
    correlationId
  );
  window.parent.postMessage(envelope, parentOrigin);
  return envelope.message_id;
}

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

function showNotice(text: string): void {
  if (!notice) {
    return;
  }
  notice.textContent = text;
  notice.hidden = text === "";
  sendResize();
}

function clearNotice(): void {
  if (notice) {
    notice.textContent = "";
    notice.hidden = true;
  }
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

function isExerciseType(value: string): value is ExerciseType {
  return (EXERCISE_TYPES as readonly string[]).includes(value);
}

function recordOptions(
  question: Snapshot["exercise"][number]
): Array<[string, string]> {
  const options = question.options;
  if (!isPlainObject(options)) {
    return [];
  }
  return Object.keys(options)
    .sort()
    .flatMap((letter) => {
      const text = options[letter];
      return typeof text === "string"
        ? [[letter, text] as [string, string]]
        : [];
    });
}

function listOptions(question: Snapshot["exercise"][number]): string[] {
  const options = question.options;
  return Array.isArray(options)
    ? options.filter((item) => typeof item === "string")
    : [];
}

function extractSnapshot(
  payload: Record<string, unknown>
): { snapshot: Snapshot; exerciseId?: string } | null {
  const data = isPlainObject(payload["data"]) ? payload["data"] : payload;
  const meta = data["meta"];
  const exercise = data["exercise"];
  if (
    !isPlainObject(meta) ||
    typeof meta["type"] !== "string" ||
    !isExerciseType(meta["type"])
  ) {
    return null;
  }
  if (!Array.isArray(exercise) || exercise.length === 0) {
    return null;
  }
  const seen = new Set<number>();
  for (const item of exercise) {
    if (!isPlainObject(item)) {
      return null;
    }
    const no = item["questions_no"];
    if (
      typeof no !== "number" ||
      !Number.isInteger(no) ||
      no <= 0 ||
      seen.has(no)
    ) {
      return null;
    }
    seen.add(no);
    if (typeof item["question_text"] !== "string") {
      return null;
    }
  }
  const type = meta["type"];
  const candidate = {
    meta: meta as Snapshot["meta"],
    exercise: exercise as Snapshot["exercise"],
  };
  if (!hasUsableOptions(type, candidate)) {
    return null;
  }
  const idCandidate =
    payload["exercise_id"] ?? data["exercise_id"] ?? meta["exercise_id"];
  return {
    snapshot: candidate,
    exerciseId:
      typeof idCandidate === "string" && idCandidate !== ""
        ? idCandidate
        : undefined,
  };
}

function hasUsableOptions(type: ExerciseType, candidate: Snapshot): boolean {
  for (const question of candidate.exercise) {
    if (
      type === "multiple_choice_single" ||
      type === "multiple_choice_multiple"
    ) {
      if (recordOptions(question).length === 0) return false;
    }
    if (type === "choose_from_list" || type === "reorder") {
      if (listOptions(question).length === 0) return false;
    }
    if (
      type === "annotation" &&
      typeof question.text_for_annotation !== "string"
    ) {
      return false;
    }
  }
  return true;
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

function renderQuestion(question: Snapshot["exercise"][number]): HTMLElement {
  const type = snapshot!.meta.type as ExerciseType;
  const no = question.questions_no;
  const section = element("section");
  section.className = "question";
  section.append(element("h2", `Question ${no}`));
  section.append(element("p", question.question_text));
  if (typeof question.hint === "string" && question.hint !== "") {
    section.append(element("p", question.hint));
  }
  const image = question.question_image;
  // CSP allows only same-origin and data: images; a remote URL would not load.
  if (typeof image === "string" && /^(data:image\/|\.{0,2}\/)/i.test(image)) {
    const img = element("img");
    img.src = image;
    img.alt = "";
    section.append(img);
  }
  section.append(buildControl(type, question));
  return section;
}

function buildControl(
  type: ExerciseType,
  question: Snapshot["exercise"][number]
): HTMLElement {
  const no = question.questions_no;
  const group = element("div");
  group.className = "control";
  if (type === "multiple_choice_single") {
    for (const [letter, text] of recordOptions(question)) {
      group.append(
        labeledInput(
          "radio",
          `q-${no}`,
          letter,
          `${letter}. ${text}`,
          (checked) => {
            if (checked) collected.set(no, letter);
          }
        )
      );
    }
  } else if (type === "multiple_choice_multiple") {
    const name = `q-${no}`;
    group.append(
      ...recordOptions(question).map(([letter, text]) =>
        labeledInput("checkbox", name, letter, `${letter}. ${text}`, () => {
          const checkedLetters = [
            ...group.querySelectorAll<HTMLInputElement>("input:checked"),
          ].map((input) => input.value);
          if (checkedLetters.length > 0) {
            collected.set(no, checkedLetters);
          } else {
            collected.delete(no);
          }
        })
      )
    );
  } else if (type === "choose_from_list") {
    for (const text of listOptions(question)) {
      group.append(
        labeledInput("radio", `q-${no}`, text, text, (checked) => {
          if (checked) collected.set(no, text);
        })
      );
    }
  } else if (type === "gap_filling") {
    const input = element("input");
    input.type = "text";
    input.setAttribute("aria-label", `Answer for question ${no}`);
    input.addEventListener("input", () => collected.set(no, input.value));
    group.append(input);
  } else if (type === "annotation") {
    group.append(annotationControl(question));
  } else if (type === "reorder") {
    group.append(reorderControl(question));
  } else {
    const area = element("textarea");
    area.rows = 6;
    area.maxLength = 1500;
    area.setAttribute("aria-label", `Answer for question ${no}`);
    area.addEventListener("input", () => collected.set(no, area.value));
    const grade = element("button", "Grade answer");
    grade.type = "button";
    grade.addEventListener("click", () => sendGrade(no));
    group.append(area, grade);
  }
  return group;
}

function annotationControl(
  question: Snapshot["exercise"][number]
): HTMLElement {
  const no = question.questions_no;
  const box = element("div");
  box.className = "annotation-text";
  const tokens = tokenizeAnnotationText(question.text_for_annotation ?? "");
  const selected = new Set<number>();
  let wordIndex = -1;
  for (const token of tokens) {
    if (token.text.trim() === "") {
      box.append(document.createTextNode(token.text));
      continue;
    }
    wordIndex += 1;
    const index = wordIndex;
    const word = element("button", token.text);
    word.type = "button";
    word.className = "word";
    word.setAttribute("aria-pressed", "false");
    word.addEventListener("click", () => {
      if (selected.has(index)) {
        selected.delete(index);
        word.setAttribute("aria-pressed", "false");
      } else {
        selected.add(index);
        word.setAttribute("aria-pressed", "true");
      }
      collected.set(no, spansFromSelectedWords(tokens, selected));
      sendResize();
    });
    box.append(word);
  }
  return box;
}

function reorderControl(question: Snapshot["exercise"][number]): HTMLElement {
  const no = question.questions_no;
  const box = element("div");
  const options = listOptions(question);
  const letters = lettersForCount(options.length);
  const sequence: string[] = [];
  const order = element("p", "Order: —");
  options.forEach((text, index) => {
    const letter = letters[index] ?? letterForIndex(index);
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
      if (sequence.length > 0) {
        collected.set(no, [...sequence]);
      } else {
        collected.delete(no);
      }
      sendResize();
    });
    box.append(button);
  });
  box.prepend(order);
  return box;
}

function render(next: Snapshot): void {
  snapshot = next;
  collected.clear();
  const fragment = document.createDocumentFragment();
  if (
    typeof next.meta.instruction === "string" &&
    next.meta.instruction !== ""
  ) {
    fragment.append(element("h1", next.meta.instruction));
  }
  for (const question of next.exercise) {
    fragment.append(renderQuestion(question));
  }
  const submit = element("button", "Submit attempt");
  submit.type = "button";
  submit.className = "submit";
  submit.addEventListener("click", submitAttempt);
  fragment.append(submit);
  root.replaceChildren(fragment);
  sendResize();
}

function collectAnswers(): Record<string, unknown> {
  const answers: Record<string, unknown> = {};
  for (const no of [...collected.keys()].sort((a, b) => a - b)) {
    answers[String(no)] = collected.get(no);
  }
  return answers;
}

function withExerciseId(
  payload: Record<string, unknown>
): Record<string, unknown> {
  return exerciseId ? { ...payload, exercise_id: exerciseId } : payload;
}

function sendGrade(questionNo: number): void {
  if (!snapshot || !collected.has(questionNo)) {
    showNotice(`Write an answer for question ${questionNo} first.`);
    return;
  }
  const userAnswer = collected.get(questionNo);
  const validation = validateAnswers(snapshot, {
    [String(questionNo)]: userAnswer,
  });
  if (!validation.ok) {
    showNotice(`Answer for question ${questionNo} is invalid.`);
    return;
  }
  const messageId = send(
    "grade.request",
    withExerciseId({
      question_no: questionNo,
      user_answer: userAnswer,
      idempotency_key: createMessageId(),
    })
  );
  if (messageId) {
    pending.add(messageId);
  }
}

function submitAttempt(): void {
  if (!snapshot) {
    return;
  }
  const answers = collectAnswers();
  const validation = validateAnswers(snapshot, answers);
  if (!validation.ok) {
    const no = validation.pointer.slice("/answers/".length);
    showNotice(`Answer for question ${no} is invalid.`);
    return;
  }
  const messageId = send(
    "attempt.submit.request",
    withExerciseId({ answers, idempotency_key: createMessageId() })
  );
  if (messageId) {
    pending.add(messageId);
    showNotice("Attempt submitted. Waiting for the result…");
  }
}

function resultFields(
  payload: Record<string, unknown>
): Record<string, unknown> {
  return isPlainObject(payload["result"]) ? payload["result"] : payload;
}

function showGradeResult(payload: Record<string, unknown>): void {
  const fields = resultFields(payload);
  const parts: string[] = [];
  if (typeof fields["score"] === "number") {
    parts.push(`Score: ${fields["score"]}`);
  }
  if (typeof fields["comment"] === "string") {
    parts.push(fields["comment"]);
  }
  showNotice(parts.length > 0 ? parts.join(" — ") : "Grading finished.");
}

function showAttemptResult(payload: Record<string, unknown>): void {
  const fields = resultFields(payload);
  const parts: string[] = [];
  if (
    typeof fields["correct_count"] === "number" &&
    typeof fields["total"] === "number"
  ) {
    parts.push(`${fields["correct_count"]}/${fields["total"]} correct`);
  }
  if (typeof fields["status"] === "string") {
    parts.push(`Status: ${fields["status"]}`);
  }
  if (typeof fields["aggregate"] === "number") {
    parts.push(`Average score: ${fields["aggregate"]}`);
  }
  showNotice(parts.length > 0 ? parts.join(" · ") : "Attempt submitted.");
}

function showError(payload: Record<string, unknown>): void {
  const code = typeof payload["code"] === "string" ? payload["code"] : "ERROR";
  let text = `Error: ${code}`;
  if (payload["retryable"] === true) {
    text += " You can try again.";
  }
  if (typeof payload["retry_after_ms"] === "number") {
    text += ` Wait ${Math.ceil(payload["retry_after_ms"] / 1000)}s before retrying.`;
  }
  showNotice(text);
}

function handleMessage(message: Envelope): void {
  if (message.revision < revision) {
    return;
  }
  if (
    message.type === "grade.result" ||
    message.type === "attempt.submit.result"
  ) {
    const correlationId = message.correlation_id;
    if (!correlationId || !pending.has(correlationId)) {
      return;
    }
    pending.delete(correlationId);
  }
  if (message.type === "error" && message.correlation_id) {
    pending.delete(message.correlation_id);
  }
  revision = message.revision;
  if (message.type === "init") {
    const extracted = extractSnapshot(message.payload);
    if (!extracted) {
      return;
    }
    exerciseId = extracted.exerciseId;
    pending.clear();
    clearNotice();
    render(extracted.snapshot);
  } else if (message.type === "grade.result") {
    showGradeResult(message.payload);
  } else if (message.type === "attempt.submit.result") {
    showAttemptResult(message.payload);
  } else if (message.type === "error") {
    showError(message.payload);
  }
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
      parsed.messageId,
      parsed.revision
    );
    return;
  }
  if (!isInboundType(parsed.message.type)) {
    return;
  }
  handleMessage(parsed.message);
});

if (!parentOrigin) {
  root.textContent = "This practice item cannot be loaded.";
} else {
  send("ready", {});
  window.addEventListener("resize", sendResize);
}
