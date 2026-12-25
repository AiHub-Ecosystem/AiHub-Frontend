export type PlayableQuestion = {
  id: string;
  part: number;
  prompt: string;
  /** Null when the response holds no recording the Console may load. */
  audioUrl: string | null;
};

const AUDIO_HOST = "s3.wispace.app";

function audioUrlOf(value: unknown): string | null {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === "https:" && url.host === AUDIO_HOST ? value : null;
}

/** The questions of a Speaking question list, or none for any other body. */
export function playableQuestions(body: string): PlayableQuestion[] {
  let questions: unknown;
  try {
    questions = JSON.parse(body)?.data?.questions;
  } catch {
    return [];
  }
  if (!Array.isArray(questions)) return [];
  return questions.flatMap((item) =>
    typeof item?.question_id === "string" &&
    typeof item.prompt_text === "string" &&
    "audio_url" in item
      ? [
          {
            id: item.question_id,
            part: Number(item.part),
            prompt: item.prompt_text,
            audioUrl: audioUrlOf(item.audio_url),
          },
        ]
      : []
  );
}
