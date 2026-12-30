import {
  SHORT_WRITING_MAX_LENGTH,
  lettersForCount,
  listOptions,
  recordOptions,
  type AnnotationSpan,
  type AttemptSummary,
  type ExerciseType,
  type Snapshot,
  type SnapshotQuestion,
} from "./types.js";
import {
  coveredWords,
  isWordToken,
  rulesFor,
  spanForWordRange,
  tokenizeAnnotationText,
} from "./answers.js";
import { parseFeedback, type FeedbackRun } from "./feedback.js";
import {
  checkCircleIcon,
  checkIcon,
  chevronDownIcon,
  closeIcon,
  infoIcon,
  svgElement,
  trophyIcon,
} from "./icons.js";
import {
  describeAttemptOutcome,
  isValidObjectiveScore,
  isValidWritingAggregate,
  type AttemptOutcome,
} from "./outcome.js";

export interface RenderHandlers {
  answer(questionNo: number, value: unknown): void;
  grade(questionNo: number): void;
  submit(): void;
  retry(): void;
  resize(): void;
}

interface RenderContext {
  readonly root: HTMLElement;
  readonly handlers: RenderHandlers;
  readonly sessionMode: boolean;
}

type LockMode = "pending" | "editable" | "submitted";

const lockHooks = new WeakMap<HTMLElement, Array<(mode: LockMode) => void>>();
const wordCountHooks = new WeakMap<HTMLElement, () => void>();
let activeLightboxCleanup: (() => void) | null = null;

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

function registerLockHook(
  root: HTMLElement,
  hook: (mode: LockMode) => void
): void {
  const hooks = lockHooks.get(root);
  if (hooks) {
    hooks.push(hook);
  } else {
    lockHooks.set(root, [hook]);
  }
}

function imageStatusText(text: string): HTMLParagraphElement {
  const node = element("p", text);
  node.className = "question-image-status";
  return node;
}

function closeLightbox(): void {
  activeLightboxCleanup?.();
  activeLightboxCleanup = null;
}

function openLightbox(
  src: string,
  alt: string,
  returnFocus: HTMLElement
): void {
  closeLightbox();
  const overlay = element("div");
  overlay.className = "image-lightbox";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", alt || "Expanded image");

  const dialog = element("div");
  dialog.className = "image-lightbox-panel";

  const close = element("button");
  close.type = "button";
  close.className = "image-lightbox-close";
  close.setAttribute("aria-label", "Close image");
  close.append(closeIcon("icon-svg"));

  const full = element("img");
  full.src = src;
  full.alt = alt;
  full.className = "image-lightbox-img";

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      closeLightbox();
      return;
    }
    if (event.key !== "Tab") {
      return;
    }
    const focusable = [
      ...overlay.querySelectorAll<HTMLElement>(
        "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])"
      ),
    ];
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !overlay.contains(active)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };
  const cleanup = () => {
    document.removeEventListener("keydown", onKeyDown);
    overlay.remove();
    if (returnFocus.isConnected) {
      returnFocus.focus();
    }
  };

  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) {
      closeLightbox();
    }
  });
  close.addEventListener("click", () => closeLightbox());
  document.addEventListener("keydown", onKeyDown);

  dialog.append(close, full);
  overlay.append(dialog);
  document.body.append(overlay);
  activeLightboxCleanup = cleanup;
  close.focus();
}

