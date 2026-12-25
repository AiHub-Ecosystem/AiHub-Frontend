/**
 * Reads an API answer as what a learner would see. The body comes from
 * outside, so every field is checked here and the screens can trust it.
 */
import { EXERCISE_TYPE_LABELS, type ExerciseType } from "@/data/aiwriting";

type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value : "");
const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const records = (value: unknown) =>
  Array.isArray(value) ? value.filter(isRecord) : [];
const texts = (value: unknown) =>
  Array.isArray(value)
    ? value.filter(
        (item): item is string => typeof item === "string" && item !== ""
      )
    : [];

/** An address the page may load, or null. */
function httpsUrl(value: unknown): string | null {
  return typeof value === "string" &&
    URL.canParse(value) &&
    new URL(value).protocol === "https:"
    ? value
    : null;
}

/** Text of an HTML fragment; the page never renders markup from an answer. */
function plain(html: string) {
  return html
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/giu, "\n")
    .replace(/<[^>]*>/gu, "")
    .replace(/&nbsp;/gu, " ")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/&amp;/gu, "&")
    .trim();
}

export type Prompt = {
  id: string;
  task: 1 | 2;
  type: string;
  question: string;
  imageUrl: string | null;
};
export type Topic = {
  id: string;
  part: number | null;
  title: string;
  questions: string[];
  cueCard: string[];
};
export type ListedTest = {
  id: string;
  title: string;
  source: string;
  questions: number | null;
  minutes: number | null;
};
export type TestQuestion = {
  id: string;
  label: string;
  text: string;
  options: { key: string; text: string }[];
};
export type TestPart = {
  id: string;
  label: string;
  title: string;
  paragraphs: { label: string; text: string }[];
  audioUrl: string | null;
  groups: {
    id: string;
    instruction: string;
    content: string;
    imageUrl: string | null;
    choices: number;
    questions: TestQuestion[];
  }[];
};
export type Remark = {
  id: string;
  kind: "error" | "suggestion";
  quote: string;
  name: string;
  explanation: string;
  improved: string;
};
export type GradedCriterion = {
  id: string;
  label: string;
  band: number;
  reason: string;
  strengths: string[];
  improvements: string[];
  remarks: Remark[];
};
export type ExerciseQuestion = {
  id: string;
  text: string;
  imageUrl: string | null;
  explanation: string;
  options: { key: string; text: string }[];
  passage: string;
  /** Option keys, accepted answers, wrong phrases or the order, by type. */
  answers: string[];
  hints: string[];
  sampleAnswer: string;
  rubric: string;
};
export type Exercise = {
  type: ExerciseType | "long_writing";
  typeLabel: string;
  topic: string;
  errorCode: string;
  instruction: string;
  questions: ExerciseQuestion[];
};

export type LmsView =
  | { kind: "prompts"; prompts: Prompt[] }
  | { kind: "topics"; topics: Topic[] }
  | { kind: "tests"; tests: ListedTest[] }
  | { kind: "test"; title: string; minutes: number | null; parts: TestPart[] }
  | {
      kind: "grade";
      skill: "writing" | "speaking";
      overall: number;
      summary: string;
      criteria: GradedCriterion[];
      priorities: { code: string; name: string; reason: string }[];
      transcript: string;
    }
  | { kind: "exercise"; exercise: Exercise }
  | { kind: "answer-grade"; score: number; comment: string };

const CRITERION_LABELS: Record<string, string> = {
  task_achievement: "Task Achievement",
  task_response: "Task Response",
  coherence_cohesion: "Coherence & Cohesion",
  lexical_resource: "Lexical Resource",
  grammatical_range_accuracy: "Grammatical Range & Accuracy",
  fluency_coherence: "Fluency & Coherence",
  pronunciation: "Pronunciation",
};

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function priorities(value: unknown) {
  return records(value).map((item) => ({
    code: text(item.code),
    name: text(item.name_vi) || text(item.name_en),
    reason: text(item.reason_vi),
  }));
}

function writingGrade(data: Raw): LmsView | null {
  const overall = number(data.overall_band);
  const criteria = records(data.criteria).flatMap((item): GradedCriterion[] => {
    const id = text(item.id);
    const band = number(item.band);
    if (!id || band === null) return [];
    const remarks = (["errors", "suggestions"] as const).flatMap((list) =>
      records(item[list]).map((remark, index) => ({
        id: `${id}-${list}-${index}`,
        kind: list === "errors" ? ("error" as const) : ("suggestion" as const),
        quote: text(remark.quote),
        name: text(remark.error_name),
        explanation: text(remark.explanation),
        improved: text(remark.improved_version),
      }))
    );
    return [
      {
        id,
        label: CRITERION_LABELS[id] ?? id,
        band,
        reason: text(item.band_reason),
        strengths: texts(item.strengths),
        improvements: texts(item.areas_for_improvement),
        remarks,
      },
    ];
  });
  if (overall === null || criteria.length === 0) return null;
  const summary = isRecord(data.overall_assessment)
    ? data.overall_assessment.summary
    : null;
  return {
    kind: "grade",
    skill: "writing",
    overall,
    summary: isRecord(summary) ? text(summary.overall) : "",
    criteria,
    priorities: priorities(data.error_priority),
    transcript: "",
  };
}

