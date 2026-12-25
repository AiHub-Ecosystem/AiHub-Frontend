import { MAX_SPEAKING_BYTES, MAX_SPEAKING_MIB } from "@/data/speaking-contract";

/** The API tells formats apart by the file name's extension, not by its type. */
export const AUDIO_EXTENSIONS = ["wav", "mp3", "m4a", "webm", "ogg"] as const;
/** Smaller than this and the API answers that there is no sound to grade. */
const MIN_AUDIO_BYTES = 100;
const MAX_FILE_NAME_CHARS = 255;

/** Why the API would refuse this recording, in words, or null when it fits. */
export function audioProblem(file: {
  name: string;
  size: number;
}): string | null {
  const extension = file.name.toLowerCase().split(".").pop();
  if (
    !file.name.includes(".") ||
    !AUDIO_EXTENSIONS.some((item) => item === extension)
  )
    return "File phải là WAV, MP3, M4A, WebM hoặc OGG.";
  if (file.name.length > MAX_FILE_NAME_CHARS || /\p{Cc}/u.test(file.name))
    return "Tên file quá dài hoặc có ký tự lạ. Đổi tên rồi chọn lại.";
  if (file.size < MIN_AUDIO_BYTES) return "File rỗng hoặc không có tiếng.";
  if (file.size > MAX_SPEAKING_BYTES)
    return `File lớn hơn ${MAX_SPEAKING_MIB} MB. Nén lại hoặc cắt ngắn rồi chọn lại.`;
  return null;
}

export function fileSizeLabel(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}