function zoomableImage(
  src: string,
  alt: string,
  onResize?: () => void
): HTMLButtonElement {
  const trigger = element("button");
  trigger.type = "button";
  trigger.className = "image-frame";
  trigger.title = "Click to enlarge image";
  trigger.setAttribute(
    "aria-label",
    alt ? `Enlarge image: ${alt}` : "Enlarge image"
  );

  const img = element("img");
  if (onResize) {
    img.addEventListener("load", onResize);
  }
  img.src = src;
  img.alt = alt;

  const badge = element("span");
  badge.className = "image-zoom-hint";
  const pill = element("span", "Click to zoom");
  pill.className = "image-zoom-pill";
  badge.append(pill);

  trigger.addEventListener("click", () => {
    openLightbox(src, alt, trigger);
  });
  trigger.append(img, badge);
  return trigger;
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

function splitBlank(text: string): { before: string; after: string } | null {
  const parts = text.split(/_{3,}/);
  if (parts.length < 2) {
    return null;
  }
  return {
    before: parts[0] ?? "",
    after: parts.slice(1).join("_______"),
  };
}

function questionHints(question: SnapshotQuestion): string[] {
  return Array.isArray(question.hint)
    ? question.hint.filter((hint) => typeof hint === "string" && hint !== "")
    : typeof question.hint === "string" && question.hint !== ""
      ? [question.hint]
      : [];
}

function instructionBanner(text: string): HTMLElement {
  const banner = element("div");
  banner.className = "instruction-banner";
  const lines = text.split("\n");
  const content = element("div");
  content.className = "instruction-content";

  lines.forEach((line, index) => {
    if (line === "") {
      const spacer = element("div");
      spacer.className = "instruction-spacer";
      content.append(spacer);
      return;
    }
    if (index === 0) {
      const heading = element("h1", line);
      heading.className = "instruction-text";
      const lead = element("div");
      lead.className = "instruction-lead";
      const prefix = element("span", "Instruction: ");
      prefix.className = "instruction-prefix";
      lead.append(prefix, heading);
      content.append(lead);
      return;
    }
    if (line.startsWith("•")) {
      const row = element("div");
      row.className = "instruction-bullet";
      const dot = element("span", "•");
      dot.className = "instruction-bullet-dot";
      row.append(dot, element("span", line.slice(1).trim()));
      content.append(row);
      return;
    }
    const para = element("span", line);
    para.className = "instruction-line";
    content.append(para);
  });

  banner.append(content);
  return banner;
}

function choiceControl(
  question: SnapshotQuestion,
  multiple: boolean,
  handlers: RenderHandlers
): HTMLElement {
  const group = element("div");
  group.className = "option-list";
  const name = `q-${question.questions_no}`;
  const labels: HTMLLabelElement[] = [];

  const syncSelected = () => {
    for (const label of labels) {
      const input = label.querySelector<HTMLInputElement>("input");
      label.classList.toggle("is-selected", Boolean(input?.checked));
    }
  };

  for (const [letter, text] of recordOptions(question)) {
    const label = element("label");
    label.className = "option-card";

    const input = element("input");
    input.type = multiple ? "checkbox" : "radio";
    input.name = name;
    input.value = letter;
    input.className = "option-input";
    input.addEventListener("change", () => {
      syncSelected();
      const value = multiple
        ? [...group.querySelectorAll<HTMLInputElement>("input:checked")].map(
            (checked) => checked.value
          )
        : letter;
      handlers.answer(
        question.questions_no,
        multiple && value.length === 0 ? undefined : value
      );
    });

    label.append(input);
    if (multiple) {
      const box = element("span");
      box.className = "option-check";
      box.setAttribute("aria-hidden", "true");
      box.append(checkIcon("option-check-icon"));
      label.append(box);
    }

    const prefix = element("span", `${letter}.`);
    prefix.className = "option-letter";
    const copy = element("span", text);
    copy.className = "option-text";

    label.append(prefix, document.createTextNode(" "), copy);
    labels.push(label);
    group.append(label);
  }
  return group;
}

function listControl(
  ctx: RenderContext,
  question: SnapshotQuestion
): HTMLElement {
  const { root, handlers } = ctx;
  const wrap = element("div");
  wrap.className = "select-wrap";
  const options = listOptions(question);
  let value = "";
  let open = false;
  let readonly = false;
  let focusedIndex = -1;

  const baseLabel = `Answer for question ${question.questions_no}`;
  const menuId = `select-menu-${question.questions_no}`;
  const trigger = element("button");
  trigger.type = "button";
  trigger.className = "select-trigger";
  trigger.setAttribute("role", "combobox");
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", menuId);
  trigger.setAttribute("aria-label", baseLabel);

  const label = element("span", "______");
  label.className = "select-value";
  const chevron = chevronDownIcon("select-chevron");
  trigger.append(label, chevron);

  const menu = element("ul");
  menu.id = menuId;
  menu.className = "select-menu";
  menu.setAttribute("role", "listbox");
  menu.setAttribute(
    "aria-label",
    `Options for question ${question.questions_no}`
  );
  menu.hidden = true;

  const optionNodes: HTMLLIElement[] = [];

  const onDocumentMouseDown = (event: MouseEvent) => {
    if (!wrap.isConnected || !wrap.contains(event.target as Node)) {
      setOpen(false);
    }
  };

  const paintOptions = () => {
    optionNodes.forEach((node, index) => {
      const selected = options[index] === value;
      node.setAttribute("aria-selected", selected ? "true" : "false");
      node.classList.toggle("is-selected", selected);
      node.classList.toggle("is-focused", index === focusedIndex);
      const iconSlot = node.querySelector(".select-option-check");
      if (iconSlot) {
        iconSlot.replaceChildren(...(selected ? [checkIcon("icon-svg")] : []));
      }
    });
    const active = open ? optionNodes[focusedIndex] : undefined;
    if (active) {
      trigger.setAttribute("aria-activedescendant", active.id);
    } else {
      trigger.removeAttribute("aria-activedescendant");
    }
  };

  const setOpen = (next: boolean) => {
    if (readonly && next) {
      return;
    }
    if (open === next) {
      return;
    }
    open = next;
    menu.hidden = !open;
    wrap.classList.toggle("is-open", open);
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      const selectedIndex = options.indexOf(value);
      focusedIndex = selectedIndex >= 0 ? selectedIndex : 0;
      paintOptions();
      document.addEventListener("mousedown", onDocumentMouseDown);
    } else {
      focusedIndex = -1;
      trigger.removeAttribute("aria-activedescendant");
      document.removeEventListener("mousedown", onDocumentMouseDown);
    }
    handlers.resize();
  };

  const choose = (opt: string) => {
    if (readonly) {
      return;
    }
    value = opt;
    label.textContent = opt;
    trigger.setAttribute("aria-label", `${baseLabel}: ${opt}`);
    trigger.classList.add("has-value");
    paintOptions();
    setOpen(false);
    handlers.answer(question.questions_no, opt);
    trigger.focus();
  };

  options.forEach((opt, index) => {
    const item = element("li");
    item.id = `select-option-${question.questions_no}-${index}`;
    item.className = "select-option";
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", "false");
    item.tabIndex = -1;

    const iconSlot = element("span");
    iconSlot.className = "select-option-check";
    iconSlot.setAttribute("aria-hidden", "true");
    item.append(iconSlot, element("span", opt));
    item.addEventListener("click", () => choose(opt));
    item.addEventListener("mouseenter", () => {
      focusedIndex = index;
      paintOptions();
    });
    optionNodes.push(item);
    menu.append(item);
  });

  trigger.addEventListener("click", () => setOpen(!open));
  trigger.addEventListener("keydown", (event) => {
    if (readonly) {
      return;
    }
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        setOpen(false);
      }
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const delta = event.key === "ArrowDown" ? 1 : -1;
      focusedIndex =
        (focusedIndex + delta + options.length) % Math.max(options.length, 1);
      paintOptions();
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && open) {
      event.preventDefault();
      const target = options[focusedIndex];
      if (target !== undefined) {
        choose(target);
      }
    }
  });

  registerLockHook(root, (mode) => {
    readonly = mode !== "editable";
    if (readonly) {
      setOpen(false);
    }
    trigger.disabled = readonly;
    trigger.classList.toggle("is-readonly", readonly);
    if (mode === "submitted" && value === "") {
      label.textContent = "—";
    }
  });

  wrap.append(trigger, menu);
  return wrap;
}

