import { WRITING_TASK1_REQUEST } from "@/data/writing-task1-request";
import { WRITING_TASK2_REQUEST } from "@/data/writing-task2-request";

export type WritingTask = 1 | 2;

export interface LongWritingError {
  readonly criterion: string;
  readonly errorCode: string;
  readonly label: string;
  readonly quote: string;
  readonly explanation: string;
}

export const LONG_WRITING_ERROR_LIMITS = { min: 2, max: 4 } as const;

/**
 * The learner errors a Long Writing exercise can be generated from. A real
 * customer backend takes them from its own graded essays; the demo publishes
 * a fixed set and the browser names codes only, so no free text is relayed.
 */
export const LONG_WRITING_EXERCISES: Record<
  WritingTask,
  {
    readonly topic: string;
    readonly prompt: string;
    readonly questionType: string;
    readonly imageUrl: string | null;
    readonly errors: readonly LongWritingError[];
  }
> = {
  1: {
    topic: "Telecommunications",
    prompt: WRITING_TASK1_REQUEST.question,
    questionType: "bar_chart",
    imageUrl: WRITING_TASK1_REQUEST.image_url,
    errors: [
      {
        criterion: "lexical_resource",
        errorCode: "LR03",
        label: "Chọn từ chưa phù hợp",
        quote: "Mobile calls did a dramatic growth.",
        explanation: "The collocation is 'experienced dramatic growth'.",
      },
      {
        criterion: "lexical_resource",
        errorCode: "LR07",
        label: "Dùng từ thừa, lặp ý",
        quote: "throughout the entire whole period",
        explanation:
          "The words repeat one idea; 'throughout the period' is enough.",
      },
      {
        criterion: "grammar_range_accuracy",
        errorCode: "GRA02",
        label: "Chủ ngữ và động từ không hòa hợp",
        quote: "The number of local calls were falling after 1999.",
        explanation: "The singular subject phrase requires a singular verb.",
      },
    ],
  },
  2: {
    topic: "Education",
    prompt: WRITING_TASK2_REQUEST.question,
    questionType: "discuss_both_views",
    imageUrl: null,
    errors: [
      {
        criterion: "task_response",
        errorCode: "TR05",
        label: "Triển khai ý và dẫn chứng còn yếu",
        quote: "Vocational training is useful for many people.",
        explanation: "The claim has no example or reason to support it.",
      },
      {
        criterion: "coherence_cohesion",
        errorCode: "CC03",
        label: "Nhiều ý chính trong một đoạn",
        quote:
          "Universities teach theory. Tuition fees are high. Many jobs need skills.",
        explanation: "The paragraph moves between unrelated central ideas.",
      },
      {
        criterion: "lexical_resource",
        errorCode: "LR03",
        label: "Chọn từ chưa phù hợp",
        quote: "Students can learn many knowledges.",
        explanation: "'Gain knowledge' is the natural, uncountable form.",
      },
      {
        criterion: "grammar_range_accuracy",
        errorCode: "GRA02",
        label: "Chủ ngữ và động từ không hòa hợp",
        quote: "The number of vocational courses are increasing.",
        explanation: "The singular subject phrase requires a singular verb.",
      },
    ],
  },
};
