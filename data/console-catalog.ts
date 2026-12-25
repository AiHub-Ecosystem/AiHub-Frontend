/**
 * The Console's product tree, laid out like the Cloudflare dashboard: three
 * product groups, each opening to the IELTS skills it covers. Every page lists
 * the endpoints a customer calls for that group and skill, and the Playground
 * runs the ones marked callable.
 *
 * Every endpoint is on `/v2`, because `/v1` stops answering on 2027-11-02.
 * `public` ones are in the pinned aihub-be contract
 * (data/aihub-contract/openapi-v2.json). `internal` and `planned` ones cannot
 * be called with an API key.
 */
import {
  PUBLISHED_SAMPLE_ANSWER_URL,
  SAMPLE_ANSWER_FILE_NAME,
  SPEAKING_V2_SAMPLE_FIELDS,
} from "@/data/speaking-question";
import {
  LONG_WRITING_EXERCISE_REQUEST,
  MICRO_EXERCISE_GRADE_REQUEST,
  MICRO_EXERCISE_REQUEST,
} from "@/data/writing-exercise-requests";
import { WRITING_TASK1_REQUEST } from "@/data/writing-task1-request";
import { WRITING_TASK2_REQUEST } from "@/data/writing-task2-request";

export type CatalogGroupSlug = "kho-de" | "cham-chua" | "bai-tap";
export type CatalogSkillSlug = "writing" | "speaking" | "reading" | "listening";
export type CatalogStatus = "stable" | "beta" | "soon";
export type CatalogAvailability = "public" | "internal" | "planned";

export type PlaygroundParam = {
  name: string;
  location: "path" | "query" | "header";
  /** Shown beside the name, as the contract types it. */
  type: "integer" | "string";
  help: string;
  placeholder?: string;
  /** Filled in already and rarely changed: shown under "Nâng cao". */
  advanced?: boolean;
  required?: boolean;
  defaultValue?: string;
  /** The integers the contract accepts. */
  range?: { min: number; max: number };
  /** The only values the contract accepts. */
  options?: string[];
  /** Filled with a fresh UUID each time the form opens or after a send. */
  generate?: "uuid";
};

export type CatalogEndpoint = {
  /** Stable id: the relay looks the endpoint up by it, never by raw path. */
  id: string;
  method: "GET" | "POST";
  path: string;
  summary: string;
  availability: CatalogAvailability;
  /** `none`: answers without a key, so the Playground does not ask for one. */
  auth: "key" | "none";
  params: PlaygroundParam[];
  body:
    | { kind: "json"; sample: unknown }
    /** Form fields, plus one file the relay takes from a fixed EduAI URL. */
    | {
        kind: "multipart";
        sample: unknown;
        file: { field: string; url: string; name: string };
      }
    | null;
  /** Any one of these scopes opens the endpoint. */
  scopes: string[];
};

export type CatalogPage = {
  group: CatalogGroupSlug;
  skill: CatalogSkillSlug;
  title: string;
  status: CatalogStatus;
  description: string;
  /** The Organization entitlement that turns the page's product on, if any. */
  entitlement: string | null;
  endpoints: CatalogEndpoint[];
  docsHref: string;
};

export type CatalogGroup = {
  slug: CatalogGroupSlug;
  title: string;
  description: string;
  pages: CatalogPage[];
};

const IDEMPOTENCY: PlaygroundParam = {
  name: "Idempotency-Key",
  location: "header",
  advanced: true,
  type: "string",
  help: "Chống chấm trùng. Mỗi bài một UUID; chỉ dùng lại khi gửi lại đúng bài đó.",
  required: true,
  generate: "uuid",
};

/**
 * Identity-scoped operations take the end user's ID. An Organization without
 * an active Identity configuration accepts it as declared; one with it needs a
 * signed User Assertion pasted here instead (see Sample request).
 */
const USER_IDENTITY: PlaygroundParam = {
  name: "X-User-Identity",
  location: "header",
  advanced: true,
  type: "string",
  help: "Mã học viên trong hệ thống của bạn. Nếu Organization đã cấu hình identity, dán assertion đã ký.",
  required: true,
  defaultValue: "test-user-1",
};

const LIMIT: PlaygroundParam = {
  name: "limit",
  location: "query",
  type: "integer",
  help: "Số mục mỗi trang, từ 1 đến 200. Bỏ trống là 20.",
  range: { min: 1, max: 200 },
  defaultValue: "10",
};
const CURSOR: PlaygroundParam = {
  name: "cursor",
  location: "query",
  type: "string",
  placeholder: "Trang đầu",
  help: "Để sang trang sau, dùng next_cursor của response trước.",
};

const CONTENT_SCOPES = [
  "practice.read",
  "writing.grade",
  "speaking.grade",
  "writing.exercise",
];

function contentList(
  id: string,
  path: string,
  summary: string
): CatalogEndpoint {
  return {
    id,
    method: "GET",
    path,
    summary,
    availability: "public",
    auth: "key",
    params: [LIMIT, CURSOR],
    body: null,
    scopes: CONTENT_SCOPES,
  };
}

