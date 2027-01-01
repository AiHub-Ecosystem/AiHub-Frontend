import { EXERCISE_TYPE_LABELS } from "@/data/aiwriting";
import type { ExerciseType } from "@/embed/writing-micro/src/types";

// A data URL keeps the chart inside the relay's image policy without a session.
const cyclingChart = `data:image/svg+xml,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="520" height="220" viewBox="0 0 520 220">
  <rect width="520" height="220" fill="white"/>
  <g font-family="sans-serif" font-size="17" fill="#22354c">
    <text x="20" y="30" font-weight="bold">Share of commuters who cycle to work</text>
    <path fill="#22716d" d="M80 54h120v26H80z M80 94h200v26H80z M80 134h340v26H80z M80 174h290v26H80z"/>
    <text x="20" y="73">2005</text><text x="210" y="73">12%</text>
    <text x="20" y="113">2010</text><text x="290" y="113">20%</text>
    <text x="20" y="153">2015</text><text x="430" y="153">34%</text>
    <text x="20" y="193">2020</text><text x="380" y="193">29%</text>
  </g>
</svg>`)}`;

export interface Preview {
  readonly type: ExerciseType;
  readonly label: string;
  readonly instruction: string;
  readonly question: {
    readonly question_text: string;
    readonly options?: Readonly<Record<string, string>> | readonly string[];
    readonly text_for_annotation?: string;
    readonly question_image?: string;
  };
}

export const PREVIEWS = [
  {
    type: "multiple_choice_single",
    label: EXERCISE_TYPE_LABELS.multiple_choice_single,
    instruction: "Choose one answer to complete the sentence.",
    question: {
      question_text: "The number of cyclists ___ doubled since 2010.",
      options: { A: "have", B: "has", C: "are", D: "were" },
    },
  },
  {
    type: "multiple_choice_multiple",
    label: EXERCISE_TYPE_LABELS.multiple_choice_multiple,
    instruction: "Select all the phrases that fit the sentence.",
    question: {
      question_text: "Several cities ___ their cycle networks.",
      options: {
        A: "are expanding",
        B: "has expanded",
        C: "is expanding",
        D: "have expanded",
      },
    },
  },
  {
    type: "choose_from_list",
    label: EXERCISE_TYPE_LABELS.choose_from_list,
    instruction: "Choose the phrase that best links the two ideas.",
    question: {
      question_text: "Bus fares fell. ___, passenger numbers rose.",
      options: ["In contrast", "As a result", "Nevertheless"],
    },
  },
  {
    type: "gap_filling",
    label: EXERCISE_TYPE_LABELS.gap_filling,
    instruction: "Fill the gap with a preposition.",
    question: {
      question_text:
        "The share of journeys made by bicycle rose ___ 12% to 20%.",
    },
  },
  {
    type: "annotation",
    label: EXERCISE_TYPE_LABELS.annotation,
    instruction: "Highlight the words that need editing.",
    question: {
      question_text: "Find the subject–verb agreement errors.",
      text_for_annotation:
        "The roads was busy, but the new cycle path were empty.",
    },
  },
  {
    type: "reorder",
    label: EXERCISE_TYPE_LABELS.reorder,
    instruction: "Arrange the sentences into a paragraph.",
    question: {
      question_text: "Start with the problem and finish with the outcome.",
      options: [
        "In response, the council built a protected cycle lane.",
        "A year later, twice as many residents cycled to work.",
        "Heavy traffic made cycling to the station unsafe.",
      ],
    },
  },
  {
    type: "short_writing",
    label: EXERCISE_TYPE_LABELS.short_writing,
    instruction: "Write a topic sentence.",
    question: {
      question_text:
        "Introduce one benefit of cycling to work in a large city.",
    },
  },
  {
    type: "long_writing",
    label: "Viết dài (Task 1)",
    instruction:
      "Writing Task 1: Summarise the bar chart in at least 150 words.",
    question: {
      question_text:
        "Report the main features and make comparisons where relevant.\nShare of commuters cycling to work: 2005 – 12%, 2010 – 20%, 2015 – 34%, 2020 – 29%.",
      question_image: cyclingChart,
    },
  },
] as const satisfies readonly Preview[];

export function previewPayload({ type, instruction, question }: Preview) {
  return {
    meta: { type, instruction },
    exercise: [{ questions_no: 1, ...question }],
    // The standalone renderer requires an ID. This local label cannot be a stored UUID.
    ...(type === "long_writing"
      ? { variant: "standalone", exercise_id: "preview" }
      : {}),
  };
}

const mockLabel = "Mock result (local preview)";
const mockScore = 8;
export const MOCK_GRADE = {
  status: mockLabel,
  score: mockScore,
  comment: "This fixed example does not evaluate or save your answer.",
} as const;
// Only verified attempts can show a score ring. Omit attempt_id to keep history empty.
export const MOCK_SUBMISSION = {
  status: `${mockLabel} · Example score: ${mockScore}/10. No answers were graded or saved.`,
} as const;
