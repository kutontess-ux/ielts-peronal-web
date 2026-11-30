import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/supabase-server";
import type { supabaseAdmin } from "@/lib/supabase";
import { countUserWords } from "@/lib/user-words";
import type { Word } from "@/lib/mock";
import {
  clampUserSettings,
  createEmptyFsrsStageCounts,
  DEFAULT_USER_SETTINGS,
  getCardFsrsStage,
  getCardRetrievability,
  getVnLogicalDayBounds,
  State,
  type FsrsStage,
  type FsrsStageCounts,
  type UserSettings,
} from "@/lib/srs";

const DAY_MS = 86400 * 1000;
const SOON_WINDOW_MS = 48 * 60 * 60 * 1000;

async function loadUserSettings(
  db: ReturnType<typeof supabaseAdmin>,
  userId: string
): Promise<UserSettings> {
  const { data, error } = await db
    .from("user_settings")
    .select("daily_review_limit,daily_new_limit,session_size")
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !data) return DEFAULT_USER_SETTINGS;
  return clampUserSettings(data, DEFAULT_USER_SETTINGS);
}

export type AtRiskWord = {
  id: number;
  word: string;
  ipa: string;
  pos: string;
  vi: string;
  level: Word["level"];
  stage: FsrsStage;
  state: number;
  stability: number;
  difficulty: number;
  retrievability: number;
  reps: number;
  lapses: number;
  is_leech: boolean;
  next_review_at: string;
  last_reviewed_at: string | null;
  risk: "overdue" | "due-soon" | "lapsed";
};

export async function GET() {
  try {
    const auth = await requireAuth();
    if (auth.errorResponse) return auth.errorResponse;
    const { ctx } = auth;
    const db = ctx.db;
    const userId = ctx.user.id;

    const now = new Date();
    const nowMs = now.getTime();
    const soonMs = nowMs + SOON_WINDOW_MS;
    const { startIso } = getVnLogicalDayBounds(now);

    const [settings, totalPersonalWords, reviewedTodayLogsRes, reviewsRes] =
      await Promise.all([
        loadUserSettings(db, userId),
        countUserWords(db, userId),
        db
          .from("review_logs")
          .select("review_id")
          .eq("user_id", userId)
          .gte("reviewed_at", startIso),
        db
          .from("reviews")
          .select(
            "word_id,state,stability,difficulty,scheduled_days,reps,lapses,last_review,next_review_at,is_leech,last_reviewed_at,words!inner(id,lemma,ipa,pos,meaning_vi,cefr_level,status)"
          )
          .eq("user_id", userId)
          .eq("words.status", "approved")
          .limit(3000),
      ]);

    if (reviewsRes.error) throw new Error(reviewsRes.error.message);

    const rows = reviewsRes.data ?? [];
    const stageCounts: FsrsStageCounts = createEmptyFsrsStageCounts();

    let reviewedEverCount = 0;
    let dueNowCount = 0;
    let dueSoonCount = 0;
    let leechCount = 0;
    let fallbackReviewedToday = 0;
    const atRiskCandidates: { item: AtRiskWord; score: number; nextMs: number }[] = [];

    for (const row of rows) {
      const state = Number(row.state ?? State.New);
      const stability = Number(row.stability ?? 0);
      const difficulty = Number(row.difficulty ?? 0);
      const reps = Number(row.reps ?? 0);
      const lapses = Number(row.lapses ?? 0);
      const isLeech = Boolean(row.is_leech);
      const lastReviewIso =
        (row.last_review as string | null | undefined) ??
        (row.last_reviewed_at as string | null | undefined) ??
        null;

      const stage = getCardFsrsStage({
        state,
        stability,
        reps,
      });
      stageCounts[stage] += 1;
      if (isLeech) leechCount += 1;

      if (lastReviewIso) {
        reviewedEverCount += 1;
        if (lastReviewIso >= startIso) {
          fallbackReviewedToday += 1;
        }
      }

      const nextMs = new Date(row.next_review_at as string).getTime();
      const isOverdue = nextMs <= nowMs;
      const isDueSoon = !isOverdue && nextMs <= soonMs;

      if (isOverdue) dueNowCount += 1;
      else if (isDueSoon) dueSoonCount += 1;

      if (isOverdue || isDueSoon || lapses > 0 || isLeech) {
        const w = Array.isArray(row.words) ? row.words[0] : row.words;
        if (!w) continue;
        const retrievability = getCardRetrievability(
          { state, stability, difficulty, last_review: lastReviewIso },
          now
        );
        const risk: AtRiskWord["risk"] = isOverdue
          ? "overdue"
          : isDueSoon
            ? "due-soon"
            : "lapsed";
        const score =
          (isOverdue ? 3000 : isDueSoon ? 2000 : 1000) +
          (isLeech ? 500 : 0) +
          lapses * 100 +
          Math.round((1 - retrievability) * 100);

        atRiskCandidates.push({
          score,
          nextMs,
          item: {
            id: w.id,
            word: w.lemma,
            ipa: w.ipa ?? "",
            pos: w.pos ?? "",
            vi: w.meaning_vi ?? "",
            level: (w.cefr_level ?? "B2") as Word["level"],
            stage,
            state,
            stability,
            difficulty,
            retrievability,
            reps,
            lapses,
            is_leech: isLeech,
            next_review_at: row.next_review_at as string,
            last_reviewed_at: lastReviewIso,
            risk,
          },
        });
      }
    }

    const reviewedToday =
      !reviewedTodayLogsRes.error && reviewedTodayLogsRes.data
        ? new Set(
            (reviewedTodayLogsRes.data as Array<{ review_id?: number | string }>).map((x) =>
              Number(x.review_id)
            )
          ).size
        : fallbackReviewedToday;

    atRiskCandidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.nextMs - b.nextMs;
    });

    return NextResponse.json({
      reviewedToday,
      dailyReviewLimit: settings.daily_review_limit,
      enrolledCount: rows.length,
      reviewedEverCount,
      totalWords: totalPersonalWords,
      masteredCount: stageCounts.mastered,
      stageCounts,
      leechCount,
      dueNowCount,
      dueSoonCount,
      atRiskWords: atRiskCandidates.slice(0, 40).map((c) => c.item),
      dayWindowHours: Math.round(DAY_MS / (60 * 60 * 1000)),
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
