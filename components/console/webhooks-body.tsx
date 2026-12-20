"use client";

import { useState } from "react";
import {
  OrganizationPreviewFrame,
  useOrganizationPreview,
  type PreviewPayload,
} from "@/components/console/organization-preview";
import { canManageApiKeys } from "@/lib/organizations";
import type { WebhookDelivery, WebhookEndpoint } from "@/data/console-preview";
import { WEBHOOK_RETRY_BACKOFF_SECONDS } from "@/lib/grader-contract";
import { dpopFetch } from "@/lib/dpop-fetch";
import {
  CALLBACK_URL_MESSAGES,
  validateCallbackUrl,
} from "@/lib/webhook-callback";

type WebhooksData = {
  endpoint: WebhookEndpoint;
  deliveries: WebhookDelivery[];
};

type TestRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
};

async function postJson<T>(url: string, method: string, body?: unknown) {
  const response = await dpopFetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(String(response.status));
  return ((await response.json()) as PreviewPayload<T>).data;
}

/** The raw secret, shown once; dismissing it leaves only the masked form. */
function SecretReveal({
  secret,
  onDone,
}: {
  secret: string;
  onDone: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="ops-secret" role="status">
      <p>
        <strong>Signing secret mới — chỉ hiện một lần.</strong> Lưu vào secret
        manager của backend nhận webhook ngay bây giờ.
      </p>
      <code className="ops-secret-value">{secret}</code>
      <div className="ops-actions">
        <button
          className="org-secondary-action"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(secret);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
          type="button"
        >
          {copied ? "Đã sao chép" : "Sao chép"}
        </button>
        <button className="auth-submit" onClick={onDone} type="button">
          Tôi đã lưu secret
        </button>
      </div>
    </div>
  );
}

