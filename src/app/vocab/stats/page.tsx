"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CharacterLoader } from "@/components/CharacterLoader";
import VocabBankSection from "@/components/vocab/VocabBankSection";
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  BookOpenCheck,
  Clock,
  Flame,
  Layers,
  Package,
  Repeat,
  Trophy,
  Volume2,
} from "lucide-react";
import { levelColor, type Word } from "@/lib/mock";
import type { FsrsStage, FsrsStageCounts } from "@/lib/srs";
import { speakWord } from "@/lib/tts";
import {
  getVnTodayKey,
  useStudyHistory,
  useStudySets,
} from "@/lib/study-sets";
import type { AtRiskWord } from "@/app/api/vocab/stats/route";
import { useMe } from "@/lib/use-me";

type StatsPayload = {
  reviewedToday: number;
  dailyReviewLimit: number;
  enrolledCount: number;
  reviewedEverCount: number;
  totalWords: number;
  masteredCount: number;
  stageCounts: FsrsStageCounts;
  leechCount: number;
  dueNowCount: number;
  dueSoonCount: number;
  atRiskWords: AtRiskWord[];
};

const STAGE_META: {
  stage: FsrsStage;
  title: string;
  hint: string;
  barCls: string;
  badgeCls: string;
}[] = [
  {
    stage: "new",
    title: "Thẻ mới (New)",
    hint: "Chưa học lần đầu",
    barCls: "bg-slate-400",
    badgeCls: "bg-slate-500/15 text-slate-700 dark:text-slate-300",
  },
  {
    stage: "learning",
    title: "Đang học / Ôn lại",
    hint: "Bước ngắn 10m hoặc mới quên",
    barCls: "bg-rose-500",
    badgeCls: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  },
  {
    stage: "review",
    title: "Củng cố (Review)",
    hint: "Stability < 21 ngày",
    barCls: "bg-amber-500",
    badgeCls: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  },
  {
    stage: "mastered",
    title: "Thành thạo (Mastered)",
    hint: "Stability ≥ 21 ngày",
    barCls: "bg-emerald-500",
    badgeCls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
];

function formatRelativeDue(iso: string): string {
  const diffMs = new Date(iso).getTime() - Date.now();
  const absHours = Math.round(Math.abs(diffMs) / (60 * 60 * 1000));
  const absDays = Math.round(Math.abs(diffMs) / (24 * 60 * 60 * 1000));

  if (diffMs <= 0) {
    if (absHours < 1) return "Đến hạn ngay";
    if (absHours < 24) return `Quá hạn ${absHours} giờ`;
    return `Quá hạn ${absDays} ngày`;
  }
  if (absHours < 1) return "Còn dưới 1 giờ";
  if (absHours < 24) return `Còn ${absHours} giờ`;
  return `Còn ${absDays} ngày`;
}

let cachedVocabStats: StatsPayload | null = null;

function VocabStatsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab: "stats" | "bank" =
    searchParams.get("tab") === "bank" ? "bank" : "stats";

  const [data, setData] = useState<StatsPayload | null>(() => cachedVocabStats);
  const [loading, setLoading] = useState(() => !cachedVocabStats);
  const [err, setErr] = useState("");
  const [riskFilter, setRiskFilter] = useState<"all" | "overdue" | "due-soon" | "lapsed">("all");
  const [todayKey, setTodayKey] = useState("");
  const { isAdmin } = useMe();

  const studySets = useStudySets();
  const studyHistory = useStudyHistory();

  const loadStats = useCallback(async () => {
    if (!cachedVocabStats) {
      setLoading(true);
    }
    setErr("");
    try {
      const r = await fetch("/api/vocab/stats", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Không tải được thống kê");
      const payload = j as StatsPayload;
      cachedVocabStats = payload;
      setData(payload);
    } catch (e) {
      if (!cachedVocabStats) {
        setErr((e as Error).message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      setTodayKey(getVnTodayKey());
      void loadStats();
    });
    return () => cancelAnimationFrame(id);
  }, [loadStats]);

  const speak = (word: string) => {
    speakWord(word);
  };

  const setStats = useMemo(() => {
    const todayLogs = studyHistory.filter((h) => h.dateKey === todayKey);
    const uniqueAll = new Set(studyHistory.map((h) => h.setId ?? h.title));
    const uniqueToday = new Set(todayLogs.map((h) => h.setId ?? h.title));
    return {
      todaySessions: todayLogs.length,
      todayUniqueSets: uniqueToday.size,
      totalSessions: studyHistory.length,
      uniqueStudiedSets: uniqueAll.size,
    };
  }, [studyHistory, todayKey]);

  const filteredRiskWords = useMemo(() => {
    const list = data?.atRiskWords ?? [];
    if (riskFilter === "all") return list;
    return list.filter((w) => w.risk === riskFilter);
  }, [data, riskFilter]);

  const switchTab = (next: "stats" | "bank") => {
    if (next === activeTab) return;
    router.replace(next === "bank" ? "/vocab/stats?tab=bank" : "/vocab/stats", {
      scroll: false,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/vocab"
            className="mb-1.5 inline-flex items-center gap-1.5 text-xs font-bold text-muted transition hover:text-ink"
          >
            <ArrowLeft size={14} /> Quay lại Thẻ ghi nhớ
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <BarChart3 size={24} className="text-brand-hover" /> Thống kê từ vựng
          </h1>
          <p className="text-sm text-muted">
            {isAdmin
              ? "Theo dõi tiến độ ôn tập FSRS-6 hôm nay, độ bền trí nhớ và quản lý kho từ vựng cá nhân."
              : "Theo dõi tiến độ ôn tập hôm nay, các từ cần chú ý và quản lý kho từ vựng cá nhân."}
          </p>
        </div>

        <Link
          href="/vocab/review"
          className="inline-flex items-center gap-2 rounded-full bg-brand px-5 py-2.5 text-sm font-bold text-white hover:bg-brand-hover hover:text-bg"
        >
          <Repeat size={15} /> Ôn tập ngay
        </Link>
      </div>

      {/* Tabs: Thống kê | Kho từ vựng */}
      <div className="flex items-center gap-5 border-b border-line sm:gap-6">
        <button
          type="button"
          onClick={() => switchTab("stats")}
          className={`relative inline-flex items-center gap-2 pb-3 text-sm font-bold transition ${
            activeTab === "stats" ? "text-brand-hover" : "text-muted hover:text-ink"
          }`}
        >
          <BarChart3 size={16} /> Thống kê
          {activeTab === "stats" && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand-hover" />
          )}
        </button>
        <button
          type="button"
          onClick={() => switchTab("bank")}
          className={`relative inline-flex items-center gap-2 pb-3 text-sm font-bold transition ${
            activeTab === "bank" ? "text-brand-hover" : "text-muted hover:text-ink"
          }`}
        >
          <Package size={16} /> Kho từ vựng
          {data && (
            <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-semibold text-muted">
              {data.totalWords}
            </span>
          )}
          {activeTab === "bank" && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand-hover" />
          )}
        </button>
      </div>

      {activeTab === "bank" ? (
        <VocabBankSection />
      ) : (
        <div className="space-y-8">
          {err && (
            <div className="rounded-2xl bg-rose-500/15 px-4 py-3 text-sm text-rose-700 dark:bg-rose-400/15 dark:text-rose-300">
              Lỗi tải thống kê: {err}
            </div>
          )}

          {loading ? (
            <div className="flex justify-center rounded-2xl bg-card p-8">
              <CharacterLoader mode="reading" indicator="dots" size="md" />
            </div>
          ) : data ? (
            <>
              {/* 4 thẻ KPI tổng quan */}
              <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-2xl border border-line/60 bg-card p-5">
                  <div className="flex items-center justify-between text-xs font-semibold text-muted">
                    <span>Hôm nay ôn lại</span>
                    <Flame size={16} className="text-orange-500" />
                  </div>
                  <div className="mt-2 text-2xl font-bold text-ink">
                    {data.reviewedToday} từ
                  </div>
                  <div className="mt-1 text-xs text-muted">
                    Giới hạn ngày: {data.dailyReviewLimit} từ · Còn {data.dueNowCount} từ đến hạn
                  </div>
                </div>

                <div className="rounded-2xl border border-line/60 bg-card p-5">
                  <div className="flex items-center justify-between text-xs font-semibold text-muted">
                    <span>Học phần đã học</span>
                    <Layers size={16} className="text-brand-hover" />
                  </div>
                  <div className="mt-2 text-2xl font-bold text-brand-hover">
                    {setStats.todayUniqueSets} hôm nay
                  </div>
                  <div className="mt-1 text-xs text-muted">
                    Tổng đã học: {setStats.uniqueStudiedSets}/{studySets.length} học phần ({setStats.totalSessions} lượt)
                  </div>
                </div>

                <div className="rounded-2xl border border-line/60 bg-card p-5">
                  <div className="flex items-center justify-between text-xs font-semibold text-muted">
                    <span>Từ đã học</span>
                    <BookOpenCheck size={16} className="text-sky-500" />
                  </div>
                  <div className="mt-2 text-2xl font-bold text-sky-600 dark:text-sky-300">
                    {data.reviewedEverCount} từ
                  </div>
                  <div className="mt-1 text-xs text-muted">
                    Đang theo dõi: {data.enrolledCount} từ · Kho: {data.totalWords} từ
                  </div>
                </div>

                <div className="rounded-2xl border border-line/60 bg-card p-5">
                  <div className="flex items-center justify-between text-xs font-semibold text-muted">
                    <span>{isAdmin ? "Thành thạo (S ≥ 21d)" : "Từ đã thành thạo"}</span>
                    <Trophy size={16} className="text-emerald-500" />
                  </div>
                  <div className="mt-2 text-2xl font-bold text-emerald-600 dark:text-emerald-300">
                    {data.masteredCount} từ
                  </div>
                  <div className="mt-1 text-xs text-muted">
                    {data.enrolledCount > 0
                      ? `${Math.round((data.masteredCount / data.enrolledCount) * 100)}% số từ đang học`
                      : "Chưa có từ nào trong lộ trình"}
                    {data.leechCount > 0 ? ` · ${data.leechCount} từ hay nhầm` : ""}
                  </div>
                </div>
              </section>

              {/* Phân bố 4 trạng thái FSRS-6 (chỉ Admin xem chi tiết tham số) */}
              {isAdmin && (
                <section className="rounded-3xl border border-line bg-card p-5 sm:p-6">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold">Phân bố trí nhớ FSRS-6</h2>
                      <p className="text-xs text-muted">
                        FSRS tính độ bền trí nhớ (Stability) và xác suất nhớ (Retrievability) để ưu tiên cứu các từ sắp quên nhất.
                      </p>
                    </div>
                    <span className="rounded-full bg-bg px-3 py-1 text-xs font-bold text-muted">
                      Tổng đang theo dõi: {data.enrolledCount} từ
                    </span>
                  </div>

                  <div className="space-y-3">
                    {STAGE_META.map((m) => {
                      const count = data.stageCounts?.[m.stage] ?? 0;
                      const pct =
                        data.enrolledCount > 0
                          ? Math.round((count / data.enrolledCount) * 100)
                          : 0;
                      return (
                        <div key={m.stage} className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2">
                              <span className={`rounded-full px-2.5 py-0.5 font-bold ${m.badgeCls}`}>
                                {m.title}
                              </span>
                              <span className="text-muted">{m.hint}</span>
                            </div>
                            <div className="font-bold text-ink">
                              {count} từ <span className="font-normal text-muted">({pct}%)</span>
                            </div>
                          </div>
                          <div className="h-2.5 overflow-hidden rounded-full bg-bg">
                            <div
                              className={`h-full rounded-full transition-all ${m.barCls}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Danh sách từ sắp quên */}
              <section className="rounded-3xl border border-line bg-card p-5 sm:p-6">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="flex items-center gap-2 text-lg font-bold">
                      <AlertTriangle size={18} className="text-orange-500" /> Từ sắp quên
                    </h2>
                    <p className="text-xs text-muted">
                      {isAdmin
                        ? `Gồm từ đã đến hạn (${data.dueNowCount}), sắp đến hạn trong 48h (${data.dueSoonCount}) hoặc từng quên nhiều lần.`
                        : `Gồm các từ cần ôn (${data.dueNowCount}) và từ bạn dễ quên.`}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ["all", `Tất cả (${data.atRiskWords.length})`],
                        ["overdue", "Đã đến hạn"],
                        ["due-soon", isAdmin ? "Sắp đến hạn (48h)" : "Sắp ôn"],
                        ["lapsed", "Từng quên"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setRiskFilter(key)}
                        className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                          riskFilter === key
                            ? "bg-ink text-bg"
                            : "bg-bg text-muted hover:text-ink"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredRiskWords.length === 0 ? (
                  <div className="rounded-2xl bg-bg p-6 text-center text-sm text-muted">
                    Không có từ nào sắp quên trong nhóm này.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredRiskWords.map((w) => {
                      const stageBadge =
                        STAGE_META.find((m) => m.stage === w.stage) ?? STAGE_META[0];
                      const memberRiskLabel =
                        w.risk === "overdue"
                          ? "Cần ôn ngay"
                          : w.risk === "due-soon"
                            ? "Sắp ôn"
                            : "Cần chú ý";
                      return (
                        <div
                          key={w.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line/60 bg-bg/60 px-4 py-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-ink">{w.word}</span>
                              <button
                                type="button"
                                title="Nghe phát âm"
                                onClick={() => speak(w.word)}
                                className="rounded-full p-1 text-muted hover:bg-card hover:text-ink"
                              >
                                <Volume2 size={14} />
                              </button>
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${levelColor[w.level as Word["level"]] ?? ""}`}>
                                {w.level}
                              </span>
                              {isAdmin && (
                                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${stageBadge.badgeCls}`}>
                                  S={w.stability.toFixed(1)}d · R={Math.round(w.retrievability * 100)}%
                                </span>
                              )}
                              {w.is_leech && (
                                <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                                  Hay nhầm (Leech)
                                </span>
                              )}
                              {w.lapses > 0 && (
                                <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                                  Quên {w.lapses} lần
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 truncate text-xs text-muted">{w.vi}</div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                                w.risk === "overdue"
                                  ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                                  : w.risk === "due-soon"
                                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                    : "bg-card text-muted"
                              }`}
                            >
                              <Clock size={11} />{" "}
                              {isAdmin ? formatRelativeDue(w.next_review_at) : memberRiskLabel}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Lịch sử học học phần gần đây */}
              {studyHistory.length > 0 && (
                <section className="rounded-3xl border border-line bg-card p-5 sm:p-6">
                  <h2 className="mb-3 text-lg font-bold">Lịch sử học học phần gần đây</h2>
                  <div className="space-y-2">
                    {studyHistory.slice(0, 10).map((h) => (
                      <div
                        key={h.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-bg/60 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="font-bold text-ink">{h.title}</span>
                          <span className="ml-2 text-muted">{h.wordCount} thẻ</span>
                        </div>
                        <span className="text-muted">
                          {h.dateKey === todayKey ? "Hôm nay" : h.dateKey}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default function VocabStatsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <CharacterLoader mode="reading" indicator="dots" size="md" />
        </div>
      }
    >
      <VocabStatsInner />
    </Suspense>
  );
}
