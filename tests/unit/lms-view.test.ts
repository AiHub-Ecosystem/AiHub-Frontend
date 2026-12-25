import { describe, expect, it } from "vitest";
import { EXERCISE_TYPE_LABELS, type ExerciseType } from "@/data/aiwriting";
import { CATALOG_GROUPS, isCallable } from "@/data/console-catalog";
import { sandboxAnswer } from "@/data/sandbox-samples";
import { WRITING_TASK1_REQUEST } from "@/data/writing-task1-request";
import { WRITING_TASK2_REQUEST } from "@/data/writing-task2-request";
import { hasLmsScreen } from "@/components/console/lms/lms-request";
import {
  annotationWords,
  isAnswerRight,
  lmsView,
  markQuotes,
  type Exercise,
} from "@/lib/lms-view";
import { playableQuestions } from "@/lib/speaking-questions";

const endpoints = CATALOG_GROUPS.flatMap((group) => group.pages)
  .flatMap((page) => page.endpoints)
  .filter(isCallable);

function answerOf(id: string, body = "") {
  const endpoint = endpoints.find((item) => item.id === id)!;
  return sandboxAnswer(endpoint, { id: "1" }, "req_x", new Date(0), body)!.body;
}

function exerciseOf(type: string): Exercise {
  const view = lmsView(
    answerOf("bai-tap.writing.micro", JSON.stringify({ exercise_type: type }))
  );
  if (view?.kind !== "exercise") throw new Error(`no exercise for ${type}`);
  return view.exercise;
}

describe("Demo screens", () => {
  it.each(endpoints.map((endpoint) => endpoint.id))(
    "%s has a request screen and a response screen",
    (id) => {
      const body = answerOf(id);
      expect(hasLmsScreen(id)).toBe(true);
      expect(lmsView(body) !== null || playableQuestions(body).length > 0).toBe(
        true
      );
    }
  );

  it.each(["", "not json", "[]", '{"data":null}', '{"error":{"code":"X"}}'])(
    "shows no screen for %j",
    (body) => expect(lmsView(body)).toBeNull()
  );

  it("drops markup and unsafe addresses from an answer", () => {
    const view = lmsView(
      JSON.stringify({
        data: {
          test: {
            title: "T",
            parts: [
              {
                question_groups: [
                  {
                    content: "<p>One</p><img src=x onerror=alert(1)>Two",
                    image: { url: "javascript:alert(1)" },
                    questions: [],
                  },
                ],
              },
            ],
          },
        },
      })
    );
    if (view?.kind !== "test") throw new Error("no test");
    const [group] = view.parts[0].groups;
    expect(group.content).toBe("One\nTwo");
    expect(group.imageUrl).toBeNull();
  });
});

describe("sample grades", () => {
  it.each([
    ["cham-chua.writing.task1-grade", WRITING_TASK1_REQUEST.essay],
    ["cham-chua.writing.task2-grade", WRITING_TASK2_REQUEST.essay],
  ])("%s quotes sentences the sample essay has", (id, essay) => {
    const view = lmsView(answerOf(id));
    if (view?.kind !== "grade") throw new Error("no grade");
    for (const criterion of view.criteria)
      for (const { quote } of criterion.remarks)
        if (quote !== "Toàn bài viết") expect(essay).toContain(quote);
  });
});

describe("markQuotes", () => {
  it("cuts the essay at each quote and keeps every character", () => {
    const pieces = markQuotes("one two three", [
      { id: "b", quote: "three" },
      { id: "a", quote: "one" },
      { id: "missing", quote: "four" },
      { id: "clash", quote: "two three" },
    ]);
    expect(pieces).toEqual([
      { text: "one", id: "a" },
      { text: " two ", id: null },
      { text: "three", id: "b" },
    ]);
  });
});

describe("isAnswerRight", () => {
  const RIGHT: Partial<Record<ExerciseType, string[]>> = {
    multiple_choice_single: ["B"],
    multiple_choice_multiple: ["D", "B"],
    choose_from_list: ["A"],
    gap_filling: [" IS "],
    reorder: ["B", "A", "C"],
  };

  it.each(Object.entries(RIGHT))("checks %s", (type, given) => {
    const exercise = exerciseOf(type);
    expect(isAnswerRight(exercise.type, exercise.questions[0], given)).toBe(
      true
    );
    expect(isAnswerRight(exercise.type, exercise.questions[0], ["C"])).toBe(
      false
    );
    expect(isAnswerRight(exercise.type, exercise.questions[0], [])).toBe(false);
  });

  it("checks annotation by the words marked", () => {
    const { type, questions } = exerciseOf("annotation");
    const words = annotationWords(questions[0]);
    const wrong = words.flatMap((word, index) =>
      word.wrong ? [String(index)] : []
    );
    expect(wrong.map((index) => words[Number(index)].text)).toEqual([
      "are",
      "growing",
    ]);
    expect(isAnswerRight(type, questions[0], wrong)).toBe(true);
    expect(isAnswerRight(type, questions[0], [...wrong, "0"])).toBe(false);
  });

  it.each(["choose_from_list", "multiple_choice_multiple"])(
    "never calls %s right when the response has no key",
    (type) => {
      const exercise = exerciseOf(type);
      const question = { ...exercise.questions[0], answers: [] };
      expect(isAnswerRight(exercise.type, question, [])).toBe(false);
    }
  );

  it("covers every exercise type the API can return", () => {
    for (const type of Object.keys(EXERCISE_TYPE_LABELS))
      expect(exerciseOf(type).type).toBe(type);
  });
});
