"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CharacterLoader } from "@/components/CharacterLoader";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Database,
  Loader2,
  Lock,
  MessageSquare,
  Shield,
  Sparkles,
  Trash2,
  Unlock,
  Users,
} from "lucide-react";

type AdminUser = {
  id: string;
  email: string;
  full_name: string;
  avatar_url: string | null;
  role: "admin" | "member";
  is_active: boolean;
  daily_ai_limit: number;
  created_at: string;
  aiUsedToday: number;
  enrolledWords: number;
};

type AdminData = {
  users: AdminUser[];
  totalWords: number;
  totalAiToday: number;
  legacyCounts: Record<string, number>;
  totalLegacy: number;
};

type FeedbackItem = {
  id: number;
  user_id: string | null;
  user_email: string;
  user_name: string;
  category: "bug" | "feature" | "general";
  message: string;
  page_url: string;
  status: "new" | "resolved";
  created_at: string;
};

const FEEDBACK_CATEGORY_LABEL: Record<FeedbackItem["category"], string> = {
  bug: "Báo lỗi",
  feature: "Góp ý tính năng",
  general: "Khác",
};

export default function AdminPage() {
  const [data, setData] = useState<AdminData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [busyId, setBusyId] = useState<string>("");
  const [claiming, setClaiming] = useState(false);
  const [limitDraft, setLimitDraft] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState("");
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbacks, setFeedbacks] = useState<FeedbackItem[] | null>(null);
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackBusyId, setFeedbackBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/users", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Không có quyền truy cập trang quản trị");
      setData(j);
      setErr("");
      const drafts: Record<string, number> = {};
      for (const u of j.users as AdminUser[]) {
        drafts[u.id] = u.daily_ai_limit;
      }
      setLimitDraft(drafts);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  const updateUser = async (
    userId: string,
    patch: { role?: "admin" | "member"; is_active?: boolean; daily_ai_limit?: number }
  ) => {
    setBusyId(userId);
    setErr("");
    setMsg("");
    try {
      const r = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, ...patch }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Không cập nhật được");
      setData((prev) =>
        prev
          ? {
              ...prev,
              users: prev.users.map((u) => (u.id === userId ? { ...u, ...j.user } : u)),
            }
          : prev
      );
      setMsg("Đã lưu thay đổi tài khoản.");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusyId("");
    }
  };

  const claimLegacy = async () => {
    if (claiming) return;
    setClaiming(true);
    setErr("");
    setMsg("");
    try {
      const r = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "claim_legacy" }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Không gộp được dữ liệu cũ");
      setMsg("Đã gộp toàn bộ dữ liệu cũ về tài khoản Admin của bạn!");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setClaiming(false);
    }
  };

  const loadFeedbacks = async () => {
    setFeedbackLoading(true);
    try {
      const r = await fetch("/api/admin/feedback", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Không tải được danh sách góp ý");
      setFeedbacks(j.feedbacks ?? []);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setFeedbackLoading(false);
    }
  };

  const toggleFeedbackSection = () => {
    const next = !feedbackOpen;
    setFeedbackOpen(next);
    if (next && feedbacks === null && !feedbackLoading) {
      void loadFeedbacks();
    }
  };

  const toggleFeedbackStatus = async (item: FeedbackItem) => {
    setFeedbackBusyId(item.id);
    const nextStatus = item.status === "new" ? "resolved" : "new";
    try {
      const r = await fetch("/api/admin/feedback", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, status: nextStatus }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Không cập nhật được trạng thái");
      setFeedbacks((prev) =>
        prev ? prev.map((f) => (f.id === item.id ? { ...f, status: nextStatus } : f)) : prev
      );
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setFeedbackBusyId(null);
    }
  };

  const deleteFeedback = async (id: number) => {
    setFeedbackBusyId(id);
    try {
      const r = await fetch("/api/admin/feedback", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Không xoá được góp ý");
      setFeedbacks((prev) => (prev ? prev.filter((f) => f.id !== id) : prev));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setFeedbackBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center">
        <CharacterLoader mode="reading" indicator="dots" size="md" />
      </div>
    );
  }

  if (err && !data) {
    return (
      <div className="mx-auto max-w-xl rounded-3xl border border-line bg-card p-8 text-center">
        <Shield size={40} className="mx-auto text-rose-500" />
        <h1 className="mt-4 text-xl font-bold">Không thể truy cập trang Quản trị</h1>
        <p className="mt-2 text-sm text-muted">{err}</p>
        <Link
          href="/"
          className="mt-6 inline-block rounded-full bg-brand px-5 py-2.5 text-sm font-bold text-white"
        >
          Về Trang chủ
        </Link>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <Shield size={24} className="text-brand-hover" /> Quản trị hệ thống
          </h1>
          <p className="mt-1 text-sm text-muted">
            Quản lý tài khoản Google đã đăng nhập, phân quyền Admin/Member và hạn mức gọi AI theo ngày.
          </p>
        </div>
      </div>

      {err && (
        <div className="rounded-xl bg-rose-500/15 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}
      {msg && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-500/15 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
          <Check size={16} /> {msg}
        </div>
      )}

      {/* Thống kê tổng quan */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-line bg-card p-5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase text-muted">
            <Users size={15} className="text-brand-hover" /> Người dùng đã đăng nhập
          </div>
          <div className="mt-2 text-3xl font-bold">{data.users.length}</div>
        </div>
        <div className="rounded-2xl border border-line bg-card p-5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase text-muted">
            <Database size={15} className="text-emerald-500" /> Kho từ vựng dùng chung
          </div>
          <div className="mt-2 text-3xl font-bold">{data.totalWords.toLocaleString("vi-VN")} từ</div>
        </div>
        <div className="rounded-2xl border border-line bg-card p-5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase text-muted">
            <Sparkles size={15} className="text-amber-500" /> Lượt gọi AI hôm nay
          </div>
          <div className="mt-2 text-3xl font-bold">{data.totalAiToday} lượt</div>
        </div>
      </div>

      {/* Gộp dữ liệu cũ (WHERE user_id IS NULL) nếu có */}
      {data.totalLegacy > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-5">
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} className="mt-0.5 shrink-0 text-amber-500" />
            <div>
              <div className="font-bold text-amber-800 dark:text-amber-300">
                Phát hiện {data.totalLegacy} bản ghi cũ chưa gắn tài khoản
              </div>
              <p className="mt-0.5 text-xs text-muted">
                Bao gồm: {data.legacyCounts.reviews} từ đang ôn, {data.legacyCounts.study_sets} học phần,{" "}
                {data.legacyCounts.study_folders} thư mục, {data.legacyCounts.reading_passages} bài đọc
                {data.legacyCounts.reading_notes ? `, ${data.legacyCounts.reading_notes} ghi chú đọc` : ""}
                {data.legacyCounts.daily_words ? `, ${data.legacyCounts.daily_words} từ hằng ngày` : ""}
                {data.legacyCounts.words ? `, ${data.legacyCounts.words} từ trong kho` : ""}
                {data.legacyCounts.user_settings ? `, ${data.legacyCounts.user_settings} cài đặt` : ""}.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={claimLegacy}
            disabled={claiming}
            className="inline-flex items-center gap-2 rounded-full bg-amber-500 px-5 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            {claiming && <Loader2 size={14} className="animate-spin" />}
            Gộp dữ liệu cũ về tài khoản Admin
          </button>
        </div>
      )}

      {/* Bảng danh sách user */}
      <div className="space-y-3">
        {data.users.map((u) => {
          const isBusy = busyId === u.id;
          const draft = limitDraft[u.id] ?? u.daily_ai_limit;
          return (
            <div
              key={u.id}
              className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-card p-4 ${
                u.is_active ? "" : "opacity-60"
              }`}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-ink">{u.full_name || u.email}</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      u.role === "admin"
                        ? "bg-brand/20 text-brand-hover"
                        : "bg-bg text-muted"
                    }`}
                  >
                    {u.role === "admin" ? "Admin (Không giới hạn)" : "Member"}
                  </span>
                  {!u.is_active && (
                    <span className="rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-bold text-rose-600 dark:text-rose-300">
                      Đã khoá
                    </span>
                  )}
                </div>
                <div className="truncate text-xs text-muted">{u.email}</div>
                <div className="flex flex-wrap gap-3 pt-1 text-xs text-muted">
                  <span>
                    Từ đang ôn: <b className="text-ink">{u.enrolledWords}</b>
                  </span>
                  <span>
                    AI hôm nay:{" "}
                    <b className="text-ink">
                      {u.aiUsedToday}
                      {u.role === "admin" ? " / ∞" : ` / ${u.daily_ai_limit}`}
                    </b>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {u.role === "member" && (
                  <div className="flex items-center gap-1.5 rounded-xl border border-line bg-bg px-2.5 py-1.5 text-xs">
                    <span className="text-muted">AI/ngày:</span>
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      value={draft}
                      onChange={(e) =>
                        setLimitDraft((d) => ({ ...d, [u.id]: Number(e.target.value) }))
                      }
                      className="w-14 bg-transparent font-bold outline-none"
                    />
                    {draft !== u.daily_ai_limit && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => updateUser(u.id, { daily_ai_limit: draft })}
                        className="rounded-lg bg-brand px-2 py-1 text-[11px] font-bold text-white"
                      >
                        Lưu
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    updateUser(u.id, { role: u.role === "admin" ? "member" : "admin" })
                  }
                  className="rounded-xl border border-line bg-bg px-3 py-1.5 text-xs font-semibold hover:border-brand disabled:opacity-50"
                >
                  {u.role === "admin" ? "Hạ xuống Member" : "Nâng lên Admin"}
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => updateUser(u.id, { is_active: !u.is_active })}
                  className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                    u.is_active
                      ? "bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300"
                      : "bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                  }`}
                >
                  {u.is_active ? (
                    <>
                      <Lock size={13} /> Khoá
                    </>
                  ) : (
                    <>
                      <Unlock size={13} /> Mở khoá
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Góp ý từ người dùng (tải khi mở để trang quản trị luôn nhẹ) */}
      <div className="rounded-2xl border border-line bg-card">
        <button
          type="button"
          onClick={toggleFeedbackSection}
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-bg/50"
        >
          <div className="flex items-center gap-2.5">
            <MessageSquare size={17} className="text-brand" />
            <span className="text-sm font-bold text-ink">Góp ý từ người dùng</span>
            {feedbacks && (
              <span className="rounded-full bg-line px-2 py-0.5 text-[11px] font-bold text-muted">
                {feedbacks.filter((f) => f.status === "new").length} mới / {feedbacks.length}
              </span>
            )}
          </div>
          <ChevronDown
            size={16}
            className={`text-muted transition-transform ${feedbackOpen ? "rotate-180" : ""}`}
          />
        </button>

        {feedbackOpen && (
          <div className="border-t border-line px-4 py-3.5">
            {feedbackLoading ? (
              <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted">
                <Loader2 size={15} className="animate-spin" />
                Đang tải góp ý...
              </div>
            ) : !feedbacks || feedbacks.length === 0 ? (
              <div className="py-6 text-center text-xs text-muted">
                Chưa có góp ý nào từ người dùng.
              </div>
            ) : (
              <div className="space-y-2.5">
                {feedbacks.map((f) => {
                  const busy = feedbackBusyId === f.id;
                  return (
                    <div
                      key={f.id}
                      className="rounded-xl border border-line bg-bg p-3.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-brand/15 px-2 py-0.5 text-[11px] font-bold text-brand-hover">
                            {FEEDBACK_CATEGORY_LABEL[f.category] ?? f.category}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              f.status === "new"
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            }`}
                          >
                            {f.status === "new" ? "Mới" : "Đã xử lý"}
                          </span>
                          <span className="font-semibold text-ink">
                            {f.user_name || f.user_email || "Ẩn danh"}
                          </span>
                          {f.user_email && (
                            <span className="text-muted">({f.user_email})</span>
                          )}
                        </div>
                        <span className="text-[11px] text-muted">
                          {new Date(f.created_at).toLocaleString("vi-VN")}
                        </span>
                      </div>

                      <p className="mt-2 whitespace-pre-wrap text-sm text-ink">{f.message}</p>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-muted">
                          {f.page_url ? `Trang: ${f.page_url}` : ""}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => toggleFeedbackStatus(f)}
                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-brand disabled:opacity-50"
                          >
                            <Check size={12} />
                            {f.status === "new" ? "Đánh dấu đã xử lý" : "Mở lại"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => deleteFeedback(f.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/25 disabled:opacity-50 dark:text-rose-300"
                            title="Xoá góp ý"
                          >
                            <Trash2 size={12} />
                            Xoá
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
