import type { Metadata } from "next";
import { RegisterForm } from "@/components/auth/register-form";
import "../aihub.css";
import "../auth.css";
import { EduaiLogo } from "@/components/brand/eduai-logo";

export const metadata: Metadata = { title: "Đăng ký — EduAI" };

export default function RegisterPage() {
  return (
    <main className="aihub auth-page">
      <div className="aihub-shell auth-shell">
        <div className="auth-brand">
          <EduaiLogo />
          <span aria-hidden="true" className="auth-brand-muted">
            / Console
          </span>
        </div>
        <RegisterForm />
      </div>
    </main>
  );
}
