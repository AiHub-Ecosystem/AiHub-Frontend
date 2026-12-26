import type { ExerciseType } from "@/data/aiwriting";
import type { CatalogEndpoint } from "@/data/console-catalog";
import { SANDBOX_MICRO_EXERCISES } from "@/data/sandbox-exercises";
import {
  PUBLISHED_SAMPLE_ANSWER_URL,
  SPEAKING_CATALOG_EXAMPLE,
  SPEAKING_SAMPLE_QUESTION,
} from "@/data/speaking-question";
import { WRITING_TASK1_SAMPLE_IMAGE_URL } from "@/data/writing-task1-request";

/**
 * What the Playground answers inside the Sandbox Organization. The shapes are
 * the pinned `/v2` contract's (checked in tests/unit/sandbox-samples.test.ts);
 * the values are written here and never depend on the learner's work.
 */

type CriterionSample = {
  id: string;
  band: number;
  band_reason: string;
  strength: string;
  improve: string;
  errors?: {
    quote: string;
    error_codes: string;
    error_name: string;
    explanation: string;
    improved_version: string;
  }[];
  suggestions?: {
    quote: string;
    explanation: string;
    improved_version: string;
  }[];
};

function criterion({
  strength,
  improve,
  errors = [],
  suggestions = [],
  ...rest
}: CriterionSample) {
  return {
    ...rest,
    strengths: [strength],
    areas_for_improvement: [improve],
    errors,
    suggestions,
    feedback_detail: ["Đây là nhận xét mẫu của Sandbox."],
  };
}

/** How the grading service quotes a remark about the essay as a whole. */
const WHOLE_ESSAY = "Toàn bài viết";

/** Every quote is in WRITING_TASK1_REQUEST's essay, so a reader can find it. */
const TASK1_CRITERIA = [
  criterion({
    id: "task_achievement",
    band: 7,
    band_reason: "Có đoạn tổng quan rõ và chọn đúng các số liệu chính.",
    strength: "Đoạn tổng quan nêu được xu hướng của cả ba nhóm.",
    improve: "Thêm một phép so sánh tỉ lệ giữa hai nhóm số liệu.",
    suggestions: [
      {
        quote: "standing at roughly 2 billion minutes",
        explanation: "So sánh với nhóm lớn nhất giúp số liệu có ý nghĩa hơn.",
        improved_version:
          "standing at roughly 2 billion minutes, less than 3% of the local figure",
      },
    ],
  }),
  criterion({
    id: "coherence_cohesion",
    band: 7,
    band_reason: "Các đoạn nối tiếp nhau theo một mạch rõ ràng.",
    strength: "Chia đoạn hợp lý theo thời gian.",
    improve: "Dùng từ nối thể hiện rõ hai xu hướng trái ngược.",
    suggestions: [
      {
        quote: "Meanwhile, national and international calls increased",
        explanation:
          "“Meanwhile” chỉ nói về thời gian, chưa cho thấy xu hướng ngược lại.",
        improved_version:
          "By contrast, national and international calls increased",
      },
    ],
  }),
  criterion({
    id: "lexical_resource",
    band: 6,
    band_reason: "Từ vựng đủ dùng cho biểu đồ, còn lỗi viết từ ghép.",
    strength: "Dùng đúng các động từ chỉ xu hướng.",
    improve: "Thêm gạch nối cho từ ghép đứng trước danh từ.",
    errors: [
      {
        quote: "local fixed line calls",
        error_codes: "LR02",
        error_name: "Word Formation (Affixation and Compounding)",
        explanation:
          "“Fixed-line” bổ nghĩa cho “calls” nên cần gạch nối. Lỗi này lặp lại nhiều lần trong bài.",
        improved_version: "local fixed-line calls",
      },
    ],
  }),
  criterion({
    id: "grammatical_range_accuracy",
    band: 7,
    band_reason: "Nhiều câu phức đúng, một phép so sánh chưa cân đối.",
    strength: "Dùng đúng mệnh đề quan hệ và cụm phân từ.",
    improve: "So sánh số liệu với số liệu, không so với tên nhóm.",
    suggestions: [
      {
        quote:
          "higher than national and international fixed line calls at around 38 billion minutes",
        explanation: "Vế sau cần nhắc lại “số liệu” để so sánh cùng loại.",
        improved_version:
          "higher than the figure for national and international fixed-line calls, at around 38 billion minutes",
      },
    ],
  }),
];

