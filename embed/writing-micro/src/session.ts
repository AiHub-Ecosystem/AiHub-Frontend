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
  /** The grade of one question; it stays until that question is graded again. */
  feedback(questionNo: number, summary: string, text: string): void;
  /** Stored attempts, newest first; null for an exercise without a history. */
  history(attempts: readonly AttemptSummary[] | null): void;
  /** Session-mode question image slot: a verified data: URL, or null on failure. */
  image?(questionNo: number, dataUrl: string | null, alt: string): void;
}

interface PendingRequest {
  readonly action: string;
  readonly key: string;
  /** Set for a grade only. */
  readonly questionNo?: number;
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
  /** Set by a session 401: the session ended, so submits must stop. */
  private sessionClosed = false;
  /** True when the exercise came from AIHUB over HTTP, not from an `init`. */
  private sessionMode = false;
  /** Sent message id to the action it carried and its idempotency key. */
  private readonly pending = new Map<string, PendingRequest>();
  /**
   * The key of an action whose retryable failure left its outcome unknown.
   * Repeating exactly that action reuses the key, so AIHUB replays a stored
   * result instead of grading or storing twice; any change is a new action.
   * A key is taken out when it is reused, so it never serves two open requests.
   */
  private readonly retryKeys = new Map<string, string>();

  constructor(
    private readonly send: Send,
    private readonly view: SessionView
  ) {}

  get currentRevision(): number {
    return Math.max(this.revision, 0);
  }

  /**
   * Opens an exercise whose data did not come from an `init` message. Session
   * mode loads it over HTTP (ADR-0283 decision 9), so the revision is not
   * part of that path and the parent's messages are ignored by its transport.
   */
  open(
    exercise: Snapshot,
    exerciseId: string,
    attempts: AttemptSummary[]
  ): void {
    this.revision = 0;
    this.sessionMode = true;
    this.snapshot = exercise;
    this.exerciseId = exerciseId;
    this.collected.clear();
    this.pending.clear();
    this.retryKeys.clear();
    this.attempts = [...attempts];
    this.view.notice("");
    this.view.render(exercise);
    this.view.history(this.attempts);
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
      const request = this.settle(correlationId);
      if (!request) {
        return;
      }
      this.showResult(request, payload);
      if (messageType === "attempt.submit.result") {
        this.recordAttempt(payload);
      }
    } else if (messageType === "error") {
      const request = this.settle(correlationId);
      if (request && payload["retryable"] === true) {
        this.retryKeys.set(request.action, request.key);
      }
      this.showError(payload);
    }
  }

  grade(questionNo: number): void {
    const snapshot = this.snapshot;
    if (!snapshot || this.sessionClosed) {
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
    if (
      this.dispatch(
        "grade.request",
        { question_no: questionNo, user_answer: userAnswer },
        questionNo
      ) &&
      this.sessionMode
    ) {
      this.view.notice(`Grading question ${questionNo}…`);
    }
  }

  submit(): void {
    const snapshot = this.snapshot;
    if (!snapshot || this.sessionClosed) {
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

  /**
   * Ends the session: answers stay on screen, further submits are refused, and
   * an open submit may still finish and show its result.
   */
  close(): void {
    this.sessionClosed = true;
    this.retryKeys.clear();
  }

  tooLarge(): void {
    this.view.notice("This answer is too large to send. Shorten it and retry.");
  }

  private dispatch(
    type: ActionType,
    body: Record<string, unknown>,
    questionNo?: number
  ): boolean {
    const action = JSON.stringify([type, body]);
    const key = this.retryKeys.get(action) ?? createMessageId();
    const messageId = this.send(
      type,
      this.withExerciseId({ ...body, idempotency_key: key })
    );
    if (!messageId) {
      return false;
    }
    this.pending.set(messageId, { action, key, questionNo });
    this.retryKeys.delete(action);
    return true;
  }

  private settle(messageId: string | undefined): PendingRequest | undefined {
    if (messageId === undefined) {
      return undefined;
    }
    const request = this.pending.get(messageId);
    this.pending.delete(messageId);
    return request;
  }

  /** Adds a stored attempt to the visible history. */
  private recordAttempt(payload: Record<string, unknown>): void {
    const fields = isPlainObject(payload["result"])
      ? payload["result"]
      : payload;
    const stored = attemptSummary(fields);
    if (!stored) {
      return;
    }
    // A session result nests the score under `score`, which the relay summary
    // drops; the history must show it without a reload.
    if (this.sessionMode) {
      const score = fields["score"];
      if (score === null) {
        stored.score = null;
      } else if (isPlainObject(score)) {
        if (
          typeof score["correct_count"] === "number" &&
          typeof score["total"] === "number"
        ) {
          stored.score = {
            correct_count: score["correct_count"],
            total: score["total"],
          };
        } else if (typeof score["aggregate"] === "number") {
          stored.score = { aggregate: score["aggregate"] };
        }
      }
    }
    if (!this.attempts) {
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
    { questionNo }: PendingRequest,
    payload: Record<string, unknown>
  ): void {
    const fields = isPlainObject(payload["result"])
      ? payload["result"]
      : payload;
    const parts: string[] = [];
    if (typeof fields["score"] === "number") {
      parts.push(`Score: ${fields["score"]}`);
    }
    // A session result nests the objective total under `score` (ADR-0283
    // decision 10); the relay mode carries the two counts at the top level.
    const objective = isPlainObject(fields["score"]) ? fields["score"] : fields;
    if (
      questionNo === undefined &&
      typeof objective["correct_count"] === "number" &&
      typeof objective["total"] === "number"
    ) {
      parts.push(`${objective["correct_count"]}/${objective["total"]} correct`);
    }
    if (this.sessionMode && questionNo === undefined) {
      if (
        isPlainObject(fields["score"]) &&
        typeof fields["score"]["aggregate"] === "number"
      ) {
        parts.push(`Average score: ${fields["score"]["aggregate"]}`);
      } else if (fields["score"] === null) {
        parts.push("Not fully graded yet");
      }
    }
    if (typeof fields["status"] === "string") {
      // Session mode shows the total only (ADR-0283 decision 10); the relay
      // mode has always shown the status beside it.
      if (!this.sessionMode) {
        parts.push(`Status: ${fields["status"]}`);
      }
    }
    if (typeof fields["aggregate"] === "number") {
      parts.push(`Average score: ${fields["aggregate"]}`);
    }
    const summary = parts.join(" · ");
    if (questionNo === undefined) {
      this.view.notice(summary || "Attempt submitted.");
      return;
    }
    this.view.notice(`Question ${questionNo} graded. ${summary}`.trim());
    this.view.feedback(
      questionNo,
      summary,
      typeof fields["comment"] === "string" ? fields["comment"] : ""
    );
  }

  private showError(payload: Record<string, unknown>): void {
    const code =
      typeof payload["code"] === "string" ? payload["code"] : "ERROR";
    let text = `Error: ${code}`;
    // Session mode maps a failure to plain English before it reaches here.
    // Relay hosts also send `message`, so only the session path may replace
    // the code, or a relay learner loses the retry advice.
    if (this.sessionMode && typeof payload["message"] === "string") {
      this.view.notice(payload["message"]);
      return;
    }
    if (payload["retryable"] === true) {
      text += " You can try again.";
    }
    if (typeof payload["retry_after_ms"] === "number") {
      text += ` Wait ${Math.ceil(payload["retry_after_ms"] / 1000)}s before retrying.`;
    }
    this.view.notice(text);
  }
}
