/**
 * The Console's products and which usage rows belong to each. A prefix list
 * keeps `/v1` beside `/v2`, because a customer may still call `/v1` until it
 * stops on 2027-11-02. The endpoints themselves are in console-catalog.ts.
 */

export type ProductSlug = "writing" | "speaking" | "exercise" | "roadmap";

export type ProductStatus = "stable" | "beta" | "soon";

export type ConsoleProduct = {
  slug: ProductSlug;
  title: string;
  status: ProductStatus;
  description: string;
  /** The Organization entitlement that turns the product on, if any. */
  entitlement: string | null;
  /** The API key scopes a key needs to call it. */
  scopes: string[];
  /** Path prefixes whose usage rows belong to this product. */
  usagePrefixes: string[];
  docsHref: string;
};

export const CONSOLE_PRODUCTS: ConsoleProduct[] = [
  {
    slug: "writing",
    title: "Chấm Writing",
    status: "stable",
    description:
      "Chấm IELTS Writing Task 1 và Task 2 theo 4 tiêu chí, trả band, nhận xét và lỗi theo câu.",
    entitlement: "writing",
    scopes: ["writing.grade"],
    usagePrefixes: [
      "/v1/ielts/writing/",
      "/v2/ielts/writing/task1/grade",
      "/v2/ielts/writing/task2/grade",
    ],
    docsHref: "/docs/reference",
  },
  {
    slug: "speaking",
    title: "Chấm Speaking",
    status: "stable",
    description:
      "Chấm IELTS Speaking Part 1–3 từ file ghi âm, trả band theo 4 tiêu chí và transcript.",
    entitlement: "speaking",
    scopes: ["speaking.grade"],
    usagePrefixes: [
      "/v1/ielts/speaking/",
      "/v1/speaking/",
      "/v2/ielts/speaking/questions/grade",
      "/v2/ielts/speaking/parts/",
      "/v2/ielts/speaking/tests/",
      "/v2/ielts/speaking/grading-jobs",
      "/v2/speaking/",
    ],
    docsHref: "/docs/reference",
  },
  {
    slug: "exercise",
    title: "Tạo bài tập",
    status: "beta",
    description:
      "Sinh bài tập Writing luyện đúng lỗi học viên mắc, từ bài làm thật cùng lỗi.",
    entitlement: "writing",
    scopes: ["writing.exercise"],
    usagePrefixes: [
      "/v2/ielts/writing/micro-exercises",
      "/v2/ielts/writing/long-writing-exercises",
      "/v2/ielts/writing/practice-",
    ],
    docsHref: "/docs/reference",
  },
  {
    slug: "roadmap",
    title: "Lộ trình học",
    status: "soon",
    description:
      "Đề xuất lộ trình theo tuần từ band hiện tại, band mục tiêu và ngày thi. Chưa có API.",
    entitlement: null,
    scopes: [],
    usagePrefixes: [],
    docsHref: "/docs",
  },
];

export function consoleProduct(slug: string): ConsoleProduct | undefined {
  return CONSOLE_PRODUCTS.find((product) => product.slug === slug);
}

export const PRODUCT_STATUS_LABELS: Record<ProductStatus, string> = {
  stable: "Stable",
  beta: "Beta",
  soon: "Sắp có",
};