/** Every quote is in WRITING_TASK2_REQUEST's essay, so a reader can find it. */
const TASK2_CRITERIA = [
  criterion({
    id: "task_response",
    band: 5,
    band_reason: "Có lập trường rõ, nhưng bài quá ngắn để phát triển ý.",
    strength: "Nêu cả hai quan điểm và ý kiến của người viết.",
    improve: "Viết đủ 250 từ và thêm ví dụ cho mỗi quan điểm.",
    errors: [
      {
        quote: WHOLE_ESSAY,
        error_codes: "TR08",
        error_name: "Underlength (Task 2)",
        explanation:
          "Bài dài khoảng 120 từ, trong khi đề yêu cầu tối thiểu 250 từ.",
        improved_version:
          "Viết thêm một đoạn cho mỗi quan điểm, mỗi đoạn có một ví dụ cụ thể.",
      },
    ],
    suggestions: [
      {
        quote: "people who can build, repair and maintain",
        explanation: "Nêu nghề cụ thể để ý này thuyết phục hơn.",
        improved_version:
          "people who can build, repair and maintain, such as electricians and mechanics",
      },
    ],
  }),
  criterion({
    id: "coherence_cohesion",
    band: 6,
    band_reason: "Ý đi đúng thứ tự, nhưng cả bài chỉ có một đoạn.",
    strength: "Từ nối giữa các câu tự nhiên.",
    improve: "Tách mỗi quan điểm thành một đoạn riêng.",
    errors: [
      {
        quote: WHOLE_ESSAY,
        error_codes: "CC01",
        error_name: "Faulty Paragraphing",
        explanation: "Cả bài là một đoạn, nên khó tách hai quan điểm.",
        improved_version:
          "Chia thành bốn đoạn: mở bài, hai đoạn thân bài và kết bài.",
      },
    ],
    suggestions: [
      {
        quote: "Vocational training, by contrast, turns that analysis",
        explanation: "Quan điểm thứ hai bắt đầu ở đây, nên mở đoạn mới.",
        improved_version:
          "On the other hand, vocational training turns that analysis",
      },
    ],
  }),
  criterion({
    id: "lexical_resource",
    band: 7,
    band_reason: "Từ vựng học thuật tự nhiên, đôi chỗ còn lặp.",
    strength: "Dùng đúng nhiều cụm từ theo chủ đề giáo dục.",
    improve: "Thay các từ bị lặp bằng từ gần nghĩa.",
    suggestions: [
      {
        quote: "serves a society that needs",
        explanation: "“Society” và “needs” lặp lại ngay ở câu sau.",
        improved_version: "supports a country that depends on",
      },
    ],
  }),
  criterion({
    id: "grammatical_range_accuracy",
    band: 7,
    band_reason: "Nhiều câu phức đúng, vài câu còn khó đọc.",
    strength: "Phần lớn câu không mắc lỗi.",
    improve: "Viết đủ đại từ quan hệ trong câu dài.",
    suggestions: [
      {
        quote: "a subject a university should offer",
        explanation:
          "Câu lược bỏ đại từ quan hệ; viết đầy đủ sẽ dễ đọc hơn trong bài học thuật.",
        improved_version: "a subject that universities should offer",
      },
    ],
  }),
];

const PRIORITIES = {
  1: [
    {
      rank: 1,
      group: "lexical_resource",
      code: "LR02",
      name_en: "Word Formation (Affixation and Compounding)",
      name_vi: "Cấu tạo từ và từ ghép",
      reason_vi: "Lỗi này lặp lại nhiều lần và dễ sửa trước tiên.",
    },
  ],
  2: [
    {
      rank: 1,
      group: "task_achievement_response_coherence_cohesion",
      code: "TR08",
      name_en: "Underlength (Task 2)",
      name_vi: "Bài chưa đủ số từ",
      reason_vi: "Bài ngắn làm giảm điểm Task Response nhiều nhất.",
    },
    {
      rank: 2,
      group: "task_achievement_response_coherence_cohesion",
      code: "CC01",
      name_en: "Faulty Paragraphing",
      name_vi: "Chia đoạn chưa hợp lý",
      reason_vi: "Chia đoạn rõ giúp người đọc theo được hai quan điểm.",
    },
  ],
};