function gapInputControl(
  ctx: RenderContext,
  question: SnapshotQuestion
): HTMLInputElement {
  const { root, handlers } = ctx;
  const input = element("input");
  input.type = "text";
  input.className = "gap-input";
  input.placeholder = "______";
  input.setAttribute(
    "aria-label",
    `Answer for question ${question.questions_no}`
  );
  input.addEventListener("input", () =>
    handlers.answer(question.questions_no, input.value)
  );
  registerLockHook(root, (mode) => {
    const locked = mode !== "editable";
    input.readOnly = locked;
    input.classList.toggle("is-readonly", locked);
    if (mode === "submitted" && input.value === "") {
      input.placeholder = "—";
    }
  });
  return input;
}

function writingControl(
  ctx: RenderContext,
  question: SnapshotQuestion,
  areaLimit: number
): HTMLElement {
  const { root, handlers } = ctx;
  const group = element("div");
  group.className = "writing-control";
  const textarea = element("textarea");
  textarea.className = "writing-textarea";
  textarea.rows = areaLimit > SHORT_WRITING_MAX_LENGTH ? 12 : 4;
  textarea.maxLength = areaLimit;
  textarea.placeholder = "Write your answer here…";
  textarea.setAttribute(
    "aria-label",
    `Answer for question ${question.questions_no}`
  );
  textarea.addEventListener("input", () => {
    handlers.answer(question.questions_no, textarea.value);
    wordCountHooks.get(root)?.();
  });

  const footer = element("div");
  footer.className = "writing-actions";
  const grade = element("button", "Grade answer");
  grade.type = "button";
  grade.className = "grade-button";
  grade.addEventListener("click", () => handlers.grade(question.questions_no));
  footer.append(grade);

  registerLockHook(root, (mode) => {
    const locked = mode !== "editable";
    textarea.readOnly = locked;
    textarea.classList.toggle("is-readonly", locked);
    grade.disabled = locked;
    if (mode === "submitted") {
      if (textarea.value === "") {
        textarea.placeholder = "No answer entered";
      }
      grade.hidden = true;
      footer.hidden = true;
    }
  });

  group.append(textarea, footer);
  return group;
}

