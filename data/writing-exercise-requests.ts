/**
 * Example bodies for the `/v2` Writing exercise endpoints. Adapted from the
 * aihub-be fixtures (test/fixtures/ai-writing) to the public request shape.
 */
const PROMPT =
  "Some people believe communities should protect the natural environment. Discuss the problems and possible solutions.";

const AGREEMENT_ERROR = {
  criterion: "grammatical_range_accuracy",
  error_code: "GRA02",
  prompt: PROMPT,
  question_type: "problem_solution",
  comments: [
    {
      quote: "The number of endangered species are increasing.",
      explanation: "The singular subject phrase requires a singular verb.",
    },
  ],
};

export const MICRO_EXERCISE_REQUEST = {
  topic: "Environmental protection",
  writing_task: 2,
  ...AGREEMENT_ERROR,
  exercise_type: "short_writing",
};

export const LONG_WRITING_EXERCISE_REQUEST = {
  topic: "Environmental protection",
  writing_task: 2,
  errors: [
    {
      criterion: "coherence_cohesion",
      error_code: "CC03",
      prompt: PROMPT,
      question_type: "problem_solution",
      comments: [
        {
          quote:
            "People should protect forests. Because forests are important.",
          explanation: "The ideas are connected with a sentence fragment.",
        },
      ],
    },
    AGREEMENT_ERROR,
  ],
};

export const MICRO_EXERCISE_GRADE_REQUEST = {
  exercise_type: "short_writing",
  instruction: "Rewrite the sentence using the phrase 'play a vital role'.",
  question_no: 1,
  question_text: "Forests are important for protecting biodiversity.",
  question_image: null,
  hint: ["play a vital role in", "biodiversity"],
  sample_answer: "Forests play a vital role in protecting biodiversity.",
  ai_grading_rubric:
    "Score 1-10 for accurate collocation, grammar, and academic vocabulary.",
  note: null,
  user_answer: "Forests play a vital role in protecting biodiversity.",
};
