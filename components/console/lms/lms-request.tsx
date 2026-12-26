"use client";

import type { ReactNode } from "react";
import { FileText } from "lucide-react";
import { ChartImage } from "@/components/console/lms/lms-parts";
import { EXERCISE_TYPE_LABELS } from "@/data/aiwriting";
import type { CatalogEndpoint, PlaygroundParam } from "@/data/console-catalog";
import { wordCount } from "@/lib/lms-view";

type Fields = Record<string, unknown>;

const text = (value: unknown) => (typeof value === "string" ? value : "");

function fieldsOf(body: string): Fields | null {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Fields)
      : null;
  } catch {
    return null;
  }
}

/** Who acts on each screen, what it is called and what its button says. */
const SCREENS: Record<string, { who: string; title: string; action: string }> =
  {
    "kho-de.writing.task1-templates": {
      who: "Giáo viên",
      title: "Đề Writing Task 1 ngẫu nhiên",
      action: "Lấy đề",
    },
    "kho-de.writing.task2-templates": {
      who: "Giáo viên",
      title: "Đề Writing Task 2 ngẫu nhiên",
      action: "Lấy đề",
    },
    "kho-de.speaking.questions": {
      who: "Giáo viên",
      title: "Cấu hình đề Speaking",
      action: "Tạo đề",
    },
    "kho-de.speaking.library": {
      who: "Giáo viên",
      title: "Chủ đề Speaking ngẫu nhiên",
      action: "Lấy chủ đề",
    },
    "kho-de.reading.tests": {
      who: "Học viên",
      title: "Đề Reading ngẫu nhiên",
      action: "Xem đề",
    },
    "kho-de.reading.test": {
      who: "Học viên",
      title: "Vào phòng thi Reading",
      action: "Bắt đầu làm bài",
    },
    "kho-de.listening.tests": {
      who: "Học viên",
      title: "Đề Listening ngẫu nhiên",
      action: "Xem đề",
    },
    "kho-de.listening.test": {
      who: "Học viên",
      title: "Vào phòng thi Listening",
      action: "Bắt đầu làm bài",
    },
    "cham-chua.writing.task1-grade": {
      who: "Học viên",
      title: "Luyện viết Task 1",
      action: "Nộp bài",
    },
    "cham-chua.writing.task2-grade": {
      who: "Học viên",
      title: "Luyện viết Task 2",
      action: "Nộp bài",
    },
    "cham-chua.speaking.question-grade": {
      who: "Học viên",
      title: "Luyện nói",
      action: "Nộp bài",
    },
    "bai-tap.writing.micro": {
      who: "Giáo viên",
      title: "Cấu hình bài tập",
      action: "Tạo bài tập",
    },
    "bai-tap.writing.long": {
      who: "Giáo viên",
      title: "Cấu hình bài viết đoạn",
      action: "Tạo bài tập",
    },
    "bai-tap.writing.grade": {
      who: "Học viên",
      title: "Làm bài tập",
      action: "Nộp câu trả lời",
    },
  };

export function hasLmsScreen(endpointId: string) {
  return Object.hasOwn(SCREENS, endpointId);
}

const PARAM_LABELS: Record<string, string> = {
  part: "Part",
  id: "Mã đề",
};

/** The settings a list or a test takes, named as an LMS would name them. */
function ParamFields({
  params,
  valueOf,
  onValue,
}: {
  params: PlaygroundParam[];
  valueOf: (param: PlaygroundParam) => string;
  onValue: (param: PlaygroundParam, value: string) => void;
}) {
  return params
    .filter((param) => PARAM_LABELS[param.name])
    .map((param) =>
      param.options ? (
        <fieldset className="cx-lms-seg" key={param.name}>
          <legend>{PARAM_LABELS[param.name]}</legend>
          {["", ...param.options].map((option) => (
            <button
              aria-pressed={valueOf(param) === option}
              key={option}
              onClick={() => onValue(param, option)}
              type="button"
            >
              {option ? `Part ${option}` : "Tất cả"}
            </button>
          ))}
        </fieldset>
      ) : (
        <label className="cx-lms-field" key={param.name}>
          {PARAM_LABELS[param.name]}
          <input
            inputMode="numeric"
            onChange={(event) => onValue(param, event.target.value)}
            value={valueOf(param)}
          />
        </label>
      )
    );
}

