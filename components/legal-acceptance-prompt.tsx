"use client";

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { dpopFetch } from "@/lib/dpop-fetch";
import {
  isLegalAcceptanceStatus,
  type LegalAcceptanceStatus,
} from "@/lib/legal-acceptance";

export function LegalAcceptancePrompt() {
  const [status, setStatus] = useState<LegalAcceptanceStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    dpopFetch("/app/api/account", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json()) as {
          data?: { legal_acceptance?: unknown };
        };
        if (
          !cancelled &&
          isLegalAcceptanceStatus(body.data?.legal_acceptance)
        ) {
          setStatus(body.data.legal_acceptance);
          setOpen(body.data.legal_acceptance.requires_acceptance);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function acceptCurrentDocuments() {
    if (!status || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await dpopFetch("/app/api/account/legal-acceptances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          terms_of_service_version: status.current.terms_of_service,
          privacy_policy_version: status.current.privacy_policy,
        }),
      });
      if (!response.ok) throw new Error("LEGAL_ACCEPTANCE_FAILED");
      setStatus({
        ...status,
        accepted: {
          terms_of_service: status.current.terms_of_service,
          privacy_policy: status.current.privacy_policy,
        },
        requires_acceptance: false,
      });
      setOpen(false);
    } catch {
      setError("Chưa thể lưu xác nhận. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogContent aria-describedby="legal-acceptance-description">
        <DialogHeader>
          <DialogTitle>Cập nhật văn bản pháp lý</DialogTitle>
          <DialogDescription id="legal-acceptance-description">
            Vui lòng xem và xác nhận phiên bản hiện hành để lưu lại việc bạn đã
            chấp nhận.
          </DialogDescription>
        </DialogHeader>
        <ul>
          <li>
            <a href="/terms-of-service" rel="noreferrer" target="_blank">
              Điều khoản dịch vụ
            </a>
          </li>
          <li>
            <a href="/privacy-policy" rel="noreferrer" target="_blank">
              Chính sách quyền riêng tư
            </a>
          </li>
        </ul>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <button
          className="auth-submit"
          disabled={busy}
          onClick={() => void acceptCurrentDocuments()}
          type="button"
        >
          {busy ? "Đang lưu…" : "Đồng ý và tiếp tục"}
        </button>
        <button
          className="auth-link-button"
          disabled={busy}
          onClick={() => setOpen(false)}
          type="button"
        >
          Để sau
        </button>
      </DialogContent>
    </Dialog>
  );
}