function writingGrade(task: 1 | 2) {
  const priorities = PRIORITIES[task];
  return {
    overall_band: task === 1 ? 7 : 6.5,
    criteria: task === 1 ? TASK1_CRITERIA : TASK2_CRITERIA,
    overall_assessment: {
      summary: {
        overall:
          "Kết quả mẫu của Sandbox: điểm không đổi theo bài bạn gửi lên.",
        detail: [
          task === 1
            ? "Bài đạt band 7 ở ba tiêu chí, band 6 ở từ vựng."
            : "Bài mạnh ở từ vựng và ngữ pháp, mất điểm vì quá ngắn.",
        ],
        cta:
          task === 1
            ? "Luyện viết từ ghép có gạch nối trước."
            : "Luyện phát triển ý cho đủ 250 từ trước.",
      },
      progress: {
        status: "first_submission",
        error_recur: [],
        error_impro: [],
        error_new: priorities.map((item) => item.code),
      },
    },
    error_priority: priorities,
    data_micro: {},
  };
}

const TRANSCRIPT =
  "Yes, I enjoy living in my hometown because the people are friendly.";

function speakingCriterion(reason: string, strength: string, improve: string) {
  return {
    summary: {
      reason_for_band_vi: reason,
      strengths_vi: [strength],
      areas_for_improvement_vi: [improve],
    },
    diagnostics: null,
  };
}

function speakingGrade(now: Date) {
  const question = SPEAKING_CATALOG_EXAMPLE[0];
  return {
    meta: {
      schema_version: "2.4",
      result_type: "question_result",
      test_id: null,
      test_type: "practice",
      part: question.part,
      question_id: question.question_id,
      response_id: "sandbox-response-1",
      part_result_id: null,
      graded_at: now.toISOString(),
    },
    transcript: {
      text: TRANSCRIPT,
      stats: {
        word_count: TRANSCRIPT.split(" ").length,
        speaking_seconds: 6.5,
      },
      tokens: TRANSCRIPT.split(" ").map((text, index) => ({
        index,
        text,
        start_ms: index * 500,
        end_ms: index * 500 + 450,
      })),
    },
    scores: {
      overall: 6.5,
      fluency_coherence: 7,
      lexical_resource: 6,
      grammatical_range_accuracy: 7,
      pronunciation: 6,
      is_provisional: false,
    },
    overall_feedback: {
      overview_vi:
        "Kết quả mẫu của Sandbox: điểm không đổi theo file ghi âm bạn gửi lên.",
      details: [
        {
          criterion: "fluency_coherence",
          comment_vi: "Câu trả lời đúng trọng tâm và có lý do đi kèm.",
        },
      ],
    },
    criteria: {
      fluency_coherence: speakingCriterion(
        "Nói liền mạch, ít ngập ngừng.",
        "Trả lời thẳng câu hỏi.",
        "Nói dài hơn bằng một ví dụ."
      ),
      lexical_resource: speakingCriterion(
        "Từ vựng đúng nhưng còn đơn giản.",
        "Dùng đúng từ theo chủ đề.",
        "Thêm vài cụm từ cụ thể hơn."
      ),
      grammatical_range_accuracy: speakingCriterion(
        "Có câu ghép và không mắc lỗi lớn.",
        "Dùng đúng mệnh đề với because.",
        "Thử thêm thì quá khứ khi kể lại."
      ),
      pronunciation: speakingCriterion(
        "Dễ hiểu, một vài âm cuối chưa rõ.",
        "Trọng âm từ phần lớn chính xác.",
        "Phát âm rõ âm cuối /z/ và /s/."
      ),
    },
    error_priority: [
      {
        rank: 1,
        group: "pronunciation",
        code: "PRON01",
        name_en: "Final consonants",
        name_vi: "Âm cuối",
        reason_vi: "Âm cuối rõ giúp người nghe hiểu nhanh hơn.",
      },
    ],
  };
}

/** The type asked for, or short writing when the body names none. */
function microExercise(body: string) {
  let type: unknown;
  try {
    type = JSON.parse(body)?.exercise_type;
  } catch {
    type = null;
  }
  return typeof type === "string" &&
    Object.hasOwn(SANDBOX_MICRO_EXERCISES, type)
    ? SANDBOX_MICRO_EXERCISES[type as ExerciseType]
    : SANDBOX_MICRO_EXERCISES.short_writing;
}

const LONG_WRITING_EXERCISE = {
  meta: {
    id: "sandbox-long-1",
    type: "long_writing",
    ai_grading: "yes",
    error_code: ["CC03", "GRA02"],
    difficulty: "medium",
    topic: "Environmental protection",
    instruction: "Viết một đoạn 80–100 từ và tránh hai lỗi đã nêu.",
    number_of_questions: 1,
  },
  exercise: [
    {
      questions_no: 1,
      question_text: "Why should cities plant more trees?",
      question_image: null,
      explanation: "Nối câu bằng mệnh đề đầy đủ và kiểm tra động từ.",
      hint: ["because", "the number of"],
      correct: {
        sample_answer:
          "Cities should plant more trees because shade lowers summer temperatures. The number of green streets is also a sign of a healthy city.",
        ai_grading_rubric: "Chấm 1–10 theo liên kết câu và ngữ pháp.",
      },
    },
  ],
};

