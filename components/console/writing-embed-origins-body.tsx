"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { dpopFetch } from "@/lib/dpop-fetch";
import {
  parseWritingEmbedOriginList,
  writingEmbedOriginSuggestion,
  validWritingEmbedOrigin,
  type WritingEmbedEnvironment,
  type WritingEmbedOriginConfiguration,
} from "@/lib/writing-embed-origins";

const LABEL: Record<WritingEmbedEnvironment, string> = {
  production: "Production",
  sandbox: "Sandbox",
};

function errorCode(value: unknown) {
  if (!value || typeof value !== "object") return "";
  const error = (value as { error?: { code?: unknown } }).error;
  return typeof error?.code === "string" ? error.code : "";
}

function refusal(status: number, code: string) {
  if (code === "ORGANIZATION_CREATION_LIMIT_REACHED")
    return "Organization đã đạt giới hạn 20 địa chỉ trang cho môi trường này.";
  if (status === 400 || code === "INVALID_REQUEST")
    return "Địa chỉ trang không hợp lệ. Hãy kiểm tra định dạng trong phần hướng dẫn bên trên.";
  if (status === 403)
    return "Bạn không có quyền thay đổi địa chỉ trang của Organization này.";
  if (status === 404) return "Không tìm thấy Organization hoặc địa chỉ trang.";
  return "AIHUB chưa thể lưu thay đổi. Vui lòng thử lại sau.";
}

