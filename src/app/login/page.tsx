"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, Loader2, LogIn, ShieldCheck, Zap } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";
import { normalizeLoginIdentifier } from "@/lib/auth-identifier";
import { CharacterLoader } from "@/components/CharacterLoader";
import { OwlIcon } from "@/components/BrandLogo";

type AuthStatus = {
  authConfigured: boolean;
  secretConfigured: boolean;
  adminEmailsConfigured: boolean;
  migrationReady: boolean;
  migrationError?: string | null;
};

function LoginCard() {
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next") || "/";
  const initialError = searchParams.get("error") || "";
  const setupParam = searchParams.get("setup") || "";
  const [loadingMode, setLoadingMode] = useState<"google" | "guest" | "password" | null>(null);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(initialError);
  const [status, setStatus] = useState<AuthStatus | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (active && j) setStatus(j as AuthStatus);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const safeNext = nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/";

  const handleGoogleLogin = async () => {
    setLoadingMode("google");
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`;
      const { error: oauthErr } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          queryParams: { prompt: "select_account" },
        },
      });
      if (oauthErr) throw oauthErr;
    } catch (e) {
      setError((e as Error).message);
      setLoadingMode(null);
    }
  };

  const handleGuestLogin = async () => {
    setLoadingMode("guest");
    setError("");
    try {
      const res = await fetch("/api/auth/guest", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Không thể vào nhanh lúc này.");
      }
      window.location.assign(safeNext);
    } catch (e) {
      setError((e as Error).message);
      setLoadingMode(null);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = normalizeLoginIdentifier(identifier);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    if (!password) {
      setError("Vui lòng nhập mật khẩu.");
      return;
    }

    setLoadingMode("password");
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: parsed.email,
        password,
      });
      if (signInErr) {
        if (/invalid login credentials/i.test(signInErr.message)) {
          throw new Error("Sai tên đăng nhập / SĐT / email hoặc mật khẩu.");
        }
        throw signInErr;
      }
      window.location.assign(safeNext);
    } catch (err) {
      setError((err as Error).message);
      setLoadingMode(null);
    }
  };

  const missingEnv = setupParam === "missing_env" || (status !== null && !status.authConfigured);
  const missingSecret = status !== null && !status.secretConfigured;
  const missingMigration = status !== null && !status.migrationReady;
  const missingAdminEmail = status !== null && !status.adminEmailsConfigured;
  const isBusy = loadingMode !== null;

  return (
    <div className="flex min-h-[75vh] items-center justify-center sm:px-4">
      <div className="w-full max-w-md rounded-3xl border border-line bg-card p-5 text-center shadow-2xl sm:p-8">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-brand/10">
          <OwlIcon className="h-12 w-12" />
        </div>

        <h1 className="mt-4 text-2xl font-bold tracking-tight">
          LonTon<span className="text-brand-hover">Vocab</span>
        </h1>
        <p className="mt-2 text-sm text-muted">
          Vào nhanh để trải nghiệm ngay, hoặc đăng nhập để đồng bộ kho từ vựng và tiến độ học tập.
        </p>

        {(missingEnv || missingMigration || missingAdminEmail) && (
          <div className="mt-4 space-y-1.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-left text-xs text-amber-800 dark:text-amber-200">
            <div className="flex items-start gap-1.5 font-bold">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>Cần hoàn tất cấu hình 1 lần (dữ liệu cũ vẫn an toàn):</span>
            </div>
            <ul className="list-disc space-y-1 pl-4 [overflow-wrap:anywhere]">
              {missingEnv && (
                <li>
                  Thiếu biến môi trường <code className="break-all font-bold">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> (hoặc{" "}
                  <code className="break-all font-bold">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>) trên Vercel/env.
                </li>
              )}
              {missingMigration && (
                <li>
                  Chưa chạy (hoặc Supabase chưa làm mới cache) file SQL{" "}
                  <code className="break-all font-bold">supabase/migrations/20261118_multi_user_admin.sql</code>.
                  {status?.migrationError ? (
                    <span className="mt-0.5 block opacity-80">Chi tiết: {status.migrationError}</span>
                  ) : null}
                </li>
              )}
              {missingAdminEmail && (
                <li>
                  Chưa đặt <code className="break-all font-bold">ADMIN_EMAILS</code> (email Google của bạn để làm Admin và giữ toàn bộ dữ liệu cũ).
                </li>
              )}
            </ul>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl bg-rose-500/15 px-3.5 py-2.5 text-left text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <button
          type="button"
          onClick={handleGuestLogin}
          disabled={isBusy || missingEnv || missingSecret}
          className="mt-6 flex w-full items-center justify-center gap-2.5 rounded-2xl bg-brand px-5 py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-brand-hover disabled:opacity-50"
        >
          {loadingMode === "guest" ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <Zap size={18} />
          )}
          {loadingMode === "guest" ? "Đang tạo phiên dùng thử..." : "Vào nhanh không cần tài khoản"}
        </button>

        <div className="my-4 flex items-center gap-3 text-xs text-muted">
          <div className="h-px flex-1 bg-line" />
          <span>hoặc đăng nhập</span>
          <div className="h-px flex-1 bg-line" />
        </div>

        <form onSubmit={handlePasswordLogin} className="space-y-2.5 text-left">
          <input
            type="text"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder="Tên đăng nhập, SĐT hoặc Email"
            autoComplete="username"
            disabled={isBusy || missingEnv}
            className="w-full rounded-xl border border-line bg-bg px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-brand disabled:opacity-50"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Mật khẩu"
            autoComplete="current-password"
            disabled={isBusy || missingEnv}
            className="w-full rounded-xl border border-line bg-bg px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-brand disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={isBusy || missingEnv}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-line bg-bg px-5 py-3 text-sm font-bold text-ink transition hover:border-brand hover:bg-card-hover disabled:opacity-50"
          >
            {loadingMode === "password" ? (
              <Loader2 size={17} className="animate-spin" />
            ) : (
              <LogIn size={17} />
            )}
            {loadingMode === "password" ? "Đang đăng nhập..." : "Đăng nhập bằng tài khoản"}
          </button>
        </form>

        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={isBusy || missingEnv}
          className="mt-2.5 flex w-full items-center justify-center gap-3 rounded-2xl border border-line bg-bg px-5 py-3 text-sm font-bold text-ink transition hover:border-brand hover:bg-card-hover disabled:opacity-50"
        >
          {loadingMode === "google" ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
          )}
          {loadingMode === "google" ? "Đang chuyển hướng tới Google..." : "Tiếp tục với Google"}
        </button>

        <div className="mt-5 flex items-center justify-center gap-1.5 text-xs text-muted">
          <ShieldCheck size={14} className="text-emerald-500" />
          Vào nhanh xong có thể lưu thành tài khoản chính thức trong mục Tài khoản
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[70vh] items-center justify-center">
          <CharacterLoader mode="reading" indicator="dots" size="md" />
        </div>
      }
    >
      <LoginCard />
    </Suspense>
  );
}
