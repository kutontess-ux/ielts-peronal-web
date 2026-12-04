"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, MessageSquarePlus, Send, X } from "lucide-react";

type FeedbackCategory = "bug" | "feature" | "general";

const CATEGORIES: { id: FeedbackCategory; label: string }[] = [
  { id: "bug", label: "Báo lỗi" },
  { id: "feature", label: "Góp ý tính năng" },
  { id: "general", label: "Khác" },
];

export function FeedbackModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const [category, setCategory] = useState<FeedbackCategory>("general");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose, submitting]);

  if (!isOpen || typeof document === "undefined") return null;

  const handleClose = () => {
    if (submitting) return;
    setError("");
    setSent(false);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const trimmed = message.trim();
    if (trimmed.length < 3) {
      setError("Vui lòng nhập ít nhất 3 ký tự.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          message: trimmed,
          pageUrl: typeof window !== "undefined" ? window.location.pathname : "",
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || "Không gửi được góp ý. Vui lòng thử lại.");
      }
      setSent(true);
      setMessage("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label="Gửi góp ý cho quản trị viên"
    >
      <div
        className="w-full max-w-md rounded-2xl border border-line bg-card p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand/10 text-brand dark:text-brand-hover">
              <MessageSquarePlus size={17} />
            </div>
            <div>
              <h2 className="text-base font-bold text-ink">Góp ý cho quản trị viên</h2>
              <p className="text-xs text-muted">Báo lỗi hoặc đề xuất cải thiện web</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-full p-1.5 text-muted transition hover:bg-bg hover:text-ink"
            aria-label="Đóng"
          >
            <X size={18} />
          </button>
        </div>

        {sent ? (
          <div className="space-y-4 py-4 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <Check size={22} />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-bold text-ink">Đã gửi góp ý!</div>
              <p className="text-xs text-muted">
                Cảm ơn bạn đã chia sẻ. Quản trị viên sẽ xem xét sớm nhất.
              </p>
            </div>
            <button
              type="button"
              onClick={handleClose}
              className="w-full rounded-xl bg-brand px-4 py-2 text-sm font-bold text-white transition hover:bg-brand-hover"
            >
              Đóng
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((c) => {
                const active = category === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCategory(c.id)}
                    className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                      active
                        ? "border-brand bg-brand/12 text-brand dark:text-brand-hover"
                        : "border-line bg-bg text-muted hover:text-ink"
                    }`}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>

            <div>
              <textarea
                rows={4}
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Nhập nội dung góp ý hoặc mô tả lỗi bạn gặp..."
                className="w-full resize-none rounded-xl border border-line bg-bg px-3.5 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted focus:border-brand"
                autoFocus
              />
              <div className="mt-1 flex items-center justify-between text-[11px] text-muted">
                <span>Tự động đính kèm trang hiện tại</span>
                <span>{message.trim().length}/2000</span>
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={handleClose}
                disabled={submitting}
                className="rounded-xl border border-line bg-bg px-3.5 py-2 text-xs font-semibold text-muted transition hover:text-ink disabled:opacity-50"
              >
                Huỷ
              </button>
              <button
                type="submit"
                disabled={submitting || message.trim().length < 3}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-bold text-white transition hover:bg-brand-hover disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Đang gửi...
                  </>
                ) : (
                  <>
                    <Send size={13} />
                    Gửi góp ý
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