type ListedTest = {
  id: number;
  parts: number[];
  title: string;
  source: string;
  total_questions: number;
  estimated_minutes: number;
  difficulty: string;
  unit: string;
  question_types: string[];
};

function listedTest(
  id: number,
  title: string,
  minutes: number,
  questionType: string
): ListedTest {
  return {
    id,
    parts: [1],
    title,
    source: "EduAI Sandbox",
    total_questions: 1,
    estimated_minutes: minutes,
    difficulty: "medium",
    unit: "part",
    question_types: [questionType],
  };
}

const READING_TESTS = [
  listedTest(1, "Reading mẫu: City gardens", 10, "true_false_not_given"),
  listedTest(2, "Reading mẫu: Night trains", 10, "true_false_not_given"),
];
const LISTENING_TESTS = [
  listedTest(1, "Listening mẫu: Library tour", 5, "true_false_not_given"),
  listedTest(2, "Listening mẫu: Booking a room", 5, "true_false_not_given"),
];

const TRUE_FALSE = ["TRUE", "FALSE", "NOT GIVEN"].map((key) => ({
  key,
  text: key,
}));

function questionGroup(type: string, instruction: string, text: string) {
  return {
    id: 1,
    range: [1, 1],
    type,
    widget: "radio",
    instruction,
    options: TRUE_FALSE,
    max_selections: 1,
    questions: [{ id: 1, numbers: [1], points_possible: 1, text }],
  };
}

function testHeader(test: ListedTest) {
  return {
    id: test.id,
    title: test.title,
    source: test.source,
    time: test.estimated_minutes,
    total_questions: test.total_questions,
    difficulty: test.difficulty,
    estimated_minutes: test.estimated_minutes,
  };
}

function readingTest(test: ListedTest) {
  return {
    ...testHeader(test),
    test_type: "reading",
    parts: [
      {
        id: 1,
        part_number: 1,
        question_groups: [
          questionGroup(
            "true_false_not_given",
            "Choose TRUE, FALSE or NOT GIVEN.",
            "The passage was written for the Sandbox."
          ),
        ],
        passage: {
          id: 1,
          title: test.title,
          source: test.source,
          question_range: [1, 1],
          paragraphs: [
            {
              id: "A",
              kind: "paragraph",
              label: "A",
              html: "<p>This short passage was written for the Sandbox.</p>",
              sentences: [
                {
                  index: 0,
                  text: "This short passage was written for the Sandbox.",
                },
              ],
            },
          ],
          footnotes: [],
        },
      },
    ],
  };
}

function listeningTest(test: ListedTest) {
  return {
    ...testHeader(test),
    test_type: "full",
    topic: "Daily life",
    thumbnail_url: "https://example.com/eduai-sandbox/listening.png",
    audios: [
      {
        id: "audio-1",
        url: "https://example.com/eduai-sandbox/listening.mp3",
        duration_ms: 60_000,
        intro_end_ms: 5_000,
        mime_type: "audio/mpeg",
      },
    ],
    parts: [
      {
        id: "part-1",
        part_number: 1,
        title: "Part 1",
        audio_id: "audio-1",
        question_groups: [
          questionGroup(
            "true_false_not_given",
            "Choose TRUE, FALSE or NOT GIVEN.",
            "The recording was made for the Sandbox."
          ),
        ],
      },
    ],
  };
}

function template(task: 1 | 2, id: number, question: string, type: string) {
  return {
    id,
    task_type: `Task ${task}`,
    question,
    type_name: type,
    source_name: "EduAI Sandbox",
    image_analysis_status: task === 1,
    ...(task === 1 ? { image_url: WRITING_TASK1_SAMPLE_IMAGE_URL } : {}),
  };
}

const TASK1_TEMPLATES = [
  template(1, 1, "Summarise the information in the chart.", "Line graph"),
  template(1, 2, "Compare the figures shown in the chart.", "Bar chart"),
];
const TASK2_TEMPLATES = [
  template(
    2,
    1,
    "Some people prefer studying alone. Others prefer groups. Discuss both views.",
    "Discussion"
  ),
  template(
    2,
    2,
    "Cities should close their centres to private cars. Do you agree?",
    "Opinion"
  ),
];