function annotationControl(
  ctx: RenderContext,
  question: SnapshotQuestion
): HTMLElement {
  const { root, handlers } = ctx;
  const wrapper = element("div");
  wrapper.className = "annotation-wrap";

  const box = element("div");
  box.className = "annotation-text";
  const hint = element(
    "p",
    "Click a word (or start and end words) to highlight."
  );
  hint.className = "annotation-hint";

  const tokens = tokenizeAnnotationText(question.text_for_annotation ?? "");
  let spans: AnnotationSpan[] = [];
  let anchor: number | null = null;
  let readonly = false;
  const buttons: HTMLButtonElement[] = [];
  const gaps: Array<{ node: HTMLSpanElement; start: number; end: number }> = [];

  const paint = () => {
    const covered = coveredWords(tokens, spans);
    buttons.forEach((button, index) => {
      const isCovered = covered.has(index);
      const isAnchor = !readonly && index === anchor;
      button.setAttribute(
        "aria-pressed",
        isAnchor || isCovered ? "true" : "false"
      );
      button.classList.toggle("is-anchor", isAnchor && !isCovered);
    });
    for (const gap of gaps) {
      const inside = spans.some(
        (span) => span.start <= gap.start && gap.end <= span.end
      );
      gap.node.classList.toggle("is-highlighted", inside);
    }
    hint.textContent =
      spans.length > 0
        ? "Click a highlighted word to remove its highlight."
        : "Click a word (or start and end words) to highlight.";
  };

  for (const token of tokens) {
    if (!isWordToken(token)) {
      const gap = element("span", token.text);
      gap.className = "annotation-gap";
      gaps.push({ node: gap, start: token.start, end: token.end });
      box.append(gap);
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
      if (readonly) {
        return;
      }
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

  registerLockHook(root, (mode) => {
    readonly = mode !== "editable";
    if (mode === "submitted") {
      anchor = null;
      hint.hidden = true;
    }
    box.classList.toggle("is-readonly", readonly);
    for (const button of buttons) {
      button.disabled = readonly;
    }
    paint();
  });

  wrapper.append(box, hint);
  return wrapper;
}

function reorderItemButton(
  prefixText: string,
  bodyText: string,
  disabled: boolean,
  variant: "source" | "answer",
  onClick: () => void
): HTMLButtonElement {
  const button = element("button");
  button.type = "button";
  button.className = `reorder-item reorder-item-${variant}`;
  button.disabled = disabled;
  const prefix = element("span", prefixText);
  prefix.className = "reorder-item-prefix";
  const body = element("span", bodyText);
  body.className = "reorder-item-text";
  button.append(prefix, document.createTextNode(" "), body);
  button.addEventListener("click", onClick);
  return button;
}

function reorderControl(
  ctx: RenderContext,
  question: SnapshotQuestion
): HTMLElement {
  const { root, handlers } = ctx;
  const grid = element("div");
  grid.className = "reorder-grid";

  const options = listOptions(question);
  const letters = lettersForCount(options.length);
  const sequence: string[] = [];
  let readonly = false;
  let finalized = false;

  const sourceCol = element("div");
  sourceCol.className = "reorder-col";
  const sourceTitle = element("p", "Items to order:");
  sourceTitle.className = "reorder-col-label";
  const sourceList = element("div");
  sourceList.className = "reorder-pool reorder-pool-source";
  sourceCol.append(sourceTitle, sourceList);

  const answerCol = element("div");
  answerCol.className = "reorder-col";
  const answerTitle = element("p", `Your order (0/${options.length}):`);
  answerTitle.className = "reorder-col-label";
  const answerList = element("div");
  answerList.className = "reorder-pool reorder-pool-answer";
  answerCol.append(answerTitle, answerList);

  const items = options.map((text, index) => ({
    letter: letters[index]!,
    text,
  }));

  const notify = () => {
    handlers.answer(
      question.questions_no,
      sequence.length > 0 ? [...sequence] : undefined
    );
    handlers.resize();
  };

  const paint = () => {
    sourceList.replaceChildren();
    answerList.replaceChildren();
    answerTitle.textContent = `Your order (${sequence.length}/${options.length}):`;

    const remaining = items.filter((item) => !sequence.includes(item.letter));
    if (remaining.length === 0 && !finalized) {
      const empty = element("p", "All items moved");
      empty.className = "reorder-empty";
      sourceList.append(empty);
    } else {
      for (const item of remaining) {
        sourceList.append(
          reorderItemButton(
            `${item.letter}.`,
            item.text,
            readonly,
            "source",
            () => {
              if (readonly || sequence.includes(item.letter)) {
                return;
              }
              sequence.push(item.letter);
              paint();
              notify();
            }
          )
        );
      }
    }

    if (sequence.length === 0) {
      const empty = element(
        "p",
        finalized
          ? "No order entered"
          : "Click an item on the left to add it in order"
      );
      empty.className = "reorder-empty";
      answerList.append(empty);
    } else {
      sequence.forEach((letter, idx) => {
        const item = items.find((entry) => entry.letter === letter)!;
        answerList.append(
          reorderItemButton(
            `${idx + 1}.`,
            item.text,
            readonly,
            "answer",
            () => {
              if (readonly) {
                return;
              }
              const at = sequence.indexOf(letter);
              if (at >= 0) {
                sequence.splice(at, 1);
                paint();
                notify();
              }
            }
          )
        );
      });
    }
  };

  registerLockHook(root, (mode) => {
    readonly = mode !== "editable";
    finalized = mode === "submitted";
    grid.classList.toggle("is-readonly", readonly);
    paint();
  });

  paint();
  grid.append(sourceCol, answerCol);
  return grid;
}

function appendQuestionImage(
  ctx: RenderContext,
  section: HTMLElement,
  question: SnapshotQuestion
): void {
  if (ctx.sessionMode) {
    if (question.has_image === true) {
      const slot = element("div");
      slot.className = "question-image";
      slot.dataset["imageQuestion"] = String(question.questions_no);
      slot.append(imageStatusText("Loading image…"));
      section.append(slot);
    }
    return;
  }
  const image = allowedImageSource(question.question_image);
  if (image) {
    const slot = element("div");
    slot.className = "question-image";
    slot.append(
      zoomableImage(image, question.question_text, ctx.handlers.resize)
    );
    section.append(slot);
  } else if (
    typeof question.question_image === "string" &&
    question.question_image
  ) {
    section.append(imageStatusText("Image unavailable."));
  }
}

function inlineSentenceWithControl(
  text: string,
  control: HTMLElement,
  className: string
): HTMLElement {
  const container = element("div");
  container.className = className;
  const split = splitBlank(text);
  if (split) {
    if (split.before) {
      container.append(element("span", split.before));
    }
    container.append(control);
    if (split.after) {
      container.append(element("span", split.after));
    }
  } else {
    if (text) {
      container.append(element("span", text));
    }
    container.append(control);
  }
  return container;
}

function appendHintLines(section: HTMLElement, hints: readonly string[]): void {
  for (const hint of hints) {
    const note = element("p", hint);
    note.className = "question-hint-line";
    section.append(note);
  }
}

function hintChips(hints: readonly string[]): HTMLElement {
  const hintGroup = element("div");
  hintGroup.className = "hint-chips";
  const prefix = element("span", "Hint:");
  prefix.className = "hint-prefix";
  hintGroup.append(prefix);
  for (const hint of hints) {
    const chip = element("span", hint);
    chip.className = "hint-chip";
    hintGroup.append(chip);
  }
  return hintGroup;
}

function listQuestionSection(
  ctx: RenderContext,
  section: HTMLElement,
  question: SnapshotQuestion,
  hints: readonly string[]
): HTMLElement {
  const hiddenHeading = element("h2", `Question ${question.questions_no}`);
  hiddenHeading.className = "sr-only";
  section.append(hiddenHeading);
  appendQuestionImage(ctx, section, question);

  const row = element("div");
  row.className = "list-row";
  const num = element("span", String(question.questions_no));
  num.className = "list-index";
  num.setAttribute("aria-hidden", "true");
  row.append(
    num,
    inlineSentenceWithControl(
      question.question_text,
      listControl(ctx, question),
      "inline-sentence"
    )
  );
  section.append(row);
  appendHintLines(section, hints);
  return section;
}

function writingQuestionSection(
  ctx: RenderContext,
  section: HTMLElement,
  question: SnapshotQuestion,
  hints: readonly string[],
  maxLength: number
): HTMLElement {
  const header = element("div");
  header.className = "question-header";
  const label = element("h2", `Question ${question.questions_no}`);
  label.className = "question-label";
  header.append(label);
  if (hints.length > 0) {
    header.append(hintChips(hints));
  }
  section.append(header);
  appendQuestionImage(ctx, section, question);
  if (question.question_text) {
    const prompt = element("p", question.question_text);
    prompt.className = "question-text writing-prompt";
    section.append(prompt);
  }
  section.append(writingControl(ctx, question, maxLength));
  return section;
}

function questionSection(
  ctx: RenderContext,
  type: ExerciseType,
  question: SnapshotQuestion
): HTMLElement {
  const rules = rulesFor(type);
  const section = element("section");
  section.className =
    type === "choose_from_list" ? "question question-row" : "question";
  section.dataset["question"] = String(question.questions_no);
  const hints = questionHints(question);

  if (type === "choose_from_list") {
    return listQuestionSection(ctx, section, question, hints);
  }
  if (rules.control === "area") {
    return writingQuestionSection(
      ctx,
      section,
      question,
      hints,
      rules.maxLength!
    );
  }

  const label = element("h2", `Question ${question.questions_no}`);
  label.className = "question-label";
  section.append(label);

  if (type === "annotation") {
    if (question.question_text) {
      const prompt = element("p", question.question_text);
      prompt.className = "annotation-prompt";
      section.append(prompt);
    }
    appendHintLines(section, hints);
    appendQuestionImage(ctx, section, question);
    section.append(annotationControl(ctx, question));
    return section;
  }

  appendQuestionImage(ctx, section, question);
  if (type === "gap_filling") {
    section.append(
      inlineSentenceWithControl(
        question.question_text,
        gapInputControl(ctx, question),
        "inline-sentence gap-sentence"
      )
    );
    appendHintLines(section, hints);
    return section;
  }

  if (question.question_text) {
    const prompt = element("p", question.question_text);
    prompt.className = "question-text";
    section.append(prompt);
  }
  appendHintLines(section, hints);
  if (rules.control === "order") {
    section.append(reorderControl(ctx, question));
  } else {
    section.append(
      choiceControl(question, rules.control === "checkbox", ctx.handlers)
    );
  }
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
    slot.replaceChildren(imageStatusText("Image unavailable."));
    onResize?.();
    return;
  }
  const trigger = zoomableImage(dataUrl, alt, onResize);
  const img = trigger.querySelector("img");
  img?.addEventListener("error", () => {
    slot.replaceChildren(imageStatusText("Image unavailable."));
    onResize?.();
  });
  slot.replaceChildren(trigger);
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
    const header = element("p");
    header.className = "feedback-title";
    header.append(element("strong", summary));
    panel.append(header);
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

function scoreRing(percent: number): HTMLElement {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = 29;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  const wrap = element("div");
  wrap.className = "score-ring";
  const svg = svgElement("svg", {
    width: "72",
    height: "72",
    viewBox: "0 0 72 72",
    class: "score-ring-svg",
    "aria-hidden": "true",
  });
  svg.append(
    svgElement("circle", {
      cx: "36",
      cy: "36",
      r: String(radius),
      fill: "none",
      stroke: "#E5E7EB",
      "stroke-width": "6",
    }),
    svgElement("circle", {
      cx: "36",
      cy: "36",
      r: String(radius),
      fill: "none",
      stroke: "#FFA85A",
      "stroke-width": "6",
      "stroke-linecap": "round",
      "stroke-dasharray": String(circumference),
      "stroke-dashoffset": String(offset),
    })
  );
  const label = element("div", `${Math.round(clamped)}%`);
  label.className = "score-ring-value";
  wrap.append(svg, label);
  return wrap;
}

function resultBanner(outcome: AttemptOutcome): HTMLElement {
  const presentation = describeAttemptOutcome(outcome);
  if (presentation.kind === "score") {
    const banner = element("div");
    banner.className = "score-banner";
    banner.setAttribute("role", "status");

    const left = element("div");
    left.className = "score-banner-main";
    const headline = element("p");
    headline.className = "score-banner-text";
    const accent = element("span", presentation.accent);
    accent.className = "score-accent";
    headline.append(
      document.createTextNode(presentation.lead),
      accent,
      document.createTextNode(presentation.trail)
    );
    left.append(scoreRing(presentation.percent), headline);

    const trophy = element("div");
    trophy.className = "score-banner-trophy";
    trophy.append(trophyIcon());

    banner.append(left, trophy);
    return banner;
  }

  const banner = element("div");
  banner.className = "status-banner";
  banner.setAttribute("role", "status");
  const icon = element("span");
  icon.className = "status-banner-icon";
  icon.append(infoIcon("icon-svg"));

  const copy = element("div");
  copy.className = "status-banner-copy";
  const title = element("p", presentation.title);
  title.className = "status-banner-title";
  copy.append(title);
  if (presentation.meta !== null) {
    const meta = element("p", presentation.meta);
    meta.className = "status-banner-meta";
    copy.append(meta);
  }
  banner.append(icon, copy);
  return banner;
}

function applyLockMode(root: HTMLElement, mode: LockMode): void {
  const locked = mode !== "editable";
  for (const hook of lockHooks.get(root) ?? []) {
    hook(mode);
  }
  for (const input of root.querySelectorAll<HTMLInputElement>(
    "input[type='radio'], input[type='checkbox']"
  )) {
    input.disabled = locked;
    input.closest(".option-card")?.classList.toggle("is-readonly", locked);
  }
}

/** Locks or unlocks controls and the Submit button while a submit is in flight. */
export function setSubmitting(root: HTMLElement, submitting: boolean): void {
  if (submitting) {
    closeLightbox();
  }
  applyLockMode(root, submitting ? "pending" : "editable");
  const submit = root.querySelector<HTMLButtonElement>("button.submit");
  if (submit) {
    submit.disabled = submitting;
    if (submitting) {
      submit.setAttribute("aria-busy", "true");
    } else {
      submit.removeAttribute("aria-busy");
    }
  }
}

/** Shows the verified result or unverified status, locks answers, and offers Retry. */
export function renderSubmitted(
  root: HTMLElement,
  outcome: AttemptOutcome,
  handlers: RenderHandlers
): void {
  closeLightbox();
  root.querySelector(".score-banner, .status-banner")?.remove();
  const banner = resultBanner(outcome);
  const instruction = root.querySelector(".instruction-banner");
  if (instruction) {
    instruction.after(banner);
  } else {
    root.prepend(banner);
  }

  applyLockMode(root, "submitted");

  root.querySelector(".submit-bar, .submit")?.remove();
  root.querySelector(".result-actions")?.remove();

  const actions = element("div");
  actions.className = "result-actions";
  const retry = element("button", "Retry");
  retry.type = "button";
  retry.className = "retry-button";
  retry.addEventListener("click", handlers.retry);
  actions.append(retry);
  root.append(actions);
  handlers.resize();
}

function formatAttemptScore(attempt: AttemptSummary): string[] {
  const { score, status } = attempt;
  if (score === null) {
    return ["Not fully graded yet"];
  }
  if (status !== "verified") {
    return [];
  }
  if (score) {
    if ("aggregate" in score) {
      return isValidWritingAggregate(score.aggregate)
        ? [`Average score: ${score.aggregate}`]
        : [];
    }
    return isValidObjectiveScore(score.correct_count, score.total)
      ? [`${score.correct_count}/${score.total} correct`]
      : [];
  }
  return isValidWritingAggregate(attempt.aggregate)
    ? [`Average score: ${attempt.aggregate}`]
    : [];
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
  title.className = "history-title";
  if (attempts.length === 0) {
    const empty = element("p", "No attempts yet.");
    empty.className = "history-empty";
    container.replaceChildren(title, empty);
    return;
  }
  const list = element("ol");
  list.className = "history-list";
  for (const attempt of attempts) {
    const receivedAt = new Date(attempt.server_receipt_time ?? "");
    const parts = [
      ...(Number.isNaN(receivedAt.getTime())
        ? []
        : [receivedAt.toLocaleString()]),
      `Status: ${attempt.status}`,
      ...formatAttemptScore(attempt),
    ];
    list.append(element("li", parts.join(" · ")));
  }
  container.replaceChildren(title, list);
}

function countWords(root: HTMLElement): number {
  let total = 0;
  for (const textarea of root.querySelectorAll<HTMLTextAreaElement>(
    "textarea.writing-textarea"
  )) {
    const trimmed = textarea.value.trim();
    if (trimmed !== "") {
      total += trimmed.split(/\s+/).length;
    }
  }
  return total;
}

export function render(
  root: HTMLElement,
  snapshot: Snapshot,
  handlers: RenderHandlers,
  options: { sessionMode?: boolean } = {}
): void {
  closeLightbox();
  lockHooks.set(root, []);
  wordCountHooks.delete(root);

  const fragment = document.createDocumentFragment();
  const { instruction } = snapshot.meta;
  if (typeof instruction === "string" && instruction !== "") {
    fragment.append(instructionBanner(instruction));
  }

  const ctx: RenderContext = {
    root,
    handlers,
    sessionMode: options.sessionMode === true,
  };
  const type = snapshot.meta.type;
  const listContainer = element("div");
  listContainer.className =
    type === "choose_from_list" ? "questions-card" : "questions-list";
  for (const question of snapshot.exercise) {
    listContainer.append(questionSection(ctx, type, question));
  }
  fragment.append(listContainer);

  const submit = element("button");
  submit.type = "button";
  submit.className = "submit";
  submit.append(checkCircleIcon("icon-svg"), element("span", "Submit attempt"));
  submit.addEventListener("click", handlers.submit);

  if (rulesFor(type).control === "area") {
    const bar = element("div");
    bar.className = "submit-bar";
    const meta = element("div");
    meta.className = "word-count";
    meta.append(document.createTextNode("Total words: "));
    const count = element("strong", "0");
    meta.append(count);
    bar.append(meta, submit);
    wordCountHooks.set(root, () => {
      count.textContent = String(countWords(root));
    });
    fragment.append(bar);
  } else {
    const footer = element("div");
    footer.className = "submit-row";
    footer.append(submit);
    fragment.append(footer);
  }

  root.replaceChildren(fragment);
  handlers.resize();
}
