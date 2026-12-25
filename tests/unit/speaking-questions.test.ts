import { describe, expect, it } from "vitest";
import { playableQuestions } from "@/lib/speaking-questions";

const body = (audio_url: unknown) =>
  JSON.stringify({
    data: {
      questions: [
        { question_id: "q", part: 1, prompt_text: "Why?", audio_url },
      ],
    },
  });

describe("playableQuestions", () => {
  it("reads each question with its recording", () => {
    const url = "https://s3.wispace.app/a.webm?X-Amz-Expires=900";
    expect(playableQuestions(body(url))).toEqual([
      { id: "q", part: 1, prompt: "Why?", audioUrl: url },
    ]);
  });

  it("loads audio from EduAI's storage only", () => {
    for (const url of [
      "https://example.com/a.webm",
      "http://s3.wispace.app/a.webm",
      "javascript:alert(1)",
      null,
    ])
      expect(playableQuestions(body(url))[0].audioUrl).toBeNull();
  });

  it("finds nothing in any other body", () => {
    for (const other of [
      "nope",
      "null",
      '{"data":{"questions":[null,"x"]}}',
      '{"data":{"topics":[]}}',
    ])
      expect(playableQuestions(other)).toEqual([]);
  });
});