/** The mistakes an exercise is made for, as the learner's report shows them. */
function Mistakes({ errors }: { errors: unknown[] }) {
  return (
    <div className="cx-lms-field">
      <span>
        {errors.length > 1 ? `${errors.length} lỗi cần luyện` : "Lỗi cần luyện"}
      </span>
      <ul className="cx-lms-mistakes">
        {errors.map((item, index) => {
          const error = item as Fields;
          const comment = Array.isArray(error?.comments)
            ? (error.comments[0] as Fields | undefined)
            : undefined;
          return (
            <li key={index}>
              <b>{text(error?.error_code)}</b>
              <q>{text(comment?.quote)}</q>
              <p>{text(comment?.explanation)}</p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function BodyFields({
  endpointId,
  fields,
  onField,
  audio,
}: {
  endpointId: string;
  fields: Fields;
  onField: (name: string, value: unknown) => void;
  audio: ReactNode;
}) {
  switch (endpointId) {
    case "cham-chua.writing.task1-grade":
    case "cham-chua.writing.task2-grade": {
      const essay = text(fields.essay);
      const task1 = endpointId.includes("task1");
      return (
        <div className="cx-lms-exam">
          <section className="cx-lms-card">
            <h3>IELTS Writing Task {task1 ? 1 : 2}</h3>
            <p className="cx-lms-prompt">{text(fields.question)}</p>
            {task1 && <ChartImage url={text(fields.image_url)} />}
          </section>
          <section className="cx-lms-card">
            <div className="cx-lms-cardh">
              <h3>
                <FileText aria-hidden="true" size={18} />
                Bài làm
              </h3>
              <span>{wordCount(essay)} từ</span>
            </div>
            <textarea
              aria-label="Bài làm"
              onChange={(event) => onField("essay", event.target.value)}
              placeholder="Bắt đầu viết bài làm của bạn ở đây."
              rows={12}
              value={essay}
            />
          </section>
        </div>
      );
    }
    case "cham-chua.speaking.question-grade":
      return (
        <section className="cx-lms-card">
          <span className="cx-lms-chip">Part {String(fields.part ?? "")}</span>
          <p className="cx-lms-question">{text(fields.prompt_text)}</p>
          {audio}
        </section>
      );
    case "bai-tap.writing.micro":
      return (
        <>
          <div className="cx-lms-row">
            <label className="cx-lms-field">
              Chủ đề
              <input
                onChange={(event) => onField("topic", event.target.value)}
                value={text(fields.topic)}
              />
            </label>
            <label className="cx-lms-field">
              Dạng bài tập
              <select
                onChange={(event) =>
                  onField("exercise_type", event.target.value)
                }
                value={text(fields.exercise_type)}
              >
                {!text(fields.exercise_type) && (
                  <option value="">Để EduAI chọn</option>
                )}
                {Object.entries(EXERCISE_TYPE_LABELS).map(([type, label]) => (
                  <option key={type} value={type}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Mistakes errors={[fields]} />
        </>
      );
    case "bai-tap.writing.long":
      return (
        <>
          <label className="cx-lms-field">
            Chủ đề
            <input
              onChange={(event) => onField("topic", event.target.value)}
              value={text(fields.topic)}
            />
          </label>
          <Mistakes
            errors={Array.isArray(fields.errors) ? fields.errors : []}
          />
        </>
      );
    case "bai-tap.writing.grade":
      return (
        <section className="cx-lms-card">
          <p className="cx-lms-help">{text(fields.instruction)}</p>
          <p className="cx-lms-question">{text(fields.question_text)}</p>
          <textarea
            aria-label="Câu trả lời"
            onChange={(event) => onField("user_answer", event.target.value)}
            placeholder="Viết câu trả lời của bạn."
            rows={4}
            value={text(fields.user_answer)}
          />
        </section>
      );
    default:
      return null;
  }
}

/**
 * The request as the moment in an LMS that causes it. It edits the same
 * parameters and body as the form, so the code always matches the screen.
 */
export function LmsRequest({
  endpoint,
  bodyText,
  onBody,
  valueOf,
  onValue,
  onSend,
  busy,
  blocked,
  audio,
}: {
  endpoint: CatalogEndpoint;
  bodyText: string;
  onBody: (value: string) => void;
  valueOf: (param: PlaygroundParam) => string;
  onValue: (param: PlaygroundParam, value: string) => void;
  onSend: () => void;
  busy: boolean;
  /** Why the request cannot be sent, or null. */
  blocked: string | null;
  audio: ReactNode;
}) {
  const screen = SCREENS[endpoint.id];
  const fields = endpoint.body ? fieldsOf(bodyText) : null;
  return (
    <div className="cx-lms">
      <div className="cx-lms-h">
        <div>
          <span>{screen.who}</span>
          <h3>{screen.title}</h3>
        </div>
      </div>
      <div className="cx-lms-b">
        {!endpoint.body && endpoint.params.length === 0 ? (
          <p className="cx-lms-help">Mỗi lần gọi trả một đề ngẫu nhiên.</p>
        ) : !endpoint.body ? (
          <ParamFields
            onValue={onValue}
            params={endpoint.params}
            valueOf={valueOf}
          />
        ) : fields ? (
          <BodyFields
            audio={audio}
            endpointId={endpoint.id}
            fields={fields}
            onField={(name, value) =>
              onBody(JSON.stringify({ ...fields, [name]: value }, null, 2))
            }
          />
        ) : (
          <p className="cx-lms-help" role="alert">
            Body đang là JSON lỗi. Sửa hoặc khôi phục body mẫu ở form bên trái.
          </p>
        )}
      </div>
      <div className="cx-lms-foot">
        <p role="status">{busy ? null : blocked}</p>
        <button
          className="cx-lms-cta"
          disabled={busy || blocked !== null}
          onClick={onSend}
          type="button"
        >
          {busy ? "Đang xử lý…" : screen.action}
        </button>
      </div>
    </div>
  );
}
