import { validateAnswer, validateAnswers, type AnswerMap } from "./answers.js";
import type { Send } from "./envelope.js";
import {
  createMessageId,
  isPlainObject,
  type InboundType,
} from "./protocol.js";
import { extractSnapshot } from "./snapshot.js";
import type { Snapshot } from "./types.js";

export interface SessionView {
  render(snapshot: Snapshot): void;
  notice(text: string): void;
}

/**
 * Revision and pending state for one iframe. Only a fully valid `init` may
 * raise the revision; anything else for an older revision is dropped.
 */
export class Session {
  private revision = -1;
  private snapshot: Snapshot | null = null;
  private exerciseId: string | undefined;
  private readonly collected = new Map<number, unknown>();
  private readonly pending = new Set<string>();

  constructor(
    private readonly send: Send,
    private readonly view: SessionView
  ) {}

  get currentRevision(): number {
    return Math.max(this.revision, 0);
  }

  answer(questionNo: number, value: unknown): void {
    // Only short_writing treats a blank string as unanswered: the grade
    // schema needs minLength 1 for it, while a gap_filling "" is answered.
    const blankIsUnanswered =
      this.snapshot?.meta.type === "short_writing" &&
      typeof value === "string" &&
      value.trim() === "";
    if (value === undefined || blankIsUnanswered) {
      this.collected.delete(questionNo);
    } else {
      this.collected.set(questionNo, value);
    }
  }

  accept(
    messageType: InboundType,
    revision: number,
    payload: Record<string, unknown>,
    correlationId?: string
  ): void {
    if (messageType === "init") {
      if (revision < this.revision) {
        return;
      }
      const extracted = extractSnapshot(payload);
      if (!extracted) {
        return;
      }
      this.revision = revision;
      this.snapshot = extracted.snapshot;
      this.exerciseId = extracted.exerciseId;
      this.collected.clear();
      this.pending.clear();
      this.view.notice("");
      this.view.render(extracted.snapshot);
      return;
    }
    // Only a valid init moves the revision; a result at another revision is
    // from an exercise this frame never showed.
    if (revision !== this.revision || !this.snapshot) {
      return;
    }
    if (
      messageType === "grade.result" ||
      messageType === "attempt.submit.result"
    ) {
      if (!correlationId || !this.pending.delete(correlationId)) {
        return;
      }
      this.showResult(messageType, payload);
    } else if (messageType === "error") {
      if (correlationId) {
        this.pending.delete(correlationId);
      }
      this.showError(payload);
    }
  }

  grade(questionNo: number): void {
    const snapshot = this.snapshot;
    if (!snapshot) {
      return;
    }
    if (!this.collected.has(questionNo)) {
      this.view.notice(`Write an answer for question ${questionNo} first.`);
      return;
    }
    const userAnswer = this.collected.get(questionNo);
    if (!validateAnswer(snapshot, questionNo, userAnswer).ok) {
      this.view.notice(`Answer for question ${questionNo} is invalid.`);
      return;
    }
    const messageId = this.send(
      "grade.request",
      this.withExerciseId({
        question_no: questionNo,
        user_answer: userAnswer,
        idempotency_key: createMessageId(),
      })
    );
    if (messageId) {
      this.pending.add(messageId);
    }
  }

  submit(): void {
    const snapshot = this.snapshot;
    if (!snapshot) {
      return;
    }
    const answers: AnswerMap = {};
    for (const no of [...this.collected.keys()].sort((a, b) => a - b)) {
      answers[String(no)] = this.collected.get(no);
    }
    const validation = validateAnswers(snapshot, answers);
    if (!validation.ok) {
      const no = validation.pointer.slice("/answers/".length);
      this.view.notice(`Answer for question ${no} is invalid.`);
      return;
    }
    const messageId = this.send(
      "attempt.submit.request",
      this.withExerciseId({ answers, idempotency_key: createMessageId() })
    );
    if (messageId) {
      this.pending.add(messageId);
      this.view.notice("Attempt submitted. Waiting for the result…");
    }
  }

  tooLarge(): void {
    this.view.notice("This answer is too large to send. Shorten it and retry.");
  }

  private withExerciseId(
    payload: Record<string, unknown>
  ): Record<string, unknown> {
    return this.exerciseId
      ? { ...payload, exercise_id: this.exerciseId }
      : payload;
  }

  private showResult(
    type: "grade.result" | "attempt.submit.result",
    payload: Record<string, unknown>
  ): void {
    const fields = isPlainObject(payload["result"])
      ? payload["result"]
      : payload;
    const parts: string[] = [];
    if (typeof fields["score"] === "number") {
      parts.push(`Score: ${fields["score"]}`);
    }
    if (typeof fields["comment"] === "string") {
      parts.push(fields["comment"]);
    }
    if (
      type === "attempt.submit.result" &&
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
    this.view.notice(
      parts.length > 0
        ? parts.join(" · ")
        : type === "grade.result"
          ? "Grading finished."
          : "Attempt submitted."
    );
  }

  private showError(payload: Record<string, unknown>): void {
    const code =
      typeof payload["code"] === "string" ? payload["code"] : "ERROR";
    let text = `Error: ${code}`;
    if (payload["retryable"] === true) {
      text += " You can try again.";
    }
    if (typeof payload["retry_after_ms"] === "number") {
      text += ` Wait ${Math.ceil(payload["retry_after_ms"] / 1000)}s before retrying.`;
    }
    this.view.notice(text);
  }
}
