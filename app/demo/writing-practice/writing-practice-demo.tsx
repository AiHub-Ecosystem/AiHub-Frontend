"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  createMessageId,
  parseEnvelope,
  PROTOCOL,
  PROTOCOL_VERSION,
} from "@/embed/writing-micro/src/protocol";
import { demoEnvironmentHost } from "@/lib/demo-environments";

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

const EMBED_ID = process.env.NEXT_PUBLIC_AIHUB_WRITING_EMBED_ID ?? "";

function pendingStorageKey(instanceId: number): string {
  return `writing-practice-pending:${instanceId}`;
}

export function WritingPracticeDemo() {
  const { state, userIdentity } = useDemoSession();
  const apiKey = state.apiKey;
  const environment = state.environment;
  const [sessionId, setSessionId] = useState(() =>
    typeof window === "undefined"
      ? ""
      : (window.localStorage.getItem("writing-practice-session") ??
        window.crypto.randomUUID())
  );
  const [exerciseIndex, setExerciseIndex] = useState(1);
  const [exercise, setExercise] = useState<StrippedExercise | undefined>();
  const [instances, setInstances] = useState<readonly number[]>([1]);
  const [status, setStatus] = useState("");
  const frames = useRef(new Map<number, HTMLIFrameElement | null>());
  const revisions = useRef(new Map<number, number>());
  const exerciseRef = useRef<StrippedExercise | undefined>(undefined);
  const credentials = useRef({ apiKey, environment, userIdentity });
  useEffect(() => {
    credentials.current = { apiKey, environment, userIdentity };
  }, [apiKey, environment, userIdentity]);

  useEffect(() => {
    if (sessionId) {
      window.localStorage.setItem("writing-practice-session", sessionId);
    }
  }, [sessionId]);

  useEffect(() => {
    exerciseRef.current = exercise;
  }, [exercise]);

  const embedBase =
    process.env.NEXT_PUBLIC_AIHUB_EMBED_BASE_URL ??
    demoEnvironmentHost(environment);
  const embedOrigin = new URL(embedBase).origin;
  const parentOrigin =
    typeof window === "undefined" ? "" : window.location.origin;

  const postToFrame = useCallback(
    (
      instanceId: number,
      type: string,
      payload: Record<string, unknown>,
      correlationId?: string
    ) => {
      const frame = frames.current.get(instanceId);
      if (!frame?.contentWindow) return;
      frame.contentWindow.postMessage(
        {
          protocol: PROTOCOL,
          version: PROTOCOL_VERSION,
          type,
          message_id: createMessageId(),
          ...(correlationId === undefined
            ? {}
            : { correlation_id: correlationId }),
          revision: revisions.current.get(instanceId) ?? 0,
          payload,
        },
        embedOrigin
      );
    },
    [embedOrigin]
  );

  const sendInit = useCallback(
    (instanceId: number, current: StrippedExercise) => {
      const revision = (revisions.current.get(instanceId) ?? 0) + 1;
      revisions.current.set(instanceId, revision);
      postToFrame(instanceId, "init", {
        meta: current.meta,
        exercise: current.exercise,
        planned_types: current.planned_types,
      });
    },
    [postToFrame]
  );

  useEffect(() => {
    async function onMessage(event: MessageEvent) {
      if (event.origin !== embedOrigin) return;
      const instanceId = [...frames.current.entries()].find(
        ([, frame]) => frame?.contentWindow === event.source
      )?.[0];
      if (instanceId === undefined) return;
      const parsed = parseEnvelope(event.data);
      if (parsed.kind === "drop") return;
      if (parsed.kind === "unsupported_version") {
        revisions.current.set(instanceId, parsed.revision);
        postToFrame(
          instanceId,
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

      if (envelope.type === "ready") {
        const current = exerciseRef.current;
        if (current === undefined) return;
        sendInit(instanceId, current);
        return;
      }

      if (envelope.type === "resize") {
        const height = envelope.payload["height"];
        const frame = frames.current.get(instanceId);
        if (typeof height === "number" && frame) {
          frame.style.height = `${Math.ceil(height)}px`;
        }
        return;
      }

      if (envelope.type === "grade.request") {
        postToFrame(
          instanceId,
          "error",
          {
            code: "UNSUPPORTED_OPERATION",
            message: "Stored-exercise grading is not wired in this demo yet.",
            retryable: false,
          },
          envelope.message_id
        );
        return;
      }

      if (envelope.type !== "attempt.submit.request") return;
      const payload = envelope.payload;
      const exerciseId =
        typeof payload["exercise_id"] === "string"
          ? payload["exercise_id"]
          : exerciseRef.current?.meta.exercise_id;
      const requestedKey = payload["idempotency_key"];
      if (exerciseId === undefined || typeof requestedKey !== "string") {
        postToFrame(
          instanceId,
          "error",
          {
            code: "INVALID_REQUEST",
            message: "Malformed attempt request.",
            retryable: false,
          },
          envelope.message_id
        );
        return;
      }
      const storageKey = pendingStorageKey(instanceId);
      const stored = window.localStorage.getItem(storageKey);
      const attemptKey =
        stored !== null && stored.length > 0 ? stored : requestedKey;
      window.localStorage.setItem(storageKey, attemptKey);
      const fail = (code: string, retryable: boolean) => {
        postToFrame(
          instanceId,
          "error",
          {
            code,
            message: "The attempt could not be stored.",
            retryable,
          },
          envelope.message_id
        );
        setStatus("Attempt submission failed; retrying reuses the same key.");
      };
      try {
        const response = await fetch(
          "/app/api/demo/writing-practice/attempts",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Demo-API-Key": credentials.current.apiKey,
              "X-Demo-Environment": credentials.current.environment,
              "X-Demo-User-Identity": credentials.current.userIdentity,
            },
            body: JSON.stringify({
              exerciseId,
              attemptKey,
              answers: payload["answers"],
              ...(typeof payload["duration_ms"] === "number"
                ? { durationMs: payload["duration_ms"] }
                : {}),
            }),
            cache: "no-store",
          }
        );
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          const error =
            typeof body === "object" && body !== null && "error" in body
              ? (body as { error: Record<string, unknown> }).error
              : {};
          fail(
            typeof error["code"] === "string"
              ? error["code"]
              : "AI_SERVICE_ERROR",
            error["retryable"] === true
          );
          return;
        }
        window.localStorage.removeItem(storageKey);
        const data =
          typeof body === "object" && body !== null && "data" in body
            ? (body as { data: Record<string, unknown> }).data
            : {};
        const verified =
          typeof data["verified_score"] === "object" &&
          data["verified_score"] !== null
            ? (data["verified_score"] as Record<string, unknown>)
            : {};
        postToFrame(
          instanceId,
          "attempt.submit.result",
          {
            attempt_id: data["attempt_id"],
            correct_count: verified["correct_count"],
            total: verified["total"],
            status: data["status"],
          },
          envelope.message_id
        );
        setStatus("Attempt stored.");
      } catch {
        fail("AI_SERVICE_UNAVAILABLE", true);
      }
    }

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [embedOrigin, postToFrame, sendInit]);

  async function createOrReopen() {
    setStatus("Creating…");
    try {
      const response = await fetch("/app/api/demo/writing-practice/exercises", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Demo-API-Key": apiKey,
          "X-Demo-Environment": environment,
          "X-Demo-User-Identity": userIdentity,
        },
        body: JSON.stringify({
          sessionId,
          exerciseIndex,
          topic: "Environment",
          writingTask: 2,
          criterion: "coherence_cohesion",
          errorCode: "CC03",
          idempotencyKey: window.crypto.randomUUID(),
        }),
        cache: "no-store",
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setStatus("Exercise creation failed.");
        return;
      }
      const data = (body as { data: StrippedExercise }).data;
      setExercise(data);
      exerciseRef.current = data;
      setStatus(
        `Exercise ready: ${data.meta.exercise_id ?? "(no exercise_id)"}`
      );
      // Already-loaded frames get the new exercise at the next revision.
      for (const instanceId of instances) {
        sendInit(instanceId, data);
      }
    } catch {
      setStatus("Exercise creation failed.");
    }
  }

  return (
    <main>
      <h1>Writing practice (iframe demo)</h1>
      <p>
        The exercise is created by the BFF with the demo key held server-side
        per request; the iframe never receives answer keys.
      </p>
      <label>
        Session ID{" "}
        <input
          value={sessionId}
          onChange={(event) => setSessionId(event.target.value)}
          size={38}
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
      </button>{" "}
      <button
        type="button"
        onClick={() =>
          setInstances((current) => [...current, current.length + 1])
        }
      >
        Add iframe instance
      </button>
      <p role="status">{status}</p>
      {EMBED_ID.length === 0 ? (
        <p>
          Set NEXT_PUBLIC_AIHUB_WRITING_EMBED_ID to the embed configuration id
          issued by the operator to load the iframe.
        </p>
      ) : (
        instances.map((instanceId) => (
          <iframe
            key={instanceId}
            title={`Writing practice exercise ${instanceId}`}
            ref={(frame) => {
              frames.current.set(instanceId, frame);
            }}
            src={`${embedBase}/embed/writing-micro/v1/?e=${EMBED_ID}&parent=${encodeURIComponent(parentOrigin)}`}
            sandbox="allow-scripts"
            style={{ width: "100%", height: 480, border: "1px solid #ccc" }}
          />
        ))
      )}
    </main>
  );
}
