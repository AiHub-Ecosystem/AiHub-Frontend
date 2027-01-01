/**
 * Danh mục API của EduAI. Dùng chung cho `/product` và `/demo`.
 *
 * Mô tả sản phẩm hiện là bản nháp, chờ Product duyệt lại.
 */

export type ProductStatus = "stable" | "beta" | "coming-soon";

export const STATUS_LABELS: Record<ProductStatus, string> = {
  stable: "Stable",
  beta: "Beta",
  "coming-soon": "Coming Soon",
};

export type ApiEndpoint = {
  slug: string;
  name: string;
  method: "GET" | "POST";
  path: string;
  summary: string;
};

export type ApiProduct = {
  slug: string;
  name: string;
  tagline: string;
  description: string;
  status: ProductStatus;
  /** Sản phẩm có demo trong kế hoạch. */
  hasDemo: boolean;
  /** Màn demo chi tiết đã dựng xong chưa — chỉ khi true mới cho bấm vào. */
  demoReady: boolean;
  endpoints: ApiEndpoint[];
};

export type ApiCategory = {
  slug: string;
  name: string;
  description: string;
  products: ApiProduct[];
};

export const API_CATEGORIES: ApiCategory[] = [
  {
    slug: "ai-writing",
    name: "Giải pháp AI Writing",
    description:
      "Bộ API xử lý bài viết IELTS — chấm điểm, sinh bài tập bám đúng lỗi sai, và dựng lộ trình luyện tập cá nhân hoá.",
    products: [
      {
        slug: "scoring",
        name: "Chấm điểm",
        tagline: "Chấm bài viết theo 4 tiêu chí IELTS",
        description:
          "Trả về điểm từng tiêu chí kèm nhận xét, trích dẫn đúng câu bị lỗi và mã lỗi tương ứng để hệ thống của bạn xử lý tiếp.",
        status: "stable",
        hasDemo: true,
        demoReady: true,
        endpoints: [
          {
            slug: "grade-task1",
            name: "Chấm bài Task 1",
            method: "POST",
            path: "/v1/ielts/writing/task1/grade",
            summary:
              "Chấm bài mô tả biểu đồ. Cần ảnh biểu đồ tải được, loại biểu đồ, đề bài và bài làm.",
          },
          {
            slug: "grade-task2",
            name: "Chấm bài Task 2",
            method: "POST",
            path: "/v1/ielts/writing/task2/grade",
            summary:
              "Chấm bài luận. Cần chủ đề, đề bài và bài làm — không cần ảnh.",
          },
        ],
      },
      {
        slug: "exercise-generation",
        name: "Tạo bài tập",
        tagline: "Sinh bài tập từ lỗi sai của học viên",
        description:
          "Nhận vào tiêu chí và mã lỗi cụ thể cùng vài bài mẫu tham chiếu, trả về bộ bài tập bám đúng lỗi đó. Dạng bài và số câu do mã lỗi quyết định, không cần chọn tay.",
        status: "stable",
        hasDemo: true,
        demoReady: true,
        endpoints: [
          {
            slug: "sample-references",
            name: "Lấy dữ liệu tham chiếu",
            method: "POST",
            path: "/external/micro-exercise/sample-references",
            summary:
              "Lấy ngẫu nhiên các bài làm thật có đúng mã lỗi cần luyện, dùng làm ngữ cảnh cho bước sinh bài tập.",
          },
          {
            slug: "create-micro-exercise",
            name: "Tạo bài tập nhỏ",
            method: "POST",
            path: "/create-micro-exercise",
            summary:
              "Sinh bài tập cho một mã lỗi đơn lẻ. Dạng bài và số câu suy ra từ mã lỗi.",
          },
          {
            slug: "create-longwriting-exercise",
            name: "Tạo bài tập đoạn văn",
            method: "POST",
            path: "/create-longwriting-exercise",
            summary:
              "Sinh một bài viết đoạn thân bài 50–100 từ khắc phục đồng thời nhiều lỗi thuộc các tiêu chí khác nhau.",
          },
        ],
      },
      {
        slug: "writing-practice",
        name: "Luyện tập Writing",
        tagline: "Làm bài luyện ngay trong iframe nhúng",
        description:
          "Tạo bài luyện từ lỗi sai của học viên, hiển thị trong iframe nhúng vào trang của bạn, rồi chấm và lưu từng lượt làm.",
        status: "beta",
        hasDemo: true,
        demoReady: true,
        endpoints: [
          {
            slug: "create-retained-micro-exercise",
            name: "Tạo bài luyện ngắn",
            method: "POST",
            path: "/v2/ielts/writing/micro-exercises/retained",
            summary: "Tạo và lưu một bài luyện theo lỗi, dạng bài bạn chọn.",
          },
          {
            slug: "create-long-writing-exercise",
            name: "Tạo bài viết dài",
            method: "POST",
            path: "/v2/ielts/writing/long-writing-exercises",
            summary: "Tạo và lưu một bài viết luyện cùng lúc nhiều lỗi.",
          },
          {
            slug: "create-session-exercise",
            name: "Tạo bài trong phiên luyện tập",
            method: "POST",
            path: "/v2/ielts/writing/practice-sessions/{session_id}/micro-exercises",
            summary: "Tạo hoặc mở lại một bài theo số thứ tự trong phiên.",
          },
          {
            slug: "grade-practice-question",
            name: "Chấm một câu",
            method: "POST",
            path: "/v2/ielts/writing/practice-exercises/{exercise_id}/grades",
            summary: "Chấm câu trả lời của một câu viết trong bài đã lưu.",
          },
          {
            slug: "submit-practice-attempt",
            name: "Nộp lượt làm bài",
            method: "POST",
            path: "/v2/ielts/writing/practice-exercises/{exercise_id}/attempts",
            summary: "Lưu một lượt làm bài của học viên.",
          },
          {
            slug: "list-practice-attempts",
            name: "Xem lịch sử làm bài",
            method: "GET",
            path: "/v2/ielts/writing/practice-exercises/{exercise_id}/attempts",
            summary: "Lấy các lượt làm đã lưu của một bài.",
          },
        ],
      },
      {
        slug: "async-grading",
        name: "Chấm bất đồng bộ & webhook",
        tagline: "Gửi bài, nhận kết quả qua webhook có chữ ký",
        description:
          "Tạo job chấm Writing, nhận job_id ngay rồi lấy kết quả qua webhook hoặc poll. Kết quả có độ tin cậy, cờ cần giáo viên xem lại và điểm yếu theo taxonomy. Beta: chưa có trong API contract đã ghim.",
        status: "beta",
        hasDemo: false,
        demoReady: false,
        endpoints: [
          {
            slug: "create-writing-job",
            name: "Tạo job chấm Writing",
            method: "POST",
            path: "/v2/jobs/writing",
            summary: "Nhận bài Task 1/Task 2, trả 202 kèm job_id.",
          },
          {
            slug: "get-job",
            name: "Đọc trạng thái và kết quả job",
            method: "GET",
            path: "/v2/jobs/{job_id}",
            summary:
              "queued → processing → succeeded/failed; kèm result, model_version, latency và chi phí.",
          },
          {
            slug: "list-jobs",
            name: "Liệt kê job cần xem lại",
            method: "GET",
            path: "/v2/jobs?needs_review={needs_review}&limit={limit}",
            summary:
              "Hàng chờ giáo viên: job độ tin cậy thấp, bài quá ngắn hoặc lạc đề.",
          },
          {
            slug: "create-override",
            name: "Ghi điểm giáo viên sửa",
            method: "POST",
            path: "/v2/overrides",
            summary: "Lưu band giáo viên chấm lại để đo độ khớp với AI.",
          },
          {
            slug: "quality-agreement",
            name: "Báo cáo độ khớp AI–giáo viên",
            method: "GET",
            path: "/v2/quality/agreement",
            summary: "Tỷ lệ khớp ±0,5 band so với mốc 75% và 85%.",
          },
        ],
      },
      {
        slug: "roadmap",
        name: "Tạo roadmap",
        tagline: "Dựng lộ trình luyện viết cá nhân hoá",
        description:
          "Từ lịch sử lỗi sai của học viên, đề xuất thứ tự kỹ năng cần luyện và bộ bài tập tương ứng cho từng giai đoạn.",
        status: "coming-soon",
        hasDemo: false,
        demoReady: false,
        endpoints: [],
      },
    ],
  },
  {
    slug: "ai-speaking",
    name: "Giải pháp AI Speaking",
    description:
      "Bộ API luyện và chấm IELTS Speaking — lấy câu hỏi theo Part, nhận audio và trả về transcript cùng phân tích theo rubric.",
    products: [
      {
        slug: "speaking",
        name: "Chấm Speaking",
        tagline: "Đánh giá câu trả lời IELTS qua audio",
        description:
          "Gửi câu hỏi và bản ghi âm để nhận transcript, độ liên quan, band ước tính và gợi ý cải thiện ngữ pháp, từ vựng, phát âm.",
        status: "stable",
        hasDemo: true,
        demoReady: true,
        endpoints: [
          {
            slug: "speaking-questions",
            name: "Lấy câu hỏi theo Part",
            method: "GET",
            path: "/v1/ielts/speaking/questions?part={part}",
            summary: "Lấy danh mục câu hỏi Speaking theo Part 1, 2 hoặc 3.",
          },
          {
            slug: "speaking-grading",
            name: "Chấm câu trả lời",
            method: "POST",
            path: "/v1/ielts/speaking/grading",
            summary:
              "Nhận audio và trả về transcript, band ước tính cùng feedback theo rubric.",
          },
          {
            slug: "speaking-grading-json",
            name: "Chấm câu trả lời bằng URL audio",
            method: "POST",
            path: "/v1/ielts/speaking/grading-json",
            summary:
              "Dạng dự phòng khi không thể tải audio lên: nhận URL audio đã ký thay vì tệp tải lên.",
          },
        ],
      },
    ],
  },
];

export const ALL_PRODUCTS = API_CATEGORIES.flatMap((c) =>
  c.products.map((p) => ({ ...p, category: c }))
);

export function findProduct(slug: string) {
  return ALL_PRODUCTS.find((p) => p.slug === slug);
}
