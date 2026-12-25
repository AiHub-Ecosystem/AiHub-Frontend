import { describe, expect, it } from "vitest";

import { parseFeedback } from "../../embed/writing-micro/src/feedback";

describe("parseFeedback", () => {
  it("reads the grader's headings, lists and emphasis", () => {
    const text = [
      "**Ưu điểm:**",
      "- Có “*academic degrees*” và **ví dụ**.",
      "- Rõ ràng.",
      "",
      "**Gợi ý:**",
      "1) Viết đủ.",
      "2) Thêm số.",
    ].join("\n");

    expect(parseFeedback(text)).toEqual([
      { tag: "p", lines: [[{ text: "Ưu điểm:", tag: "strong" }]] },
      {
        tag: "ul",
        lines: [
          [
            { text: "Có “" },
            { text: "academic degrees", tag: "em" },
            { text: "” và " },
            { text: "ví dụ", tag: "strong" },
            { text: "." },
          ],
          [{ text: "Rõ ràng." }],
        ],
      },
      { tag: "p", lines: [[{ text: "Gợi ý:", tag: "strong" }]] },
      { tag: "ol", lines: [[{ text: "Viết đủ." }], [{ text: "Thêm số." }]] },
    ]);
  });

  it.each([
    "2 * 3 * 4 = 24",
    "<img src=x onerror=alert(1)>",
    "**unclosed",
    "-5",
  ])("keeps %s as literal text", (text) => {
    expect(parseFeedback(text)).toEqual([{ tag: "p", lines: [[{ text }]] }]);
  });

  it("keeps the numbering of an interrupted list", () => {
    expect(
      parseFeedback("1) One\n- detail\n2) Two").map(({ tag, start }) => [
        tag,
        start,
      ])
    ).toEqual([
      ["ol", undefined],
      ["ul", undefined],
      ["ol", 2],
    ]);
  });

  it("has no block for empty feedback", () => {
    expect(parseFeedback("\n \n")).toEqual([]);
  });
});
