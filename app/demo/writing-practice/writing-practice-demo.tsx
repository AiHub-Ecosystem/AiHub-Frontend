"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { demoEnvironmentHost } from "@/lib/demo-environments";
import {
  canRetryAutomatically,
  errorPayload,
  frameForEvent,
  parseFrameMessage,
  reply,
  type FrameSource,
} from "@/lib/writing-practice-relay";

import { useDemoSession } from "../demo-session";

interface StrippedExercise {
  readonly meta: {
    readonly exercise_id?: string;
    readonly type?: string;
    readonly instruction?: string;
  };
  readonly exercise: readonly {
    readonly questions_no: number;
    readonly question_text: string;
    readonly question_image: string | null;
  }[];
  readonly planned_types: readonly string[];
}

interface BffError {
  readonly code: string;
  readonly message?: string;
  readonly retryable?: boolean;
  readonly retry_after_ms?: number;
}

const EMBED_ID = process.env.NEXT_PUBLIC_AIHUB_WRITING_EMBED_ID ?? "";

interface DemoCredentials {
  readonly apiKey: string;
  readonly environment: string;
  readonly userIdentity: string;
}

async function callPractice(
  credentials: DemoCredentials,
  path: string,
  body?: unknown
) {
  const response = await fetch(`/app/api/demo/writing-practice/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "X-Demo-API-Key": credentials.apiKey,
      "X-Demo-Environment": credentials.environment,
      "X-Demo-User-Identity": credentials.userIdentity,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined
      ? {}
      : {
          body: JSON.stringify(body),
        }),
    cache: "no-store",
  });
  const payload: unknown = await response.json().catch(() => null);
  const record =
    typeof payload === "object" && payload !== null
      ? (payload as Record<string, unknown>)
      : {};
  if (!response.ok) {
    const error = record["error"];
    const failure: BffError =
      typeof error === "object" && error !== null && "code" in error
        ? (error as BffError)
        : { code: `HTTP_${response.status}`, retryable: false };
    throw failure;
  }
  return record["data"] as Record<string, unknown>;
}

export function WritingPracticeDemo() {
  const { state, setApiKey } = useDemoSession();
  const apiKey = state.apiKey;
  const environment = state.environment;
  // The Declared User ID is not a credential: it survives a reload in this
  // tab so the reopened exercise is the same learner's, and a new tab gets a
  // new one. The API key stays memory-only (ADR-0018).
  const [userIdentity, setUserIdentity] = useState(() =>
    typeof window === "undefined"
      ? ""
      : (window.sessionStorage.getItem("writing-practice-identity") ??
        window.crypto.randomUUID())
  );
  const [exerciseIndex, setExerciseIndex] = useState(1);
  const [exercise, setExercise] = useState<StrippedExercise | undefined>();
  const [status, setStatus] = useState("");
  const frame = useRef<HTMLIFrameElement | null>(null);
  const revision = useRef(0);
  const exerciseRef = useRef<StrippedExercise | undefined>(undefined);
  const credentials = useRef({ apiKey, environment, userIdentity });

  useEffect(() => {
    if (userIdentity) {
      window.sessionStorage.setItem("writing-practice-identity", userIdentity);
    }
  }, [userIdentity]);

  useEffect(() => {
    exerciseRef.current = exercise;
  }, [exercise]);

  useEffect(() => {
    credentials.current = { apiKey, environment, userIdentity };
  }, [apiKey, environment, userIdentity]);

  const embedBase =
    process.env.NEXT_PUBLIC_AIHUB_EMBED_BASE_URL ??
    demoEnvironmentHost(environment);
  const embedOrigin = new URL(embedBase).origin;
  const parentOrigin =
    typeof window === "undefined" ? "" : window.location.origin;

  const post = useCallback(
    (
      type: string,
      payload: Record<string, unknown>,
      correlationId?: string
    ) => {
      const source: FrameSource = {
        origin: embedOrigin,
        contentWindow: frame.current?.contentWindow ?? null,
      };
      reply(source, type, payload, revision.current, correlationId);
    },
    [embedOrigin]
  );

  const sendInit = useCallback(
    (current: StrippedExercise) => {
      revision.current += 1;
      post("init", {
        meta: current.meta,
        exercise: current.exercise,
        planned_types: current.planned_types,
      });
    },
    [post]
  );

  const reopen = useCallback(
    async (exerciseId: string) => {
      const data = await callPractice(
        credentials.current,
        `exercises/${exerciseId}`
      );
      const reopened = data["exercise"] as StrippedExercise;
      setExercise(reopened);
      exerciseRef.current = reopened;
      sendInit(reopened);
      const attempts = Array.isArray(data["attempts"])
        ? data["attempts"].length
        : 0;
      setStatus(`Reopened ${exerciseId} (${attempts} attempts).`);
    },
    [sendInit]
  );

  useEffect(() => {
    async function onMessage(event: MessageEvent) {
      const source = frameForEvent(event, [
        {
          origin: embedOrigin,
          contentWindow: frame.current?.contentWindow ?? null,
        },
      ]);
      if (!source) return;
      const parsed = parseFrameMessage(event.data);
      if (parsed.kind === "drop") return;
      if (parsed.kind === "unsupported_version") {
        revision.current = parsed.revision;
        post(
          "error",
          {
            code: "UNSUPPORTED_VERSION",
            message: "Protocol version 1 is required.",
            retryable: false,
            retry_after_ms: null,
          },
          parsed.messageId
        );
        return;
      }
      const envelope = parsed.message;
      const payload = envelope.payload;
      const exerciseId =
        typeof payload["exercise_id"] === "string"
          ? payload["exercise_id"]
          : exerciseRef.current?.meta.exercise_id;

      if (envelope.type === "ready") {
        if (exerciseRef.current) sendInit(exerciseRef.current);
        return;
      }

      if (envelope.type === "resize") {
        const height = payload["height"];
        if (typeof height === "number" && frame.current) {
          frame.current.style.height = `${Math.ceil(height)}px`;
        }
        return;
      }

      if (
        envelope.type !== "grade.request" &&
        envelope.type !== "attempt.submit.request"
      ) {
        return;
      }
      const idempotencyKey = payload["idempotency_key"];
      if (exerciseId === undefined || typeof idempotencyKey !== "string") {
        post(
          "error",
          errorPayload({
            code: "INVALID_REQUEST",
            message: "Malformed practice request.",
            retryable: false,
          }),
          envelope.message_id
        );
        return;
      }
      const isGrade = envelope.type === "grade.request";
      try {
        const data = await callPractice(
          credentials.current,
          isGrade ? "grades" : "attempts",
          isGrade
            ? {
                exerciseId,
                questionNo: payload["question_no"],
                userAnswer: payload["user_answer"],
                idempotencyKey,
              }
            : {
                exerciseId,
                attemptKey: idempotencyKey,
                answers: payload["answers"],
                ...(typeof payload["duration_ms"] === "number"
                  ? { durationMs: payload["duration_ms"] }
                  : {}),
              }
        );
        const verified =
          typeof data["verified_score"] === "object" &&
          data["verified_score"] !== null
            ? (data["verified_score"] as Record<string, unknown>)
            : {};
        post(
          isGrade ? "grade.result" : "attempt.submit.result",
          isGrade
            ? {
                grade_id: data["grade_id"],
                score: data["score"],
                comment: data["feedback"],
              }
            : {
                attempt_id: data["attempt_id"],
                correct_count: verified["correct_count"],
                total: verified["total"],
                aggregate: verified["aggregate"],
                status: data["status"],
              },
          envelope.message_id
        );
        setStatus(isGrade ? "Graded." : "Attempt stored.");
      } catch (error) {
        const failure = error as BffError;
        post("error", errorPayload(failure), envelope.message_id);
        const code: string = failure.code;
        setStatus(
          canRetryAutomatically(failure)
            ? `Failed: ${code}; you can try again.`
            : `${code}: retrying will not help; change the answer or session.`
        );
      }
    }

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [embedOrigin, post, sendInit]);

  // Reload recovery: replay pending operations, then reopen the stored
  // exercise; the session UUID and keys live on the BFF, not here.
  useEffect(() => {
    if (!apiKey || !userIdentity) return;
    let cancelled = false;
    (async () => {
      try {
        const recovered = await callPractice(
          credentials.current,
          "session",
          {}
        );
        const exerciseId = recovered["exercise_id"];
        if (!cancelled && typeof exerciseId === "string") {
          await reopen(exerciseId);
        }
      } catch {
        // No session yet is the normal first visit.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiKey, userIdentity, reopen]);

  async function createOrReopen() {
    setStatus("Creating…");
    try {
      const data = await callPractice(credentials.current, "exercises", {
        exerciseIndex,
        topic: "Environment",
        writingTask: 2,
        criterion: "coherence_cohesion",
        errorCode: "CC03",
      });
      const created = data as unknown as StrippedExercise;
      setExercise(created);
      exerciseRef.current = created;
      setStatus(`Exercise ready: ${created.meta.exercise_id ?? "(none)"}`);
      // A fresh frame starts at revision 0; an already-loaded one gets the
      // new exercise at the next revision.
      sendInit(created);
    } catch (error) {
      setStatus(`Exercise creation failed: ${(error as BffError).code}`);
    }
  }

  return (
    <main>
      <h1>Writing practice (iframe demo)</h1>
      <p>
        The BFF creates the session UUID and the idempotency keys, keeps them
        server-side, and relays to AIHUB; the iframe never receives answer keys
        or the API key.
      </p>
      <label>
        API key{" "}
        <input
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
        />
      </label>{" "}
      <label>
        Declared User ID{" "}
        <input
          value={userIdentity}
          onChange={(event) => setUserIdentity(event.target.value)}
        />
      </label>{" "}
      <label>
        Exercise index{" "}
        <input
          type="number"
          min={1}
          value={exerciseIndex}
          onChange={(event) => setExerciseIndex(Number(event.target.value))}
        />
      </label>{" "}
      <button type="button" onClick={createOrReopen}>
        Create or reopen
      </button>
      <p role="status">{status}</p>
      {EMBED_ID.length === 0 ? (
        <p>
          Set NEXT_PUBLIC_AIHUB_WRITING_EMBED_ID to the embed configuration id
          issued by the operator to load the iframe.
        </p>
      ) : (
        // The parent origin exists only in the browser; a server-rendered
        // URL would carry an empty `parent` and the bundle refuses to load.
        parentOrigin && (
          <iframe
            ref={(element) => {
              frame.current = element;
            }}
            title="Writing practice exercise"
            src={`${embedBase}/embed/writing-micro/v1/?e=${EMBED_ID}&parent=${encodeURIComponent(parentOrigin)}`}
            // The bundle needs its own origin to keep it, so its
            // event.origin is the embed origin the parent checks; it stays
            // cross-origin and cannot reach the parent's DOM.
            sandbox="allow-scripts allow-same-origin"
            style={{ width: "100%", height: 480, border: "1px solid #ccc" }}
          />
        )
      )}
    </main>
  );
}
