import type { PlaygroundParam } from "@/data/console-catalog";

/** What is wrong with a typed value, in words, or null when it can be sent. */
export function paramProblem(
  param: PlaygroundParam,
  raw: string
): string | null {
  const value = raw.trim();
  if (!value)
    return param.required && !param.generate ? `Nhập ${param.name}.` : null;
  if (param.options && !param.options.includes(value))
    return `${param.name} phải là ${param.options.join(", ")}.`;
  if (param.range) {
    const { min, max } = param.range;
    const number = Number(value);
    if (!/^[1-9]\d*$/u.test(value) || number < min || number > max)
      return `${param.name} phải là số nguyên từ ${min} đến ${max}.`;
  }
  return null;
}

/** `data.next_cursor` of a list response, when there is another page. */
export function nextCursor(body: string): string | null {
  try {
    const cursor = JSON.parse(body)?.data?.next_cursor;
    return typeof cursor === "string" && cursor ? cursor : null;
  } catch {
    return null;
  }
}