function speakingGrade(data: Raw): LmsView | null {
  const { scores, criteria, transcript, overall_feedback: feedback } = data;
  if (!isRecord(scores) || !isRecord(criteria)) return null;
  const overall = number(scores.overall);
  const graded = Object.entries(criteria).flatMap(
    ([id, item]): GradedCriterion[] => {
      const band = number(scores[id]);
      if (band === null || !isRecord(item)) return [];
      const summary = isRecord(item.summary) ? item.summary : {};
      return [
        {
          id,
          label: CRITERION_LABELS[id] ?? id,
          band,
          reason: text(summary.reason_for_band_vi),
          strengths: texts(summary.strengths_vi),
          improvements: texts(summary.areas_for_improvement_vi),
          remarks: [],
        },
      ];
    }
  );
  if (overall === null || graded.length === 0) return null;
  return {
    kind: "grade",
    skill: "speaking",
    overall,
    summary: isRecord(feedback) ? text(feedback.overview_vi) : "",
    criteria: graded,
    priorities: priorities(data.error_priority),
    transcript: isRecord(transcript) ? text(transcript.text) : "",
  };
}

function exerciseOptions(value: unknown) {
  if (Array.isArray(value))
    return texts(value).map((option, index) => ({
      key: LETTERS[index] ?? String(index + 1),
      text: option,
    }));
  return isRecord(value)
    ? Object.entries(value).map(([key, option]) => ({
        key,
        text: text(option),
      }))
    : [];
}

function exerciseOf(meta: Raw, items: unknown): LmsView | null {
  const type = text(meta.type);
  if (type !== "long_writing" && !Object.hasOwn(EXERCISE_TYPE_LABELS, type))
    return null;
  const questions = records(items).map((item, index): ExerciseQuestion => {
    const { correct } = item;
    const model = isRecord(correct) ? correct : {};
    return {
      id: String(number(item.questions_no) ?? index + 1),
      text: text(item.question_text),
      imageUrl: httpsUrl(item.question_image),
      explanation: text(item.explanation),
      options: exerciseOptions(item.options),
      passage: text(item.text_for_annotation),
      answers:
        type === "reorder"
          ? text(correct).split(/\W+/u).filter(Boolean)
          : typeof correct === "string"
            ? [correct]
            : texts(correct),
      hints: texts(item.hint),
      sampleAnswer: text(model.sample_answer),
      rubric: text(model.ai_grading_rubric),
    };
  });
  if (questions.length === 0) return null;
  return {
    kind: "exercise",
    exercise: {
      type: type as Exercise["type"],
      typeLabel:
        type === "long_writing"
          ? "Viết đoạn dài"
          : EXERCISE_TYPE_LABELS[type as ExerciseType],
      topic: text(meta.topic),
      errorCode: Array.isArray(meta.error_code)
        ? texts(meta.error_code).join(", ")
        : text(meta.error_code),
      instruction: text(meta.instruction),
      questions,
    },
  };
}

function testOf(test: Raw): LmsView | null {
  const audios = records(test.audios);
  const parts = records(test.parts).map((part, partIndex): TestPart => {
    const passage = isRecord(part.passage) ? part.passage : null;
    const label = `Part ${number(part.part_number) ?? partIndex + 1}`;
    return {
      id: String(part.id ?? partIndex),
      label,
      title: passage ? text(passage.title) : text(part.title),
      paragraphs: records(passage?.paragraphs).map((paragraph) => ({
        label: text(paragraph.label),
        text:
          records(paragraph.sentences)
            .map((sentence) => text(sentence.text))
            .join(" ") || plain(text(paragraph.html)),
      })),
      audioUrl: httpsUrl(
        audios.find((audio) => audio.id === part.audio_id)?.url
      ),
      groups: records(part.question_groups).map((group, groupIndex) => ({
        id: `${partIndex}-${groupIndex}`,
        instruction: plain(text(group.instruction)),
        content: plain(text(group.content)),
        imageUrl: isRecord(group.image) ? httpsUrl(group.image.url) : null,
        choices: number(group.max_selections) ?? 1,
        questions: records(group.questions).map((question, index) => {
          const own = records(question.options);
          return {
            id: `${partIndex}-${groupIndex}-${index}`,
            label: Array.isArray(question.numbers)
              ? question.numbers.join("–")
              : String(index + 1),
            text: plain(text(question.text)),
            options: (own.length > 0 ? own : records(group.options)).map(
              (option) => ({
                key: text(option.key),
                text: plain(text(option.text)),
              })
            ),
          };
        }),
      })),
    };
  });
  return parts.length > 0
    ? {
        kind: "test",
        title: text(test.title),
        minutes: number(test.estimated_minutes) ?? number(test.time),
        parts,
      }
    : null;
}