function contentTest(
  id: string,
  path: string,
  summary: string
): CatalogEndpoint {
  return {
    id,
    method: "GET",
    path,
    summary,
    availability: "public",
    auth: "key",
    params: [
      {
        name: "id",
        location: "path",
        type: "integer",
        help: "Mã đề, lấy từ endpoint danh sách.",
        range: { min: 1, max: 2_147_483_647 },
        required: true,
      },
    ],
    body: null,
    scopes: CONTENT_SCOPES,
  };
}

export const CATALOG_GROUPS: CatalogGroup[] = [
  {
    slug: "kho-de",
    title: "Kho đề IELTS",
    description: "Thư viện đề và câu hỏi để đưa vào ứng dụng luyện thi.",
    pages: [
      {
        group: "kho-de",
        skill: "writing",
        title: "IELTS Writing",
        status: "stable",
        description:
          "Mẫu đề Writing Task 1 và Task 2 theo trang, để hiển thị đề cho học viên.",
        entitlement: "writing",
        endpoints: [
          contentList(
            "kho-de.writing.task1-templates",
            "/v2/ielts/writing/task1/templates",
            "Danh sách đề Task 1"
          ),
          contentList(
            "kho-de.writing.task2-templates",
            "/v2/ielts/writing/task2/templates",
            "Danh sách đề Task 2"
          ),
        ],
        docsHref: "/docs/reference",
      },
      {
        group: "kho-de",
        skill: "speaking",
        title: "IELTS Speaking",
        status: "stable",
        description:
          "Bộ câu hỏi Speaking theo Part kèm audio mẫu, và thư viện đề Speaking.",
        entitlement: "speaking",
        endpoints: [
          {
            id: "kho-de.speaking.questions",
            method: "GET",
            path: "/v2/ielts/speaking/questions",
            summary: "Câu hỏi Speaking theo Part",
            availability: "public",
            auth: "none",
            params: [
              {
                name: "part",
                location: "query",
                type: "integer",
                help: "Lọc theo Part 1, 2 hoặc 3. Bỏ trống để lấy tất cả.",
                options: ["1", "2", "3"],
                defaultValue: "1",
              },
            ],
            body: null,
            scopes: [],
          },
          contentList(
            "kho-de.speaking.library",
            "/v2/ielts/speaking/library",
            "Thư viện đề Speaking"
          ),
        ],
        docsHref: "/docs/reference",
      },
      {
        group: "kho-de",
        skill: "reading",
        title: "IELTS Reading",
        status: "stable",
        description: "Danh sách đề Reading và nội dung từng đề.",
        entitlement: null,
        endpoints: [
          contentList(
            "kho-de.reading.tests",
            "/v2/ielts/reading/tests",
            "Danh sách đề Reading"
          ),
          contentTest(
            "kho-de.reading.test",
            "/v2/ielts/reading/tests/{id}",
            "Chi tiết một đề Reading"
          ),
        ],
        docsHref: "/docs",
      },
      {
        group: "kho-de",
        skill: "listening",
        title: "IELTS Listening",
        status: "stable",
        description: "Danh sách đề Listening và nội dung từng đề.",
        entitlement: null,
        endpoints: [
          contentList(
            "kho-de.listening.tests",
            "/v2/ielts/listening/tests",
            "Danh sách đề Listening"
          ),
          contentTest(
            "kho-de.listening.test",
            "/v2/ielts/listening/tests/{id}",
            "Chi tiết một đề Listening"
          ),
        ],
        docsHref: "/docs",
      },
    ],
  },
  {
    slug: "cham-chua",
    title: "Chấm chữa IELTS",
    description:
      "Chấm band, nhận xét và lỗi theo câu cho bài làm của học viên.",
    pages: [
      {
        group: "cham-chua",
        skill: "writing",
        title: "IELTS Writing",
        status: "stable",
        description:
          "Chấm IELTS Writing Task 1 và Task 2 theo 4 tiêu chí, trả band, nhận xét và lỗi theo câu.",
        entitlement: "writing",
        endpoints: [
          {
            id: "cham-chua.writing.task2-grade",
            method: "POST",
            path: "/v2/ielts/writing/task2/grade",
            summary: "Chấm Task 2 (Essay)",
            availability: "public",
            auth: "key",
            params: [USER_IDENTITY, IDEMPOTENCY],
            body: { kind: "json", sample: WRITING_TASK2_REQUEST },
            scopes: ["writing.grade"],
          },
          {
            id: "cham-chua.writing.task1-grade",
            method: "POST",
            path: "/v2/ielts/writing/task1/grade",
            summary: "Chấm Task 1 kèm ảnh biểu đồ",
            availability: "public",
            auth: "key",
            params: [USER_IDENTITY, IDEMPOTENCY],
            body: { kind: "json", sample: WRITING_TASK1_REQUEST },
            scopes: ["writing.grade"],
          },
        ],
        docsHref: "/docs/reference",
      },
      {
        group: "cham-chua",
        skill: "speaking",
        title: "IELTS Speaking",
        status: "stable",
        description:
          "Chấm IELTS Speaking Part 1–3 từ file ghi âm, trả band theo 4 tiêu chí và transcript.",
        entitlement: "speaking",
        endpoints: [
          {
            id: "cham-chua.speaking.question-grade",
            method: "POST",
            path: "/v2/ielts/speaking/questions/grade",
            summary: "Chấm một câu trả lời từ file audio",
            availability: "public",
            auth: "key",
            params: [USER_IDENTITY],
            body: {
              kind: "multipart",
              sample: SPEAKING_V2_SAMPLE_FIELDS,
              file: {
                field: "audio",
                url: PUBLISHED_SAMPLE_ANSWER_URL,
                name: SAMPLE_ANSWER_FILE_NAME,
              },
            },
            scopes: ["speaking.grade"],
          },
        ],
        docsHref: "/docs/reference",
      },
    ],
  },
  {
    slug: "bai-tap",
    title: "Bài tập IELTS",
    description: "Sinh bài tập luyện đúng lỗi học viên mắc.",
    pages: [
      {
        group: "bai-tap",
        skill: "writing",
        title: "IELTS Writing",
        status: "beta",
        description:
          "Sinh bài tập Writing luyện đúng lỗi học viên mắc, rồi chấm câu trả lời.",
        entitlement: "writing",
        endpoints: [
          {
            id: "bai-tap.writing.micro",
            method: "POST",
            path: "/v2/ielts/writing/micro-exercises",
            summary: "Sinh bài tập cho một lỗi",
            availability: "public",
            auth: "key",
            params: [USER_IDENTITY, IDEMPOTENCY],
            body: { kind: "json", sample: MICRO_EXERCISE_REQUEST },
            scopes: ["writing.exercise"],
          },
          {
            id: "bai-tap.writing.long",
            method: "POST",
            path: "/v2/ielts/writing/long-writing-exercises",
            summary: "Sinh bài viết dài cho 2–4 lỗi",
            availability: "public",
            auth: "key",
            params: [USER_IDENTITY, IDEMPOTENCY],
            body: { kind: "json", sample: LONG_WRITING_EXERCISE_REQUEST },
            scopes: ["writing.exercise"],
          },
          {
            id: "bai-tap.writing.grade",
            method: "POST",
            path: "/v2/ielts/writing/micro-exercises/grade",
            summary: "Chấm câu trả lời của học viên",
            availability: "public",
            auth: "key",
            params: [USER_IDENTITY, IDEMPOTENCY],
            body: { kind: "json", sample: MICRO_EXERCISE_GRADE_REQUEST },
            scopes: ["writing.exercise"],
          },
        ],
        docsHref: "/docs/reference",
      },
      {
        group: "bai-tap",
        skill: "speaking",
        title: "IELTS Speaking",
        status: "soon",
        description:
          "Bài tập luyện Speaking theo lỗi phát âm và diễn đạt. Sắp ra mắt.",
        entitlement: null,
        endpoints: [],
        docsHref: "/docs",
      },
    ],
  },
];

