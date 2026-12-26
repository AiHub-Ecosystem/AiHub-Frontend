"use client";

import {
  AnswerGradeScreen,
  GradeScreen,
} from "@/components/console/lms/lms-grade";
import { ExerciseScreen } from "@/components/console/lms/lms-exercise";
import {
  PromptScreen,
  TestListScreen,
  TestScreen,
  TopicScreen,
} from "@/components/console/lms/lms-tests";
import type { Exercise, ExerciseQuestion, LmsView } from "@/lib/lms-view";

const HEADINGS: Record<LmsView["kind"], string> = {
  prompts: "Phòng thi Writing",
  topics: "Đề Speaking",
  tests: "Đề ngẫu nhiên",
  test: "Phòng thi",
  grade: "Kết quả bài làm",
  exercise: "Bài tập",
  "answer-grade": "Kết quả bài tập",
};

/** The body that was sent, read for the few fields a result page repeats. */
function sentText(body: string, name: string): string {
  try {
    const value = JSON.parse(body)?.[name];
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}

/** An answer as the learner's screen, built from the response alone. */
export function LmsResponse({
  view,
  sentBody,
  gradingHref,
  onOpenTest,
  onGradeAnswer,
}: {
  view: LmsView;
  /** The request this answers: a grade does not repeat the essay. */
  sentBody: string;
  gradingHref: string;
  /** Null when the listed tests are samples the API does not have. */
  onOpenTest: ((id: string) => void) | null;
  onGradeAnswer: (
    exercise: Exercise,
    question: ExerciseQuestion,
    answer: string
  ) => void;
}) {
  return (
    <div className="cx-lms">
      <div className="cx-lms-h">
        <div>
          <span>Học viên</span>
          <h3>{HEADINGS[view.kind]}</h3>
        </div>
      </div>
      <div className="cx-lms-b">
        {view.kind === "prompts" ? (
          <PromptScreen gradingHref={gradingHref} prompts={view.prompts} />
        ) : view.kind === "topics" ? (
          <TopicScreen topics={view.topics} />
        ) : view.kind === "tests" ? (
          <TestListScreen onOpen={onOpenTest} tests={view.tests} />
        ) : view.kind === "test" ? (
          <TestScreen
            minutes={view.minutes}
            parts={view.parts}
            title={view.title}
          />
        ) : view.kind === "grade" ? (
          <GradeScreen
            essay={sentText(sentBody, "essay")}
            grade={view}
            question={
              sentText(sentBody, "question") ||
              sentText(sentBody, "prompt_text")
            }
          />
        ) : view.kind === "exercise" ? (
          <ExerciseScreen
            exercise={view.exercise}
            onGrade={(question, answer) =>
              onGradeAnswer(view.exercise, question, answer)
            }
          />
        ) : (
          <AnswerGradeScreen
            answer={sentText(sentBody, "user_answer")}
            comment={view.comment}
            question={sentText(sentBody, "question_text")}
            score={view.score}
          />
        )}
      </div>
    </div>
  );
}
