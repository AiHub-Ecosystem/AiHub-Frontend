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
    return "Organization đã đạt giới hạn số origin.";
  if (status === 400 || code === "INVALID_REQUEST")
    return "Origin không hợp lệ. Hãy kiểm tra định dạng được hướng dẫn bên dưới.";
  if (status === 403)
    return "Bạn không có quyền thay đổi origin của Organization này.";
  if (status === 404) return "Không tìm thấy Organization hoặc origin.";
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
  const removeButton = useRef<HTMLButtonElement>(null);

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
      setLoadError("Không thể tải danh sách origin lúc này. Vui lòng thử lại.");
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
          [environment]: `Đã rút gọn thành origin: ${suggestion}. Kiểm tra rồi chọn Thêm origin để lưu.`,
        }));
      } else {
        setFeedback((current) => ({
          ...current,
          [environment]:
            "Origin không hợp lệ. Dùng HTTPS, không có path hoặc wildcard; localhost HTTP chỉ dùng được trong Sandbox.",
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
          [environment]:
            response.status === 409
              ? "Organization đã đạt giới hạn 20 origin cho môi trường này."
              : refusal(response.status, errorCode(body)),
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
        [environment]: "Đã lưu origin.",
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
    setFeedback((current) => ({ ...current, [target.environment]: "" }));
    try {
      const query = new URLSearchParams({
        environment: target.environment,
        origin: target.origin,
      });
      const response = await dpopFetch(`${url}?${query}`, { method: "DELETE" });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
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
        [target.environment]: "Đã xóa origin.",
      }));
      setRemoveTarget(null);
    } catch {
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
          <p>Chỉ các origin đã đăng ký mới có thể mở Writing iframe.</p>
        </div>
      </div>
      <p>
        Dùng <code>https://host[:port]</code>, không có path, wildcard hoặc dấu
        chấm cuối. Sandbox có thể dùng{" "}
        <code>http://localhost:&lt;port&gt;</code>. Mỗi subdomain là một origin
        riêng.
      </p>
      {loadError && (
        <p className="cx-alert cx-alert--err" role="alert">
          {loadError}
        </p>
      )}
      {loading ? (
        <p className="cx-sub" role="status">
          Đang tải danh sách origin…
        </p>
      ) : (
        configurations.map((configuration) => (
          <section
            aria-labelledby={`embed-${configuration.environment}`}
            className="cx-card"
            key={configuration.environment}
            style={{ marginTop: 16 }}
          >
            <h3 id={`embed-${configuration.environment}`}>
              {LABEL[configuration.environment]}
            </h3>
            {configuration.embed_id && (
              <p>
                Embed ID: <code>{configuration.embed_id}</code>
              </p>
            )}
            <p>Đã dùng {configuration.origins.length}/20 origin</p>
            {configuration.origins.length ? (
              <ul>
                {configuration.origins.map((origin) => (
                  <li key={origin} style={{ marginBlock: 8 }}>
                    <code>{origin}</code>{" "}
                    <ConfirmationDialog
                      body={
                        <p>
                          Xóa <code>{origin}</code>? Iframe đang mở tại origin
                          này sẽ ngừng hoạt động ngay lập tức; học viên sẽ mất
                          câu trả lời chưa gửi.
                        </p>
                      }
                      cancelLabel="Giữ lại"
                      confirmLabel="Xóa origin"
                      destructive
                      onConfirm={remove}
                      onOpenChange={(open) =>
                        setRemoveTarget(
                          open
                            ? { environment: configuration.environment, origin }
                            : null
                        )
                      }
                      open={
                        removeTarget?.environment ===
                          configuration.environment &&
                        removeTarget.origin === origin
                      }
                      pending={removing}
                      pendingLabel="Đang xóa…"
                      returnFocusRef={removeButton}
                      title="Xóa origin?"
                      trigger={
                        <button
                          aria-label={`Xóa ${origin}`}
                          className="cx-btn"
                          disabled={busy !== null || removing}
                          ref={removeButton}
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
              <p>Chưa có origin nào.</p>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void save(configuration.environment);
              }}
            >
              <label htmlFor={`origin-${configuration.environment}`}>
                Origin {LABEL[configuration.environment]}
              </label>
              <div className="cx-inline-form">
                <input
                  autoCapitalize="none"
                  autoComplete="url"
                  id={`origin-${configuration.environment}`}
                  inputMode="url"
                  onChange={(event) =>
                    setInputs((current) => ({
                      ...current,
                      [configuration.environment]: event.target.value,
                    }))
                  }
                  placeholder={
                    configuration.environment === "sandbox"
                      ? "https://app.example.com hoặc http://localhost:3000"
                      : "https://app.example.com"
                  }
                  spellCheck={false}
                  type="text"
                  value={inputs[configuration.environment]}
                />
                <button
                  className="cx-btn cx-btn--p"
                  disabled={busy !== null || loading}
                  type="submit"
                >
                  {busy === configuration.environment
                    ? "Đang lưu…"
                    : "Thêm origin"}
                </button>
              </div>
              {inputs[configuration.environment] && (
                <p>
                  Sẽ lưu: <code>{inputs[configuration.environment]}</code>
                </p>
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
        type="button"
      >
        Tải lại danh sách
      </button>
    </section>
  );
}
