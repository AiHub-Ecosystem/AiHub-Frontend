import type { ExerciseType } from "@/data/aiwriting";

/**
 * One sample per `exercise_type` of the `/v2` micro-exercise endpoint, so the
 * Sandbox answers with the type the caller asked for. The shapes are the
 * pinned contract's (checked in tests/unit/sandbox-samples.test.ts).
 */
function exercise(
  type: ExerciseType,
  instruction: string,
  questions: Record<string, unknown>[],
  errorCode = "GRA02"
) {
  return {
    meta: {
      id: `sandbox-${type}`,
      type,
      ai_grading: type === "short_writing" ? "true" : "false",
      error_code: errorCode,
      difficulty: "B2",
      topic: "Environmental protection",
      instruction,
      number_of_questions: questions.length,
      rationale_for_exercise: `Bài mẫu của Sandbox cho lỗi ${errorCode}.`,
    },
    exercise: questions.map((question, index) => ({
      questions_no: index + 1,
      question_image: null,
      ...question,
    })),
  };
}

const NUMBER_OF = "Chủ ngữ chính là “the number”, nên động từ ở số ít.";
const EACH = "“Each” đi với danh từ số ít, nên động từ ở số ít.";

export const SANDBOX_MICRO_EXERCISES: Record<
  ExerciseType,
  ReturnType<typeof exercise>
> = {
  multiple_choice_single: exercise(
    "multiple_choice_single",
    "Chọn câu có chủ ngữ và động từ hòa hợp đúng.",
    [
      {
        question_text: "Câu nào đúng ngữ pháp?",
        explanation: NUMBER_OF,
        options: {
          A: "The number of protected forests are growing.",
          B: "The number of protected forests is growing.",
          C: "The number of protected forests grow.",
          D: "The number of protected forests have grown.",
        },
        correct: "B",
      },
      {
        question_text: "Câu nào đúng ngữ pháp?",
        explanation: EACH,
        options: {
          A: "Each volunteer plant ten trees.",
          B: "Each volunteer have planted ten trees.",
          C: "Each volunteer plants ten trees.",
          D: "Each volunteer are planting ten trees.",
        },
        correct: "C",
      },
    ]
  ),
  multiple_choice_multiple: exercise(
    "multiple_choice_multiple",
    "Chọn tất cả đáp án đúng cho mỗi câu.",
    [
      {
        question_text: "Many communities _______ to reduce plastic waste.",
        explanation: "“Many communities” là số nhiều, nên động từ ở số nhiều.",
        options: {
          A: "is trying",
          B: "are trying",
          C: "has tried",
          D: "have tried",
        },
        correct: ["B", "D"],
      },
      {
        question_text: "The number of cyclists _______ every year.",
        explanation: NUMBER_OF,
        options: { A: "increases", B: "increase", C: "grows", D: "grow" },
        correct: ["A", "C"],
      },
    ]
  ),
  choose_from_list: exercise(
    "choose_from_list",
    "Chọn dạng động từ đúng cho mỗi chỗ trống.",
    [
      {
        question_text: "The number of protected forests _______ growing.",
        explanation: NUMBER_OF,
        options: ["is", "are", "have"],
        correct: "is",
      },
      {
        question_text: "Each volunteer _______ ten trees a month.",
        explanation: EACH,
        options: ["plant", "plants", "are planting"],
        correct: "plants",
      },
    ]
  ),
  gap_filling: exercise(
    "gap_filling",
    "Chia động từ trong ngoặc cho đúng với chủ ngữ.",
    [
      {
        question_text: "The number of protected forests _______ (be) growing.",
        explanation: NUMBER_OF,
        correct: ["is"],
      },
      {
        question_text: "Each volunteer _______ (plant) ten trees every month.",
        explanation: EACH,
        correct: ["plants"],
      },
    ]
  ),
  annotation: exercise(
    "annotation",
    "Bấm vào các từ sai hòa hợp chủ ngữ và động từ.",
    [
      {
        question_text: "Đánh dấu phần động từ sai trong đoạn sau.",
        explanation: NUMBER_OF,
        text_for_annotation:
          "The number of protected forests are growing in many countries. This gives wildlife more space to recover.",
        correct: ["are growing"],
      },
      {
        question_text: "Đánh dấu phần động từ sai trong đoạn sau.",
        explanation: EACH,
        text_for_annotation:
          "Local clean-up days are popular. Each volunteer collect rubbish for two hours.",
        correct: ["collect"],
      },
    ]
  ),
  reorder: exercise(
    "reorder",
    "Sắp xếp các câu thành một đoạn văn mạch lạc.",
    [
      {
        question_text: "Xếp theo thứ tự: vấn đề, hệ quả, giải pháp.",
        explanation:
          "Câu chủ đề nêu vấn đề, câu sau nêu hệ quả, câu cuối đưa ra giải pháp.",
        options: [
          "As a result, many animals lose their natural homes.",
          "Deforestation is one of the most urgent environmental problems.",
          "To tackle this, governments should invest in planting new forests.",
        ],
        correct: "B-A-C",
      },
    ],
    "CC03"
  ),
  short_writing: exercise(
    "short_writing",
    "Viết lại câu cho đúng hòa hợp chủ ngữ và động từ.",
    [
      {
        question_text: "The number of protected forests are growing.",
        explanation: NUMBER_OF,
        hint: ["Tìm danh từ chính của chủ ngữ."],
        correct: {
          sample_answer: "The number of protected forests is growing.",
          ai_grading_rubric: "Chấm 1–10 theo hòa hợp chủ ngữ và động từ.",
          note: null,
        },
      },
    ]
  ),
};
