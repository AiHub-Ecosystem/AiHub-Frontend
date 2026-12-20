import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import "../aihub.css";
import "../auth.css";
import { EduaiLogo } from "@/components/brand/eduai-logo";

export const metadata: Metadata = { title: "Quên mật khẩu — EduAI" };

export default function ForgotPasswordPage() {
  return (
    <main className="aihub auth-page">
      <div className="aihub-shell auth-shell">
        <div className="auth-brand">
          <EduaiLogo />
          <span aria-hidden="true" className="auth-brand-muted">
            / Console
          </span>
        </div>
        <ForgotPasswordForm />
      </div>
    </main>
  );
}
