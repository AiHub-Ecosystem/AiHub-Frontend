/**
 * The Console's product tree, laid out like the Cloudflare dashboard: three
 * product groups, each opening to the IELTS skills it covers. Every page lists
 * the endpoints a customer calls for that group and skill, and the Playground
 * runs the ones marked callable.
 *
 * `public` endpoints are in the pinned aihub-be contract
 * (data/aihub-contract/openapi.json). `live` ones are served by the deployed
 * API but are not in that contract yet (the content library). `async` is the
 * v2 grader. `internal` and `planned` cannot be called with an API key.
 */
import { SPEAKING_SAMPLE_ANSWER_REQUEST } from "@/data/speaking-question";
import { WRITING_TASK1_REQUEST } from "@/data/writing-task1-request";
import { WRITING_TASK2_REQUEST } from "@/data/writing-task2-request";

export type CatalogGroupSlug = "kho-de" | "cham-chua" | "bai-tap";
export type CatalogSkillSlug = "writing" | "speaking" | "reading" | "listening";
export type CatalogStatus = "stable" | "beta" | "soon";
export type CatalogAvailability =
  | "public"
  | "live"
  | "async"
  | "internal"
  | "planned";

export type PlaygroundParam = {
  name: string;
  location: "path" | "query" | "header";
  label: string;
  required?: boolean;
  defaultValue?: string;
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
    | { kind: "multipart"; note: string }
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
  label: "Idempotency-Key",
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
  label: "X-User-Identity",
  required: true,
  defaultValue: "test-user-1",
};

const LIMIT: PlaygroundParam = {
  name: "limit",
  location: "query",
  label: "limit",
  defaultValue: "10",
};
const CURSOR: PlaygroundParam = {
  name: "cursor",
  location: "query",
  label: "cursor",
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
    availability: "live",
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
    availability: "live",
    auth: "key",
    params: [
      {
        name: "id",
        location: "path",
        label: "id (lấy từ danh sách đề)",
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
            path: "/v1/ielts/speaking/questions",
            summary: "Câu hỏi Speaking theo Part",
            availability: "public",
            auth: "none",
            params: [
              {
                name: "part",
                location: "query",
                label: "part (1, 2 hoặc 3)",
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
    description: "Chấm band, nhận xét và lỗi theo câu cho bài làm của học viên.",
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
            path: "/v1/ielts/writing/task2/grade",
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
            path: "/v1/ielts/writing/task1/grade",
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
            id: "cham-chua.speaking.grading-json",
            method: "POST",
            path: "/v1/ielts/speaking/grading-json",
            summary: "Chấm từ audio đã có URL (JSON)",
            availability: "public",
            auth: "key",
            params: [USER_IDENTITY, { ...IDEMPOTENCY, required: false }],
            body: { kind: "json", sample: SPEAKING_SAMPLE_ANSWER_REQUEST },
            scopes: ["speaking.grade"],
          },
          {
            id: "cham-chua.speaking.grading",
            method: "POST",
            path: "/v1/ielts/speaking/grading",
            summary: "Chấm từ file audio (multipart)",
            availability: "public",
            auth: "key",
            params: [],
            body: {
              kind: "multipart",
              note: "Gửi file audio cần multipart/form-data, nên Playground chưa chạy được. Dùng lệnh curl trong trang Tài liệu hoặc chấm bằng endpoint JSON ở trên.",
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
          "Sinh bài tập Writing luyện đúng lỗi học viên mắc, từ bài làm thật cùng lỗi.",
        entitlement: "writing",
        endpoints: [
          {
            id: "bai-tap.writing.sample-references",
            method: "GET",
            path: "/external/micro-exercise/sample-references",
            summary: "Lấy bài làm thật chứa lỗi cần luyện",
            availability: "internal",
            auth: "key",
            params: [],
            body: null,
            scopes: ["writing.exercise"],
          },
          {
            id: "bai-tap.writing.micro",
            method: "POST",
            path: "/create-micro-exercise",
            summary: "Sinh bài tập cho một lỗi",
            availability: "internal",
            auth: "key",
            params: [],
            body: null,
            scopes: ["writing.exercise"],
          },
          {
            id: "bai-tap.writing.long",
            method: "POST",
            path: "/create-longwriting-exercise",
            summary: "Sinh bài tập cho nhiều lỗi cùng lúc",
            availability: "internal",
            auth: "key",
            params: [],
            body: null,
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
        description: "Bài tập luyện Speaking theo lỗi phát âm và diễn đạt. Sắp ra mắt.",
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

/** An endpoint an API key can reach through the relay with a JSON body. */
export function isCallable(endpoint: CatalogEndpoint) {
  return (
    ["public", "live", "async"].includes(endpoint.availability) &&
    endpoint.body?.kind !== "multipart"
  );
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
    live: "Live · ngoài hợp đồng",
    async: "v2 · async",
    internal: "Nội bộ",
    planned: "Chưa có",
  };
