import {
  rulesFor,
  validateAnswer,
  validateAnswers,
  type AnswerMap,
} from "./answers.js";
import type { Send } from "./envelope.js";
import {
  createMessageId,
  isPlainObject,
  type InboundType,
} from "./protocol.js";
import { attemptSummary, extractSnapshot } from "./snapshot.js";
import type { AttemptSummary, Snapshot } from "./types.js";

export interface SessionView {
  render(snapshot: Snapshot): void;
  notice(text: string): void;
  /** Stored attempts, newest first; null for an exercise without a history. */
  history(attempts: readonly AttemptSummary[] | null): void;
}

type ActionType = "grade.request" | "attempt.submit.request";

/**
 * Revision and pending state for one iframe. Only a fully valid `init` may
 * raise the revision; anything else for an older revision is dropped.
 */
export class Session {
  private revision = -1;
  private snapshot: Snapshot | null = null;
  private exerciseId: string | undefined;
  private readonly collected = new Map<number, unknown>();
  private attempts: AttemptSummary[] | null = null;
  /** Sent message id to the action it carried. */
  private readonly pending = new Map<string, string>();
  /**
   * The key of an action whose retryable failure left its outcome unknown.
   * Repeating exactly that action reuses the key, so AIHUB replays a stored
   * result instead of grading or storing twice; any change is a new action.
   */
  private readonly retryKeys = new Map<string, string>();

  constructor(
    private readonly send: Send,
    private readonly view: SessionView
  ) {}

  get currentRevision(): number {
    return Math.max(this.revision, 0);
  }

  answer(questionNo: number, value: unknown): void {
    // Only open writing treats a blank string as unanswered: the grade
    // schema needs minLength 1 for it, while a gap_filling "" is answered.
    const blankIsUnanswered =
      this.snapshot !== null &&
      rulesFor(this.snapshot.meta.type).control === "area" &&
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
      this.retryKeys.clear();
      this.attempts = extracted.attempts ?? null;
      this.view.notice("");
      this.view.render(extracted.snapshot);
      this.view.history(this.attempts);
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
      const action = this.settle(correlationId);
      if (action === undefined) {
        return;
      }
      this.retryKeys.delete(action);
      this.showResult(messageType, payload);
      if (messageType === "attempt.submit.result") {
        this.recordAttempt(payload);
      }
    } else if (messageType === "error") {
      const action = this.settle(correlationId);
      if (action !== undefined && payload["retryable"] !== true) {
        this.retryKeys.delete(action);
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
    this.dispatch("grade.request", {
      question_no: questionNo,
      user_answer: userAnswer,
    });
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
    if (this.dispatch("attempt.submit.request", { answers })) {
      this.view.notice("Attempt submitted. Waiting for the result…");
    }
  }

  tooLarge(): void {
    this.view.notice("This answer is too large to send. Shorten it and retry.");
  }

  private dispatch(type: ActionType, body: Record<string, unknown>): boolean {
    const action = JSON.stringify([type, body]);
    // While the first request is still open its key is not reused: a second
    // click is a second learner action, as before.
    const inFlight = [...this.pending.values()].includes(action);
    const key =
      (inFlight ? undefined : this.retryKeys.get(action)) ?? createMessageId();
    const messageId = this.send(
      type,
      this.withExerciseId({ ...body, idempotency_key: key })
    );
    if (!messageId) {
      return false;
    }
    this.pending.set(messageId, action);
    this.retryKeys.set(action, key);
    return true;
  }

  private settle(messageId: string | undefined): string | undefined {
    if (messageId === undefined) {
      return undefined;
    }
    const action = this.pending.get(messageId);
    this.pending.delete(messageId);
    return action;
  }

  /** Adds a stored attempt to a standalone exercise's visible history. */
  private recordAttempt(payload: Record<string, unknown>): void {
    const stored = attemptSummary(
      isPlainObject(payload["result"]) ? payload["result"] : payload
    );
    if (!this.attempts || !stored) {
      return;
    }
    this.attempts = [
      stored,
      ...this.attempts.filter((item) => item.attempt_id !== stored.attempt_id),
    ];
    this.view.history(this.attempts);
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