export function catalogGroup(slug: string): CatalogGroup | undefined {
  return CATALOG_GROUPS.find((group) => group.slug === slug);
}

export function catalogPage(
  group: string,
  skill: string
): CatalogPage | undefined {
  return catalogGroup(group)?.pages.find((page) => page.skill === skill);
}

export function catalogEndpoint(id: string): CatalogEndpoint | undefined {
  for (const group of CATALOG_GROUPS)
    for (const page of group.pages) {
      const endpoint = page.endpoints.find((item) => item.id === id);
      if (endpoint) return endpoint;
    }
  return undefined;
}

/** The pages whose endpoints the Playground can run, in rail order. */
export function callablePages(): CatalogPage[] {
  return CATALOG_GROUPS.flatMap((group) => group.pages).filter((page) =>
    page.endpoints.some(isCallable)
  );
}

/** An endpoint an API key can reach through the relay. */
export function isCallable(endpoint: CatalogEndpoint) {
  return endpoint.availability === "public";
}

/** The ids the rail and the page header use for one catalog page. */
export function catalogSection(
  group: CatalogGroupSlug,
  skill: CatalogSkillSlug
) {
  return `ielts:${group}:${skill}` as const;
}

export function catalogPath(
  organizationBase: string,
  group: CatalogGroupSlug,
  skill: CatalogSkillSlug
) {
  return `${organizationBase}/ielts/${group}/${skill}`;
}

/** Where the old /products/<slug> pages moved, so saved links still open. */
export const LEGACY_PRODUCT_TARGETS: Record<
  string,
  { group: CatalogGroupSlug; skill: CatalogSkillSlug } | null
> = {
  writing: { group: "cham-chua", skill: "writing" },
  speaking: { group: "cham-chua", skill: "speaking" },
  exercise: { group: "bai-tap", skill: "writing" },
  roadmap: null,
};

export const CATALOG_STATUS_LABELS: Record<CatalogStatus, string> = {
  stable: "Stable",
  beta: "Beta",
  soon: "Sắp có",
};

export const CATALOG_AVAILABILITY_LABELS: Record<CatalogAvailability, string> =
  {
    public: "Công khai",
    internal: "Nội bộ",
    planned: "Chưa có",
  };
