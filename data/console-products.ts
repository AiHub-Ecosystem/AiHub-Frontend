/**
 * The products the Console's left rail lists, with the endpoints a customer
 * calls for each. Paths come from the pinned aihub-be contract
 * (data/aihub-contract/openapi.json) except where `availability` says
 * otherwise, so a path copied from the Console is one the API answers.
 */

export type ProductSlug = "writing" | "speaking" | "exercise" | "roadmap";

export type ProductStatus = "stable" | "beta" | "soon";

export type ProductEndpoint = {
  method: "GET" | "POST";
  path: string;
  summary: string;
  /**
   * `public`: in the pinned contract. `async`: the v2 grader, documented on
   * /docs/async-grading but outside the pinned contract. `internal`: served by
   * the grader with no public base URL yet. `planned`: not built.
   */
  availability: "public" | "async" | "internal" | "planned";
};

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
  endpoints: ProductEndpoint[];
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
    usagePrefixes: ["/v1/ielts/writing/", "/v2/jobs/writing"],
    endpoints: [
      {
        method: "POST",
        path: "/v1/ielts/writing/task2/grade",
        summary: "Chấm Task 2 (Essay)",
        availability: "public",
      },
      {
        method: "POST",
        path: "/v1/ielts/writing/task1/grade",
        summary: "Chấm Task 1 kèm ảnh biểu đồ",
        availability: "public",
      },
      {
        method: "POST",
        path: "/v1/ielts/writing/task1/chart-uploads",
        summary: "Tải ảnh biểu đồ Task 1 trước khi chấm",
        availability: "public",
      },
      {
        method: "POST",
        path: "/v2/jobs/writing",
        summary: "Chấm bất đồng bộ, nhận kết quả qua job hoặc webhook",
        availability: "async",
      },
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
    usagePrefixes: ["/v1/ielts/speaking/", "/v1/speaking/"],
    endpoints: [
      {
        method: "POST",
        path: "/v1/ielts/speaking/grading",
        summary: "Chấm từ file audio (multipart)",
        availability: "public",
      },
      {
        method: "POST",
        path: "/v1/ielts/speaking/grading-json",
        summary: "Chấm từ audio đã tải lên",
        availability: "public",
      },
      {
        method: "POST",
        path: "/v1/speaking/audio/uploads",
        summary: "Tải audio lên trước khi chấm",
        availability: "public",
      },
      {
        method: "GET",
        path: "/v1/ielts/speaking/questions",
        summary: "Bộ câu hỏi Speaking theo Part",
        availability: "public",
      },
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
    usagePrefixes: ["/create-micro-exercise", "/create-longwriting-exercise"],
    endpoints: [
      {
        method: "GET",
        path: "/external/micro-exercise/sample-references",
        summary: "Lấy bài làm thật chứa lỗi cần luyện",
        availability: "internal",
      },
      {
        method: "POST",
        path: "/create-micro-exercise",
        summary: "Sinh bài tập cho một lỗi",
        availability: "internal",
      },
      {
        method: "POST",
        path: "/create-longwriting-exercise",
        summary: "Sinh bài tập cho nhiều lỗi cùng lúc",
        availability: "internal",
      },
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
    endpoints: [
      {
        method: "POST",
        path: "/v1/roadmaps",
        summary: "Tạo lộ trình cho một học viên",
        availability: "planned",
      },
    ],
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

export const ENDPOINT_AVAILABILITY_LABELS: Record<
  ProductEndpoint["availability"],
  string
> = {
  public: "Công khai",
  async: "v2 · async",
  internal: "Nội bộ",
  planned: "Chưa có",
};
