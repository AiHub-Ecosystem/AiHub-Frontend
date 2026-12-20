import type { Metadata } from "next";
import { VerifyEmail } from "@/components/auth/verify-email";
import "../aihub.css";
import "../auth.css";
import { EduaiLogo } from "@/components/brand/eduai-logo";

export const metadata: Metadata = { title: "Xác minh email — EduAI" };

export default function VerifyEmailPage() {
  return (
    <main className="aihub auth-page">
      <div className="aihub-shell auth-shell">
        <div className="auth-brand">
          <EduaiLogo />
          <span aria-hidden="true" className="auth-brand-muted">
            / Console
          </span>
        </div>
        <VerifyEmail />
      </div>
    </main>
  );
}