/** The screen an answer's body can be shown as, or null when it has none. */
export function lmsView(body: string): LmsView | null {
  let data: unknown;
  try {
    data = JSON.parse(body)?.data;
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;

  const prompts = records(data.templates);
  if (prompts.length > 0)
    return {
      kind: "prompts",
      prompts: prompts.map((item) => ({
        id: String(item.id),
        task: item.task_type === "Task 1" ? 1 : 2,
        type: text(item.type_name),
        question: text(item.question),
        imageUrl: httpsUrl(item.image_url),
      })),
    };
  const topics = records(data.topics);
  if (topics.length > 0)
    return {
      kind: "topics",
      topics: topics.map((item) => ({
        id: String(item.id),
        part: number(item.part),
        title: text(item.subtopic) || text(item.topic),
        questions: texts(item.questions),
        cueCard: texts(item.cue_card),
      })),
    };
  const tests = records(data.tests);
  if (tests.length > 0)
    return {
      kind: "tests",
      tests: tests.map((item) => ({
        id: String(item.id),
        title: text(item.title),
        source: text(item.source),
        questions: number(item.total_questions),
        minutes: number(item.estimated_minutes),
      })),
    };
  if (isRecord(data.test)) return testOf(data.test);
  if (isRecord(data.meta) && Array.isArray(data.exercise))
    return exerciseOf(data.meta, data.exercise);
  if (isRecord(data.scores)) return speakingGrade(data);
  if (Array.isArray(data.criteria)) return writingGrade(data);
  const score = number(data.score);
  return score === null
    ? null
    : { kind: "answer-grade", score, comment: text(data.comment) };
}

export type MarkedText = { text: string; id: string | null };

/** The essay cut where a quote starts and ends; the first quote wins a clash. */
export function markQuotes(
  essay: string,
  quotes: { id: string; quote: string }[]
): MarkedText[] {
  const spans: { start: number; end: number; id: string }[] = [];
  for (const { id, quote } of quotes) {
    const needle = quote.trim();
    const start = needle ? essay.indexOf(needle) : -1;
    const end = start + needle.length;
    if (start < 0 || spans.some((span) => start < span.end && end > span.start))
      continue;
    spans.push({ start, end, id });
  }
  spans.sort((left, right) => left.start - right.start);
  const pieces: MarkedText[] = [];
  let at = 0;
  for (const { start, end, id } of spans) {
    if (start > at) pieces.push({ text: essay.slice(at, start), id: null });
    pieces.push({ text: essay.slice(start, end), id });
    at = end;
  }
  if (at < essay.length) pieces.push({ text: essay.slice(at), id: null });
  return pieces;
}

export function wordCount(value: string) {
  return value.trim().split(/\s+/u).filter(Boolean).length;
}

const normal = (value: string) =>
  value.trim().replace(/\s+/gu, " ").toLowerCase();

/** The words of an annotation passage, and which ones the key marks. */
export function annotationWords(question: ExerciseQuestion) {
  const spans = question.answers.flatMap((phrase) => {
    const start = question.passage.indexOf(phrase);
    return start < 0 ? [] : [{ start, end: start + phrase.length }];
  });
  return [...question.passage.matchAll(/\S+/gu)].map((match) => ({
    text: match[0],
    wrong: spans.some(
      ({ start, end }) =>
        match.index < end && match.index + match[0].length > start
    ),
  }));
}

/**
 * Whether the learner's answer matches the key in the response. `given` holds
 * option keys, a typed answer, word positions or an order, by exercise type.
 */
export function isAnswerRight(
  type: Exercise["type"],
  question: ExerciseQuestion,
  given: string[]
): boolean {
  // Without a key in the response, nothing can be called right.
  if (question.answers.length === 0) return false;
  switch (type) {
    case "gap_filling":
      return question.answers.some(
        (answer) => normal(answer) === normal(given[0] ?? "")
      );
    case "choose_from_list":
      return (
        question.options.find((option) => option.key === given[0])?.text ===
        question.answers[0]
      );
    case "reorder":
      return given.join() === question.answers.join();
    case "annotation":
      return annotationWords(question).every(
        (word, index) => word.wrong === given.includes(String(index))
      );
    default:
      return (
        given.length === question.answers.length &&
        given.every((key) => question.answers.includes(key))
      );
  }
}