export function WritingEmbedOriginsBody({
  organizationId,
}: {
  organizationId: string;
}) {
  const url = `/app/api/organizations/${encodeURIComponent(organizationId)}/writing-embed-origins`;
  const [configurations, setConfigurations] = useState<
    WritingEmbedOriginConfiguration[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [inputs, setInputs] = useState<Record<WritingEmbedEnvironment, string>>(
    { production: "", sandbox: "" }
  );
  const [busy, setBusy] = useState<WritingEmbedEnvironment | null>(null);
  const [feedback, setFeedback] = useState<
    Record<WritingEmbedEnvironment, string>
  >({ production: "", sandbox: "" });
  const [removeTarget, setRemoveTarget] = useState<{
    environment: WritingEmbedEnvironment;
    origin: string;
  } | null>(null);
  const [removing, setRemoving] = useState(false);
  const removeFocusTarget = useRef<HTMLElement | null>(null);
  const [removeError, setRemoveError] = useState("");
  const environmentHeadings = useRef<
    Partial<Record<WritingEmbedEnvironment, HTMLHeadingElement>>
  >({});

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await dpopFetch(url, { cache: "no-store" });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(String(response.status));
      const parsed = parseWritingEmbedOriginList(body);
      if (!parsed) throw new Error("invalid response");
      setConfigurations(parsed.configurations);
    } catch {
      setLoadError(
        "Không thể tải danh sách địa chỉ trang lúc này. Vui lòng thử lại."
      );
    } finally {
      setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    queueMicrotask(() => {
      void load();
    });
  }, [load]);

  async function save(environment: WritingEmbedEnvironment) {
    const origin = inputs[environment].trim();
    setFeedback((current) => ({ ...current, [environment]: "" }));
    if (!validWritingEmbedOrigin(origin, environment)) {
      const suggestion = writingEmbedOriginSuggestion(origin);
      if (
        suggestion &&
        suggestion !== origin &&
        validWritingEmbedOrigin(suggestion, environment)
      ) {
        setInputs((current) => ({ ...current, [environment]: suggestion }));
        setFeedback((current) => ({
          ...current,
          [environment]: `Đã rút gọn thành địa chỉ trang: ${suggestion}. Kiểm tra rồi chọn Thêm địa chỉ trang để lưu.`,
        }));
      } else {
        setFeedback((current) => ({
          ...current,
          [environment]:
            "Địa chỉ trang không hợp lệ. Dùng HTTPS, không có đường dẫn hoặc dấu *; localhost HTTP chỉ dùng được trong Sandbox.",
        }));
      }
      return;
    }
    setBusy(environment);
    try {
      const response = await dpopFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environment, origin }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setFeedback((current) => ({
          ...current,
          [environment]: refusal(response.status, errorCode(body)),
        }));
        return;
      }
      const config =
        body && typeof body === "object"
          ? (body as { data?: WritingEmbedOriginConfiguration }).data
          : undefined;
      if (
        !config ||
        config.environment !== environment ||
        !Array.isArray(config.origins)
      ) {
        setFeedback((current) => ({
          ...current,
          [environment]:
            "AIHUB trả về dữ liệu không hợp lệ. Hãy tải lại danh sách.",
        }));
        return;
      }
      setConfigurations((current) =>
        current.map((item) =>
          item.environment === environment ? config : item
        )
      );
      setInputs((current) => ({ ...current, [environment]: "" }));
      setFeedback((current) => ({
        ...current,
        [environment]: "Đã lưu địa chỉ trang.",
      }));
    } catch {
      setFeedback((current) => ({
        ...current,
        [environment]:
          "Không xác nhận được kết quả lưu. Hãy tải lại danh sách trước khi thử lại.",
      }));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!removeTarget || removing) return;
    const target = removeTarget;
    setRemoving(true);
    setRemoveError("");
    setFeedback((current) => ({ ...current, [target.environment]: "" }));
    try {
      const query = new URLSearchParams({
        environment: target.environment,
        origin: target.origin,
      });
      const response = await dpopFetch(`${url}?${query}`, { method: "DELETE" });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setRemoveError(refusal(response.status, errorCode(body)));
        setFeedback((current) => ({
          ...current,
          [target.environment]: refusal(response.status, errorCode(body)),
        }));
        return;
      }
      const config =
        body && typeof body === "object"
          ? (body as { data?: WritingEmbedOriginConfiguration }).data
          : undefined;
      if (
        !config ||
        config.environment !== target.environment ||
        !Array.isArray(config.origins)
      ) {
        setRemoveError(
          "AIHUB trả về dữ liệu không hợp lệ. Hãy tải lại danh sách."
        );
        setFeedback((current) => ({
          ...current,
          [target.environment]:
            "AIHUB trả về dữ liệu không hợp lệ. Hãy tải lại danh sách.",
        }));
        return;
      }
      setConfigurations((current) =>
        current.map((item) =>
          item.environment === target.environment ? config : item
        )
      );
      setFeedback((current) => ({
        ...current,
        [target.environment]: "Đã xóa địa chỉ trang.",
      }));
      removeFocusTarget.current =
        environmentHeadings.current[target.environment] ?? null;
      setRemoveTarget(null);
    } catch {
      setRemoveError(
        "Không xác nhận được kết quả xóa. Hãy tải lại danh sách trước khi thử lại."
      );
      setFeedback((current) => ({
        ...current,
        [target.environment]:
          "Không xác nhận được kết quả xóa. Hãy tải lại danh sách trước khi thử lại.",
      }));
    } finally {
      setRemoving(false);
    }
  }

  return (
    <section aria-labelledby="writing-embed-origins-title" className="cx-card">
      <div className="cx-chead">
        <div>
          <h2 id="writing-embed-origins-title">Writing iframe</h2>
          <p>Chỉ các địa chỉ trang đã thêm mới có thể mở Writing iframe.</p>
        </div>
      </div>
      <p>
        Nhập <strong>địa chỉ trang</strong> nơi bạn nhúng Writing iframe. Mỗi
        subdomain được tính riêng (origin riêng). Ví dụ đúng:{" "}
        <code>https://app.example.com</code>. Ví dụ sai:{" "}
        <code>https://app.example.com/course</code> (có thêm đường dẫn). Dùng
        HTTPS, không dùng dấu * hoặc dấu chấm cuối. Trong Sandbox, địa chỉ phát
        triển cục bộ được phép là <code>http://localhost:&lt;port&gt;</code>.
      </p>
      {loadError && (
        <p className="cx-alert cx-alert--err" role="alert">
          {loadError}
        </p>
      )}
      {loading ? (
        <p className="cx-sub" role="status">
          Đang tải danh sách địa chỉ trang…
        </p>
      ) : (
        configurations.map((configuration) => (
          <section
            aria-labelledby={`embed-${configuration.environment}`}
            className="cx-card"
            key={configuration.environment}
            style={{ marginTop: 16 }}
          >
            <h3
              id={`embed-${configuration.environment}`}
              ref={(element) => {
                environmentHeadings.current[configuration.environment] =
                  element ?? undefined;
              }}
              tabIndex={-1}
            >
              {LABEL[configuration.environment]}
            </h3>
            {configuration.embed_id && (
              <p>
                Embed ID: <code>{configuration.embed_id}</code>
              </p>
            )}
            <p>Đã dùng {configuration.origins.length}/20 địa chỉ trang</p>
            {configuration.origins.length ? (
              <ul>
                {configuration.origins.map((origin) => (
                  <li key={origin} style={{ marginBlock: 8 }}>
                    <code>{origin}</code>{" "}
                    <ConfirmationDialog
                      body={
                        <>
                          <p>
                            Xóa <code>{origin}</code>? Iframe đang mở tại địa
                            chỉ này sẽ ngừng chấm bài và gửi câu trả lời. Câu
                            trả lời học viên đã nhập vẫn hiện trên màn hình
                            nhưng không thể gửi đi.
                          </p>
                          {removeError && (
                            <p
                              aria-live="assertive"
                              className="cx-alert cx-alert--err"
                              role="alert"
                            >
                              {removeError}
                            </p>
                          )}
                        </>
                      }
                      cancelLabel="Giữ lại"
                      confirmLabel="Xóa địa chỉ trang"
                      destructive
                      onConfirm={remove}
                      onOpenChange={(open) => {
                        if (open) {
                          removeFocusTarget.current =
                            document.activeElement instanceof HTMLElement
                              ? document.activeElement
                              : (environmentHeadings.current[
                                  configuration.environment
                                ] ?? null);
                          setRemoveError("");
                          setRemoveTarget({
                            environment: configuration.environment,
                            origin,
                          });
                        } else {
                          setRemoveTarget(null);
                        }
                      }}
                      open={
                        removeTarget?.environment ===
                          configuration.environment &&
                        removeTarget.origin === origin
                      }
                      pending={removing}
                      pendingLabel="Đang xóa…"
                      returnFocusRef={removeFocusTarget}
                      title="Xóa địa chỉ trang?"
                      trigger={
                        <button
                          aria-label={`Xóa địa chỉ trang ${origin}`}
                          className="cx-btn"
                          disabled={busy !== null || removing}
                          type="button"
                        >
                          Xóa
                        </button>
                      }
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p>Chưa có địa chỉ trang nào.</p>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void save(configuration.environment);
              }}
            >
              <div className="cx-form cx-embed-origin-form">
                <label className="cx-field">
                  Địa chỉ trang {LABEL[configuration.environment]}
                  <input
                    autoCapitalize="none"
                    autoComplete="url"
                    className="cx-inp"
                    id={`origin-${configuration.environment}`}
                    inputMode="url"
                    onChange={(event) =>
                      setInputs((current) => ({
                        ...current,
                        [configuration.environment]: event.target.value,
                      }))
                    }
                    placeholder="https://app.example.com"
                    spellCheck={false}
                    type="text"
                    value={inputs[configuration.environment]}
                  />
                </label>
                <button
                  className="cx-btn cx-btn--p"
                  disabled={busy !== null || loading}
                  type="submit"
                >
                  {busy === configuration.environment
                    ? "Đang lưu…"
                    : "Thêm địa chỉ trang"}
                </button>
              </div>
              {inputs[configuration.environment] && (
                <NormalizedOrigin
                  environment={configuration.environment}
                  value={inputs[configuration.environment]}
                />
              )}
              {feedback[configuration.environment] && (
                <p
                  role={
                    feedback[configuration.environment].startsWith("Đã ")
                      ? "status"
                      : "alert"
                  }
                >
                  {feedback[configuration.environment]}
                </p>
              )}
            </form>
          </section>
        ))
      )}
      <button
        className="cx-btn"
        disabled={loading}
        onClick={() => void load()}
        style={{ marginTop: 16 }}
        type="button"
      >
        Tải lại danh sách
      </button>
    </section>
  );
}

function NormalizedOrigin({
  environment,
  value,
}: {
  environment: WritingEmbedEnvironment;
  value: string;
}) {
  const entered = value.trim();
  const suggestion = validWritingEmbedOrigin(entered, environment)
    ? entered
    : writingEmbedOriginSuggestion(entered);
  const normalized =
    suggestion && validWritingEmbedOrigin(suggestion, environment)
      ? suggestion
      : null;
  return normalized ? (
    <p>
      Sẽ lưu: <code>{normalized}</code>
    </p>
  ) : null;
}