const SPEAKING_TOPICS = [
  {
    id: 1,
    topic: "Hometown",
    subtopic: "Living in your hometown",
    part: 1,
    difficulty: "medium",
    permanent_topic: true,
    source: "EduAI Sandbox",
    questions: SPEAKING_CATALOG_EXAMPLE.map((item) => item.prompt_text),
    created_at: "2026-12-26T00:00:00.000Z",
  },
];

type Values = Record<string, string>;

/** One item per call, as AIHUB does; the clock stands in for its random pick. */
function pickOne<T>(items: T[], now: Date) {
  const index = now.getTime() % items.length;
  return items.slice(index, index + 1);
}

/** The `data` of each endpoint's answer; null means that id does not exist. */
const SAMPLES: Record<
  string,
  (values: Values, now: Date, body: string) => unknown
> = {
  "kho-de.writing.task1-templates": (_values, now) => ({
    templates: pickOne(TASK1_TEMPLATES, now),
    next_cursor: null,
  }),
  "kho-de.writing.task2-templates": (_values, now) => ({
    templates: pickOne(TASK2_TEMPLATES, now),
    next_cursor: null,
  }),
  "kho-de.speaking.questions": (values) => {
    const part = Number.parseInt(values.part ?? "", 10) || null;
    return {
      part,
      questions: SPEAKING_CATALOG_EXAMPLE.filter(
        (question) => part === null || question.part === part
      ).map((question) => ({
        ...question,
        // Only one recording is public, so only its question can be played.
        audio_url:
          question === SPEAKING_SAMPLE_QUESTION
            ? PUBLISHED_SAMPLE_ANSWER_URL
            : `https://example.com/eduai-sandbox/${question.question_id}.webm`,
      })),
    };
  },
  "kho-de.speaking.library": (_values, now) => ({
    topics: pickOne(SPEAKING_TOPICS, now),
    next_cursor: null,
  }),
  "kho-de.reading.tests": (_values, now) => ({
    tests: pickOne(READING_TESTS, now),
    next_cursor: null,
  }),
  "kho-de.reading.test": (values) => {
    const test = READING_TESTS.find((item) => String(item.id) === values.id);
    return test ? { test: readingTest(test) } : null;
  },
  "kho-de.listening.tests": (_values, now) => ({
    tests: pickOne(LISTENING_TESTS, now),
    next_cursor: null,
  }),
  "kho-de.listening.test": (values) => {
    const test = LISTENING_TESTS.find((item) => String(item.id) === values.id);
    return test ? { test: listeningTest(test) } : null;
  },
  "cham-chua.writing.task1-grade": () => writingGrade(1),
  "cham-chua.writing.task2-grade": () => writingGrade(2),
  "cham-chua.speaking.question-grade": (_values, now) => speakingGrade(now),
  "bai-tap.writing.micro": (_values, _now, body) => microExercise(body),
  "bai-tap.writing.long": () => LONG_WRITING_EXERCISE,
  "bai-tap.writing.grade": () => ({
    score: 9,
    comment: "Kết quả mẫu của Sandbox: câu đúng ngữ pháp và đúng cụm từ.",
  }),
};

export type SandboxAnswer = {
  status: number;
  statusText: string;
  requestId: string;
  body: string;
};

/** The sample answer to one catalog endpoint, or null when it has none. */
export function sandboxAnswer(
  endpoint: CatalogEndpoint,
  values: Values,
  requestId: string,
  now: Date,
  /** Read for `exercise_type` only; the rest of the work changes nothing. */
  body = ""
): SandboxAnswer | null {
  const sample = SAMPLES[endpoint.id];
  if (!sample) return null;
  const data = sample(values, now, body);
  if (data === null)
    return {
      status: 404,
      statusText: "Not Found",
      requestId,
      body: JSON.stringify({
        error: {
          code: "NOT_FOUND",
          message: "No sample with this id. Use an id from the list endpoint.",
          request_id: requestId,
          retryable: false,
        },
      }),
    };
  const service = endpoint.path.split("/")[3];
  return {
    status: 200,
    statusText: "OK",
    requestId,
    body: JSON.stringify({
      data,
      meta: {
        request_id: requestId,
        service,
        operation:
          endpoint.id === "kho-de.speaking.questions"
            ? "speaking.questions"
            : `sandbox.${endpoint.id}`,
        ...(endpoint.method === "POST"
          ? {
              timing: { downstream_ms: 0, gateway_overhead_ms: 0, total_ms: 0 },
            }
          : {}),
      },
    }),
  };
}
