import type { Metadata } from "next";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import "../aihub.css";
import "../auth.css";
import { EduaiLogo } from "@/components/brand/eduai-logo";

export const metadata: Metadata = { title: "Đặt mật khẩu mới — EduAI" };

export default function ResetPasswordPage() {
  return (
    <main className="aihub auth-page">
      <div className="aihub-shell auth-shell">
        <div className="auth-brand">
          <EduaiLogo />
          <span aria-hidden="true" className="auth-brand-muted">
            / Console
          </span>
        </div>
        <ResetPasswordForm />
      </div>
    </main>
  );
}