function WebhooksManager({
  organizationId,
  initial,
}: {
  organizationId: string;
  initial: WebhooksData;
}) {
  const base = `/app/api/organizations/${encodeURIComponent(organizationId)}/webhooks`;
  const [endpoint, setEndpoint] = useState(initial.endpoint);
  const [deliveries, setDeliveries] = useState(initial.deliveries);
  const [url, setUrl] = useState(initial.endpoint.callback_url ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "rotate" | "test" | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [testRequest, setTestRequest] = useState<TestRequest | null>(null);

  async function run(
    kind: "save" | "rotate" | "test",
    action: () => Promise<void>
  ) {
    setBusy(kind);
    setFailed(null);
    try {
      await action();
    } catch {
      setFailed("Thao tác chưa thành công. Vui lòng thử lại.");
    } finally {
      setBusy(null);
    }
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    const checked = validateCallbackUrl(url);
    if (checked.problem) {
      setProblem(CALLBACK_URL_MESSAGES[checked.problem]);
      return;
    }
    setProblem(null);
    void run("save", async () => {
      const data = await postJson<{
        endpoint: WebhookEndpoint;
        signing_secret?: string;
      }>(base, "PUT", {
        callback_url: checked.url,
        issue_signing_secret: !endpoint.signing_secret_masked,
      });
      setEndpoint({
        ...data.endpoint,
        signing_secret_masked:
          data.endpoint.signing_secret_masked ?? endpoint.signing_secret_masked,
      });
      if (data.signing_secret) setSecret(data.signing_secret);
    });
  }

  return (
    <div className="ops-stack">
      <section
        aria-labelledby="webhook-endpoint-title"
        className="org-card ops-card"
      >
        <h2 id="webhook-endpoint-title">Endpoint nhận kết quả</h2>
        <p className="org-card-text">
          Khi một job chấm xong, EduAI gửi <code>POST</code> tới URL này với sự
          kiện <code>job.succeeded</code> hoặc <code>job.failed</code>, thử tối
          đa {WEBHOOK_RETRY_BACKOFF_SECONDS.length} lần (chờ{" "}
          {WEBHOOK_RETRY_BACKOFF_SECONDS.join("s, ")}s).
        </p>
        <form className="ops-inline-form" noValidate onSubmit={save}>
          <label>
            Callback URL
            <input
              aria-describedby={problem ? "webhook-url-problem" : undefined}
              aria-invalid={problem ? true : undefined}
              inputMode="url"
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://your-backend.example/hooks/aihub"
              type="url"
              value={url}
            />
          </label>
          <button
            className="auth-submit"
            disabled={busy !== null}
            type="submit"
          >
            {busy === "save" ? "Đang lưu…" : "Lưu URL"}
          </button>
        </form>
        {problem && (
          <p className="ops-field-error" id="webhook-url-problem" role="alert">
            {problem}
          </p>
        )}
        <dl className="org-facts">
          <div>
            <dt>Signing secret</dt>
            <dd>
              <code>
                {endpoint.signing_secret_masked ?? "Chưa có — lưu URL để tạo"}
              </code>
            </dd>
          </div>
        </dl>
        {secret && (
          <SecretReveal onDone={() => setSecret(null)} secret={secret} />
        )}
        <div className="ops-actions">
          <button
            className="org-secondary-action"
            disabled={busy !== null || !endpoint.signing_secret_masked}
            onClick={() =>
              void run("rotate", async () => {
                const data = await postJson<{
                  signing_secret: string;
                  signing_secret_masked: string;
                }>(`${base}/signing-secret/rotate`, "POST");
                setEndpoint({
                  ...endpoint,
                  signing_secret_masked: data.signing_secret_masked,
                });
                setSecret(data.signing_secret);
              })
            }
            type="button"
          >
            {busy === "rotate" ? "Đang xoay…" : "Xoay signing secret"}
          </button>
          <button
            className="org-secondary-action"
            disabled={busy !== null || !endpoint.callback_url}
            onClick={() =>
              void run("test", async () => {
                const data = await postJson<{
                  delivery: WebhookDelivery;
                  request: TestRequest;
                }>(`${base}/test-deliveries`, "POST", {
                  callback_url: endpoint.callback_url,
                });
                setDeliveries([data.delivery, ...deliveries]);
                setTestRequest(data.request);
              })
            }
            type="button"
          >
            {busy === "test" ? "Đang tạo…" : "Gửi thử một delivery"}
          </button>
        </div>
        {failed && (
          <p className="ops-alert ops-alert--error" role="alert">
            {failed}
          </p>
        )}
        {testRequest && (
          <div className="ops-test-request">
            <p className="org-card-text">
              Bản xem trước chưa gửi request thật. Đây là request EduAI sẽ gửi,
              ký bằng secret thử công khai <code>whsec_preview_test_only</code>{" "}
              để bạn kiểm tra code xác minh chữ ký:
            </p>
            <pre className="ops-code">
              {`${testRequest.method} ${testRequest.url}\n${Object.entries(
                testRequest.headers
              )
                .map(([name, value]) => `${name}: ${value}`)
                .join("\n")}\n\n${testRequest.body}`}
            </pre>
          </div>
        )}
      </section>

      <section
        aria-labelledby="webhook-deliveries-title"
        className="org-card ops-card"
      >
        <h2 id="webhook-deliveries-title">Delivery gần đây</h2>
        <div className="ops-table-wrap">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Thời điểm</th>
                <th scope="col">Sự kiện</th>
                <th scope="col">Job</th>
                <th scope="col">HTTP status</th>
                <th scope="col">Lần thử</th>
                <th scope="col">Latency</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((delivery) => {
                const ok =
                  delivery.status_code !== null &&
                  delivery.status_code >= 200 &&
                  delivery.status_code < 300;
                return (
                  <tr key={delivery.delivery_id}>
                    <td>
                      {new Date(delivery.delivered_at).toLocaleString("vi-VN")}
                    </td>
                    <td>
                      <code>{delivery.event}</code>
                    </td>
                    <td>
                      <code>{delivery.job_id}</code>
                    </td>
                    <td>
                      <span
                        className={`ops-pill ops-pill--${delivery.status_code === null ? "muted" : ok ? "ok" : "warn"}`}
                      >
                        {delivery.status_code ?? "Chưa gửi (thử)"}
                      </span>
                    </td>
                    <td>
                      {delivery.attempt} /{" "}
                      {WEBHOOK_RETRY_BACKOFF_SECONDS.length}
                    </td>
                    <td>
                      {delivery.latency_ms === null
                        ? "—"
                        : `${delivery.latency_ms.toLocaleString("vi-VN")} ms`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function WebhooksBody({ organizationId }: { organizationId: string }) {
  const state = useOrganizationPreview<WebhooksData>(
    organizationId,
    canManageApiKeys,
    "webhooks"
  );
  return (
    <OrganizationPreviewFrame
      description="Nhận kết quả chấm bất đồng bộ qua callback URL có chữ ký."
      section="webhooks"
      state={state}
      title="Webhooks"
    >
      {(data, organization) => (
        <WebhooksManager initial={data} organizationId={organization.id} />
      )}
    </OrganizationPreviewFrame>
  );
}
