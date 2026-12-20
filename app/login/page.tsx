import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  clientProofKeyFromHeaders,
  endUserIpFromHeaders,
  getCurrentWebSession,
  isWebSessionId,
  safeLocalPath,
  WEB_SESSION_COOKIE,
} from "@/lib/auth-session";
import { ClearStaleSession } from "@/components/clear-stale-session";
import { LoginForm } from "@/components/auth/login-form";
import {
  DEMO_ACCOUNT_EMAIL,
  DEMO_ACCOUNT_PASSWORD,
  isDemoSessionToken,
} from "@/lib/demo-auth";
import "../aihub.css";
import "../auth.css";
import { EduaiLogo } from "@/components/brand/eduai-logo";

export const metadata: Metadata = { title: "Đăng nhập — EduAI" };

type LoginPageProps = {
  searchParams: Promise<{
    error?: string | string[];
    retry?: string | string[];
    next?: string | string[];
    verified?: string | string[];
  }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const next = safeLocalPath(
    typeof params.next === "string" ? params.next : null
  );
  const sessionId = (await cookies()).get(WEB_SESSION_COOKIE)?.value;
  const requestHeaders = await headers();
  const endUserIp = endUserIpFromHeaders(requestHeaders);
  const proofKey = clientProofKeyFromHeaders(requestHeaders);
  // A page guard that rejected a replaced proof key sends error=session. Do
  // not re-exchange here: that would bind the new key to the old Web Session,
  // which ADR-0176 forbids, and silently bounce the user back into Console.
  const forcedSignIn = params.error === "session";
  let clearStaleCookie =
    !!sessionId && (!isWebSessionId(sessionId) || forcedSignIn);
  let hasActiveSession = false;
  if (isWebSessionId(sessionId) && !forcedSignIn) {
    if (isDemoSessionToken(sessionId)) {
      hasActiveSession = true;
    } else {
      try {
        hasActiveSession = !!(await getCurrentWebSession(
          sessionId,
          endUserIp,
          proofKey,
          requestHeaders
        ));
        clearStaleCookie = !hasActiveSession;
      } catch {
        // EduAI is unavailable: keep the sign-in form usable and retain the cookie.
      }
    }
  }
  if (hasActiveSession) redirect(next.replace(/^\/app(?=\/|$)/, ""));

  const retry =
    typeof params.retry === "string"
      ? Math.min(3600, Math.max(1, Number.parseInt(params.retry, 10) || 60))
      : 60;
  const error = typeof params.error === "string" ? params.error : undefined;
  const verified = params.verified === "1";

  return (
    <>
      {clearStaleCookie && <ClearStaleSession />}
      <main className="aihub auth-page">
        <div className="aihub-shell auth-shell">
          <div className="auth-brand">
            <EduaiLogo />
            <span aria-hidden="true" className="auth-brand-muted">
              / Console
            </span>
          </div>
          <section className="auth-card" aria-labelledby="login-title">
            <p className="aihub-eyebrow">EduAI Console</p>
            <h1 className="aihub-title" id="login-title">
              Đăng nhập
            </h1>
            <p className="aihub-lede">
              Đăng nhập bằng tài khoản EduAI của bạn để tiếp tục.
            </p>
            {verified && (
              <p className="aihub-lede" role="status">
                Email đã xác minh. Vui lòng đăng nhập.
              </p>
            )}
            <LoginForm next={next} error={error} retry={retry} />
            {process.env.NODE_ENV !== "production" && (
              <form
                action="/app/api/auth/login"
                method="post"
                style={{ marginTop: 12 }}
              >
                <input type="hidden" name="next" value={next} />
                <input type="hidden" name="return_to" value="/app/login" />
                <input type="hidden" name="email" value={DEMO_ACCOUNT_EMAIL} />
                <input
                  type="hidden"
                  name="password"
                  value={DEMO_ACCOUNT_PASSWORD}
                />
                <button className="auth-register-btn" type="submit">
                  Đăng nhập nhanh (Demo: {DEMO_ACCOUNT_EMAIL})
                </button>
              </form>
            )}
            <div className="auth-register-cta">
              <p className="auth-secondary">
                Chưa có tài khoản? Tạo User Account để sử dụng EduAI Console.
              </p>
              <a className="auth-register-btn" href="/app/register">
                Đăng ký
              </a>
            </div>
          </section>
        </div>
      </main>
    </>
  );
}
