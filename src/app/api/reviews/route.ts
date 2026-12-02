import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/supabase-server";
import type { supabaseAdmin } from "@/lib/supabase";
import { countUserWords, linkWordsToUser } from "@/lib/user-words";
import type { Word } from "@/lib/mock";
import {
  buildFsrsReviewQueue,
  clampUserSettings,
  computeFsrsReview,
  computeNextReviewAt,
  createEmptyFsrsStageCounts,
  DEFAULT_USER_SETTINGS,
  filterEnrollCandidatesByNormalizedLemma,
  getCardFsrsStage,
  getVnLogicalDayBounds,
  normalizeFsrsRating,
  normalizeSrsPriority,
  normalizeSrsWord,
  Rating,
  REVIEW_DOWNGRADE_REASONS,
  splitExampleSentences,
  SRS_SOURCE_PRIORITY,
  State,
  type FsrsQueueCardInput,
  type FsrsStageCounts,
  type Grade,
  type ReviewDowngradeReason,
  type UserSettings,
} from "@/lib/srs";

export type ReviewWord = Word & {
  review_id?: number;
  state: number;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  reps: number;
  lapses: number;
  last_review: string | null;
  next_review_at: string;
  is_leech: boolean;
  priority?: number;
  retrievability: number;
  examples?: string[];
  synonyms?: string[];
};

const LEGACY_LEITNER_DAYS = [1, 1, 3, 7, 14, 30] as const;

function toLegacyDbLevel(scheduledDays: number, state: State | number): number {
  if (state === State.Learning || state === State.Relearning || scheduledDays < 3) return 1;
  if (scheduledDays < 7) return 2;
  if (scheduledDays < 14) return 3;
  if (scheduledDays < 30) return 4;
  return 5;
}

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

function isMissingFsrsSchemaError(err: { message?: string } | null | undefined): boolean {
  const msg = (err?.message ?? "").toLowerCase();
  return (
    (msg.includes("does not exist") || msg.includes("schema cache") || msg.includes("could not find")) &&
    (msg.includes("state") ||
      msg.includes("stability") ||
      msg.includes("difficulty") ||
      msg.includes("scheduled_days") ||
      msg.includes("is_leech") ||
      msg.includes("review_logs") ||
      msg.includes("last_review"))
  );
}

function isMissingPrioritySchemaError(err: { message?: string } | null | undefined): boolean {
  const msg = (err?.message ?? "").toLowerCase();
  return (
    (msg.includes("does not exist") || msg.includes("schema cache") || msg.includes("could not find")) &&
    (msg.includes("priority") || msg.includes("created_at"))
  );
}

function isMissingReviewLogTelemetryError(err: { message?: string } | null | undefined): boolean {
  const msg = (err?.message ?? "").toLowerCase();
  return (
    (msg.includes("does not exist") || msg.includes("schema cache") || msg.includes("could not find")) &&
    (msg.includes("rating_raw") ||
      msg.includes("rating_final") ||
      msg.includes("downgrade_reason") ||
      msg.includes("char_count"))
  );
}

const VALID_DOWNGRADE_REASON_SET = new Set<string>(REVIEW_DOWNGRADE_REASONS);

function resolveRatingFromBody(body: {
  rating?: unknown;
  grade?: unknown;
  isCorrect?: unknown;
}): Grade | null {
  if (typeof body.rating === "number" && [1, 2, 3, 4].includes(body.rating)) {
    return normalizeFsrsRating(body.rating);
  }
  if (typeof body.grade === "string") {
    const g = body.grade.toLowerCase();
    if (g === "again") return Rating.Again;
    if (g === "hard") return Rating.Hard;
    if (g === "good") return Rating.Good;
    if (g === "easy") return Rating.Easy;
  }
  if (typeof body.isCorrect === "boolean") {
    return body.isCorrect ? Rating.Good : Rating.Again;
  }
  return null;
}

function buildFallbackCardFromLegacy(
  existing: Record<string, unknown> | null,
  wordId: number
) {
  if (!existing) return { cardId: wordId, state: State.New };
  const rawLv = Math.min(5, Math.max(1, Math.round(Number(existing.level ?? 1) || 1)));
  const lastReviewed = existing.last_reviewed_at as string | null | undefined;
  if (!lastReviewed) {
    return { cardId: wordId, state: State.New };
  }
  const approxDays = LEGACY_LEITNER_DAYS[rawLv];
  return {
    cardId: wordId,
    state: State.Review,
    stability: approxDays,
    difficulty: 5.0,
    scheduled_days: approxDays,
    reps: rawLv,
    lapses: Number(existing.lapses ?? 0),
    last_review: lastReviewed,
    next_review_at: (existing.next_review_at as string | null | undefined) ?? null,
    is_leech: false,
  };
}

type RawJoinedWord = {
  id: number;
  lemma: string;
  ipa: string | null;
  pos: string | null;
  meaning_vi: string | null;
  definition_en: string | null;
  example: string | null;
  cefr_level: string | null;
  topic: string | null;
  is_awl: boolean;
  synonyms?: string[] | null;
};

type QueueJoinedItem = FsrsQueueCardInput & {
  review_id: number;
  wordData: RawJoinedWord;
  last_review_iso: string | null;
  next_review_iso: string;
};

// Lấy danh sách từ đến hạn ôn tập theo bộ điều phối 3 tầng FSRS-6
export async function GET(req: Request) {
  try {
    const auth = await requireAuth();
    if (auth.errorResponse) return auth.errorResponse;
    const { ctx } = auth;
    const db = ctx.db;
    const userId = ctx.user.id;

    const url = new URL(req.url);
    if (url.searchParams.get("scope") === "enrolled") {
      const enrolledWordIds: number[] = [];
      const enrolledLemmas = new Set<string>();
      const CHUNK = 1000;
      for (let from = 0; from < 50000; from += CHUNK) {
        const { data, error } = await db
          .from("reviews")
          .select("word_id,words(lemma)")
          .eq("user_id", userId)
          .order("id", { ascending: true })
          .range(from, from + CHUNK - 1);
        if (error) throw new Error(error.message);
        const batch = (data ?? []) as Array<{
          word_id: number | string;
          words?: { lemma?: string | null } | Array<{ lemma?: string | null }> | null;
        }>;
        for (const r of batch) {
          const wid = Number(r.word_id);
          if (Number.isFinite(wid) && wid > 0) enrolledWordIds.push(wid);
          const wObj = Array.isArray(r.words) ? r.words[0] : r.words;
          if (wObj?.lemma) {
            const norm = normalizeSrsWord(String(wObj.lemma));
            if (norm) enrolledLemmas.add(norm);
          }
        }
        if (batch.length < CHUNK) break;
      }
      return NextResponse.json({
        enrolledWordIds,
        enrolledLemmas: Array.from(enrolledLemmas),
      });
    }

    const extraNew =
      url.searchParams.get("extraNew") === "1" ||
      url.searchParams.get("extraNew") === "true";

    const now = new Date();
    const { startIso } = getVnLogicalDayBounds(now);

    const selectWithPriority =
      "id,word_id,state,stability,difficulty,elapsed_days,scheduled_days,reps,lapses,last_review,next_review_at,is_leech,priority,created_at,last_reviewed_at,words!inner(id,lemma,ipa,pos,meaning_vi,definition_en,example,cefr_level,topic,is_awl,synonyms,status)";
    const selectWithoutPriority =
      "id,word_id,state,stability,difficulty,elapsed_days,scheduled_days,reps,lapses,last_review,next_review_at,is_leech,last_reviewed_at,words!inner(id,lemma,ipa,pos,meaning_vi,definition_en,example,cefr_level,topic,is_awl,synonyms,status)";

    const loadReviews = async () => {
      const first = await db
        .from("reviews")
        .select(selectWithPriority)
        .eq("user_id", userId)
        .eq("words.status", "approved")
        .order("priority", { ascending: false })
        .order("created_at", { ascending: true })
        .limit(3000);
      if (first.error && isMissingPrioritySchemaError(first.error)) {
        return db
          .from("reviews")
          .select(selectWithoutPriority)
          .eq("user_id", userId)
          .eq("words.status", "approved")
          .limit(3000);
      }
      return first;
    };

    const [settings, reviewsRes, totalPersonalWords, logsTodayRes] = await Promise.all([
      loadUserSettings(db, userId),
      loadReviews(),
      countUserWords(db, userId),
      db
        .from("review_logs")
        .select("review_id")
        .eq("user_id", userId)
        .gte("reviewed_at", startIso),
    ]);

    if (reviewsRes.error) throw new Error(reviewsRes.error.message);

    const rows = (reviewsRes.data ?? []) as Array<Record<string, unknown>>;

    const logsTodayCountByReviewId = new Map<number, number>();
    if (!logsTodayRes.error && logsTodayRes.data) {
      for (const log of logsTodayRes.data as Array<{ review_id?: number | string }>) {
        const rid = Number(log.review_id);
        if (Number.isFinite(rid) && rid > 0) {
          logsTodayCountByReviewId.set(rid, (logsTodayCountByReviewId.get(rid) ?? 0) + 1);
        }
      }
    }

    const stageCounts: FsrsStageCounts = createEmptyFsrsStageCounts();
    let leechCount = 0;
    let fallbackReviewedToday = 0;
    let fallbackNewStudiedToday = 0;
    let newStudiedToday = 0;

    const queueCandidates: QueueJoinedItem[] = [];

    for (const row of rows) {
      const rawWords = row.words as RawJoinedWord | RawJoinedWord[];
      const w = Array.isArray(rawWords) ? rawWords[0] : rawWords;
      if (!w) continue;

      const reviewId = Number(row.id ?? 0);
      const state = Number(row.state ?? State.New);
      const stability = Number(row.stability ?? 0);
      const difficulty = Number(row.difficulty ?? 0);
      const elapsedDays = Number(row.elapsed_days ?? 0);
      const scheduledDays = Number(row.scheduled_days ?? 0);
      const reps = Number(row.reps ?? 0);
      const lapses = Number(row.lapses ?? 0);
      const lastReviewIso =
        (row.last_review as string | null | undefined) ??
        (row.last_reviewed_at as string | null | undefined) ??
        null;
      const nextReviewIso = row.next_review_at as string;
      const isLeech = Boolean(row.is_leech);
      const priority = normalizeSrsPriority(row.priority, SRS_SOURCE_PRIORITY.AGENT);
      const createdAtIso = (row.created_at as string | null | undefined) ?? nextReviewIso;

      const cardInput: QueueJoinedItem = {
        id: w.id,
        cardId: w.id,
        review_id: reviewId,
        state,
        stability,
        difficulty,
        elapsed_days: elapsedDays,
        scheduled_days: scheduledDays,
        reps,
        lapses,
        last_review: lastReviewIso,
        next_review_at: nextReviewIso,
        is_leech: isLeech,
        priority,
        created_at: createdAtIso,
        wordData: w,
        last_review_iso: lastReviewIso,
        next_review_iso: nextReviewIso,
      };

      const stage = getCardFsrsStage(cardInput);
      stageCounts[stage] += 1;
      if (isLeech) leechCount += 1;

      const todayLogsForCard = logsTodayCountByReviewId.get(reviewId) ?? 0;
      if (todayLogsForCard > 0 && reps <= todayLogsForCard) {
        newStudiedToday += 1;
      }

      if (lastReviewIso && lastReviewIso >= startIso) {
        fallbackReviewedToday += 1;
        if (reps <= 1) fallbackNewStudiedToday += 1;
      }

      queueCandidates.push(cardInput);
    }

    const useLogsStats = !logsTodayRes.error;
    const reviewedToday = useLogsStats ? logsTodayCountByReviewId.size : fallbackReviewedToday;
    if (!useLogsStats) {
      newStudiedToday = fallbackNewStudiedToday;
    }

    const built = buildFsrsReviewQueue(queueCandidates, {
      now,
      settings,
      newStudiedToday,
      extraNew,
    });

    if (extraNew && built.extraNewError) {
      return NextResponse.json({ error: built.extraNewError }, { status: 400 });
    }

    const dailyLimitRemaining = Math.max(0, settings.daily_review_limit - reviewedToday);
    const effectiveCap = extraNew
      ? built.queue.length
      : Math.max(built.tier1Count, dailyLimitRemaining);
    const totalOverdueCount = built.queue.length;
    const dueCount = Math.min(totalOverdueCount, effectiveCap);
    const sessionLimit = extraNew
      ? dueCount
      : Math.min(settings.session_size, effectiveCap);

    const words: ReviewWord[] = built.queue.slice(0, sessionLimit).map(({ card, retrievability }) => {
      const w = card.wordData;
      const rawExample = w.example ?? "";
      return {
        id: w.id,
        review_id: card.review_id,
        word: w.lemma,
        ipa: w.ipa ?? "",
        pos: w.pos ?? "",
        vi: w.meaning_vi ?? "",
        en: w.definition_en ?? "",
        example: rawExample,
        examples: splitExampleSentences(rawExample),
        level: (w.cefr_level ?? "B2") as Word["level"],
        topic: w.topic ?? "Other",
        awl: Boolean(w.is_awl),
        synonyms: Array.isArray(w.synonyms) ? w.synonyms : [],
        state: Number(card.state ?? State.New),
        stability: Number(card.stability ?? 0),
        difficulty: Number(card.difficulty ?? 0),
        elapsed_days: Number(card.elapsed_days ?? 0),
        scheduled_days: Number(card.scheduled_days ?? 0),
        reps: Number(card.reps ?? 0),
        lapses: Number(card.lapses ?? 0),
        last_review: card.last_review_iso,
        next_review_at: card.next_review_iso,
        is_leech: Boolean(card.is_leech),
        priority: normalizeSrsPriority(card.priority, SRS_SOURCE_PRIORITY.AGENT),
        retrievability,
      };
    });

    return NextResponse.json({
      dueCount,
      dueReviewCount: built.dueReviewCount,
      tier1Count: built.tier1Count,
      tier2Count: built.tier2Count,
      tier3Count: built.tier3Count,
      newAvailableCount: built.newAvailableCount,
      allowedNew: built.allowedNew,
      newStudiedToday,
      newCardsPaused: built.newCardsPaused,
      canLearnExtraNew: built.canLearnExtraNew,
      totalOverdueCount,
      reviewedToday,
      dailyReviewLimit: settings.daily_review_limit,
      dailyNewLimit: settings.daily_new_limit,
      dailyLimitRemaining,
      enrolledCount: rows.length,
      totalWords: totalPersonalWords,
      masteredCount: stageCounts.mastered,
      fsrsStageCounts: stageCounts,
      leechCount,
      settings,
      words,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

// Chuyển từ vào hàng chờ ôn tập FSRS (trạng thái New = 0, phanh tải xử lý động ở Tầng 3)
export async function PUT(req: Request) {
  try {
    const auth = await requireAuth();
    if (auth.errorResponse) return auth.errorResponse;
    const { ctx } = auth;
    const db = ctx.db;
    const userId = ctx.user.id;

    const body = (await req.json().catch(() => ({}))) as {
      wordIds?: number[];
      priority?: number;
    };
    const ids = Array.from(
      new Set((body.wordIds ?? []).map(Number).filter((n) => Number.isFinite(n) && n > 0))
    );
    if (ids.length === 0) {
      return NextResponse.json({ error: "Chưa có từ nào để chuyển" }, { status: 400 });
    }

    const priority = normalizeSrsPriority(body.priority, SRS_SOURCE_PRIORITY.AGENT);
    const nowIso = new Date().toISOString();

    // Tải toàn bộ từ đã có trong reviews của user (kèm lemma) để chống trùng theo trim().toLowerCase()
    const existingWordIds = new Set<number>();
    const existingLemmas: string[] = [];
    const CHUNK = 1000;
    for (let from = 0; from < 50000; from += CHUNK) {
      const { data: existingRows, error: exErr } = await db
        .from("reviews")
        .select("word_id,words(lemma)")
        .eq("user_id", userId)
        .order("id", { ascending: true })
        .range(from, from + CHUNK - 1);
      if (exErr) throw new Error(exErr.message);

      const batch = (existingRows ?? []) as Array<{
        word_id?: number | string | null;
        words?: { lemma?: string | null } | Array<{ lemma?: string | null }> | null;
      }>;
      for (const r of batch) {
        const wid = Number(r.word_id);
        if (Number.isFinite(wid) && wid > 0) existingWordIds.add(wid);
        const wObj = Array.isArray(r.words) ? r.words[0] : r.words;
        if (wObj?.lemma) existingLemmas.push(String(wObj.lemma));
      }
      if (batch.length < CHUNK) break;
    }

    const lemmaById = new Map<number, string>();
    for (let i = 0; i < ids.length; i += 500) {
      const { data: wordRows, error: wErr } = await db
        .from("words")
        .select("id,lemma")
        .in("id", ids.slice(i, i + 500));
      if (wErr) throw new Error(wErr.message);
      for (const r of wordRows ?? []) {
        const wid = Number(r.id);
        if (Number.isFinite(wid) && wid > 0 && r.lemma) {
          lemmaById.set(wid, String(r.lemma));
        }
      }
    }

    const { acceptedIds: newIds, skippedDuplicateIds } =
      filterEnrollCandidatesByNormalizedLemma(
        ids.map((id) => ({ id, lemma: lemmaById.get(id) ?? "" })),
        existingWordIds,
        existingLemmas
      );

    // Vẫn đồng bộ user_words cho các id không bị trùng lemma khác word_id
    const dupByLemmaOnly = new Set(
      skippedDuplicateIds.filter((id) => !existingWordIds.has(id))
    );
    const idsToLink = ids.filter((id) => !dupByLemmaOnly.has(id));
    if (idsToLink.length > 0) {
      await linkWordsToUser(db, userId, idsToLink, "review");
    }

    if (newIds.length === 0) {
      return NextResponse.json({
        ok: true,
        enrolled: 0,
        deferred: 0,
        skippedDuplicates: skippedDuplicateIds.length,
        totalRequested: ids.length,
      });
    }

    const buildInsertRows = (includePriority: boolean) =>
      newIds.map((word_id) => ({
        user_id: userId,
        word_id,
        level: 1,
        state: State.New,
        stability: 0,
        difficulty: 0,
        elapsed_days: 0,
        scheduled_days: 0,
        reps: 0,
        lapses: 0,
        is_leech: false,
        next_review_at: nowIso,
        level5_streak: 0,
        ...(includePriority ? { priority } : {}),
      }));

    let enrolled = 0;
    let includePriority = true;
    for (let i = 0; i < newIds.length; i += 500) {
      let chunk = buildInsertRows(includePriority).slice(i, i + 500);
      let { data, error } = await db
        .from("reviews")
        .upsert(chunk, { onConflict: "user_id,word_id", ignoreDuplicates: true })
        .select("word_id");

      if (error && includePriority && isMissingPrioritySchemaError(error)) {
        includePriority = false;
        chunk = buildInsertRows(false).slice(i, i + 500);
        const retry = await db
          .from("reviews")
          .upsert(chunk, { onConflict: "user_id,word_id", ignoreDuplicates: true })
          .select("word_id");
        data = retry.data;
        error = retry.error;
      }

      if (error) throw new Error(error.message);
      enrolled += data?.length ?? 0;
    }

    return NextResponse.json({
      ok: true,
      enrolled,
      deferred: 0,
      skippedDuplicates: skippedDuplicateIds.length,
      totalRequested: ids.length,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

// Xoá toàn bộ danh sách từ cần ôn tập ngắt quãng của riêng user hiện tại
export async function DELETE() {
  try {
    const auth = await requireAuth();
    if (auth.errorResponse) return auth.errorResponse;
    const { ctx } = auth;

    const { error } = await ctx.db.from("reviews").delete().eq("user_id", ctx.user.id);
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

// Cập nhật lịch ôn tập ngắt quãng theo FSRS-6 & lưu lịch sử vào review_logs
export async function POST(req: Request) {
  try {
    const auth = await requireAuth();
    if (auth.errorResponse) return auth.errorResponse;
    const { ctx } = auth;
    const db = ctx.db;
    const userId = ctx.user.id;

    const body = (await req.json()) as {
      wordId?: number;
      rating?: number;
      ratingRaw?: number | null;
      ratingFinal?: number | null;
      downgradeReason?: string | null;
      charCount?: number | null;
      isCorrect?: boolean;
      isRetryInSession?: boolean;
      grade?: string;
      mode?: string;
      direction?: string;
      usedHint?: boolean;
      responseMs?: number | null;
    };

    const wordId = Number(body.wordId);
    const rating = resolveRatingFromBody(body);

    if (!Number.isFinite(wordId) || wordId <= 0 || rating === null) {
      return NextResponse.json({ error: "Dữ liệu không hợp lệ" }, { status: 400 });
    }

    const mode: "type" | "choice" = body.mode === "choice" ? "choice" : "type";
    const direction: "L2_TO_L1" | "L1_TO_L2" =
      body.direction === "L1_TO_L2" ? "L1_TO_L2" : "L2_TO_L1";
    const usedHint = Boolean(body.usedHint);
    const responseMs =
      typeof body.responseMs === "number" && Number.isFinite(body.responseMs) && body.responseMs >= 0
        ? Math.round(body.responseMs)
        : null;
    const ratingFinal: Grade = rating;
    const ratingRaw: Grade | null =
      typeof body.ratingRaw === "number" && [1, 2, 3, 4].includes(body.ratingRaw)
        ? normalizeFsrsRating(body.ratingRaw)
        : null;
    const downgradeReason: ReviewDowngradeReason | null =
      typeof body.downgradeReason === "string" && VALID_DOWNGRADE_REASON_SET.has(body.downgradeReason)
        ? (body.downgradeReason as ReviewDowngradeReason)
        : null;
    const charCount: number | null =
      typeof body.charCount === "number" && Number.isFinite(body.charCount) && body.charCount >= 0
        ? Math.round(body.charCount)
        : null;

    let existing: Record<string, unknown> | null = null;
    let hasFsrsColumns = true;

    const exRes = await db
      .from("reviews")
      .select(
        "id,state,stability,difficulty,elapsed_days,scheduled_days,reps,lapses,last_review,next_review_at,is_leech,level,level5_streak,last_reviewed_at"
      )
      .eq("user_id", userId)
      .eq("word_id", wordId)
      .maybeSingle();

    if (exRes.error && isMissingFsrsSchemaError(exRes.error)) {
      hasFsrsColumns = false;
      const fbEx = await db
        .from("reviews")
        .select("id,level,level5_streak,lapses,next_review_at,last_reviewed_at")
        .eq("user_id", userId)
        .eq("word_id", wordId)
        .maybeSingle();
      if (fbEx.error) throw new Error(fbEx.error.message);
      existing = (fbEx.data as Record<string, unknown> | null) ?? null;
    } else if (exRes.error) {
      throw new Error(exRes.error.message);
    } else {
      existing = (exRes.data as Record<string, unknown> | null) ?? null;
    }

    const now = new Date();
    const nowIso = now.toISOString();

    const cardInput = hasFsrsColumns
      ? existing
        ? {
            cardId: wordId,
            state: existing.state as number | null | undefined,
            stability: existing.stability as number | null | undefined,
            difficulty: existing.difficulty as number | null | undefined,
            elapsed_days: existing.elapsed_days as number | null | undefined,
            scheduled_days: existing.scheduled_days as number | null | undefined,
            reps: existing.reps as number | null | undefined,
            lapses: existing.lapses as number | null | undefined,
            last_review:
              (existing.last_review as string | null | undefined) ??
              (existing.last_reviewed_at as string | null | undefined),
            next_review_at: existing.next_review_at as string | null | undefined,
            is_leech: existing.is_leech as boolean | null | undefined,
          }
        : { cardId: wordId, state: State.New }
      : buildFallbackCardFromLegacy(existing, wordId);

    const computed = computeFsrsReview(cardInput, rating, now);
    const nextReviewAtIso = computed.nextReviewAt.toISOString();
    const legacyLevel = toLegacyDbLevel(computed.scheduledDays, computed.card.state);
    const prevStreak = Number(existing?.level5_streak ?? 0);
    const level5Streak = legacyLevel === 5 ? prevStreak + 1 : 0;

    const legacyPayload = {
      user_id: userId,
      word_id: wordId,
      level: legacyLevel,
      next_review_at: nextReviewAtIso,
      level5_streak: level5Streak,
      lapses: computed.card.lapses,
      last_reviewed_at: nowIso,
    };

    const fsrsPayload = {
      ...legacyPayload,
      state: computed.card.state,
      stability: computed.card.stability,
      difficulty: computed.card.difficulty,
      elapsed_days: computed.elapsedDays,
      scheduled_days: computed.scheduledDays,
      reps: computed.card.reps,
      last_review: nowIso,
      is_leech: computed.isLeech,
    };

    let reviewId: number | null =
      existing?.id != null ? Number(existing.id) : null;

    if (hasFsrsColumns) {
      const upRes = await db
        .from("reviews")
        .upsert(fsrsPayload, { onConflict: "user_id,word_id" })
        .select("id")
        .single();

      if (upRes.error) {
        if (isMissingFsrsSchemaError(upRes.error)) {
          hasFsrsColumns = false;
          const fbUp = await db
            .from("reviews")
            .upsert(legacyPayload, { onConflict: "user_id,word_id" })
            .select("id")
            .single();
          if (fbUp.error) throw new Error(fbUp.error.message);
          reviewId = fbUp.data?.id != null ? Number(fbUp.data.id) : reviewId;
        } else {
          throw new Error(upRes.error.message);
        }
      } else {
        reviewId = upRes.data?.id != null ? Number(upRes.data.id) : reviewId;
      }
    } else {
      const fbUp = await db
        .from("reviews")
        .upsert(legacyPayload, { onConflict: "user_id,word_id" })
        .select("id")
        .single();
      if (fbUp.error) throw new Error(fbUp.error.message);
      reviewId = fbUp.data?.id != null ? Number(fbUp.data.id) : reviewId;
    }

    if (hasFsrsColumns && reviewId) {
      const baseLogRow = {
        user_id: userId,
        review_id: reviewId,
        rating,
        mode,
        direction,
        used_hint: usedHint,
        response_ms: responseMs,
        elapsed_days: computed.elapsedDays,
        scheduled_days: computed.scheduledDays,
        reviewed_at: nowIso,
      };
      let logRes = await db.from("review_logs").insert({
        ...baseLogRow,
        rating_raw: ratingRaw,
        rating_final: ratingFinal,
        downgrade_reason: downgradeReason,
        char_count: charCount,
      });
      if (logRes.error && isMissingReviewLogTelemetryError(logRes.error)) {
        logRes = await db.from("review_logs").insert(baseLogRow);
      }
      if (logRes.error && !isMissingFsrsSchemaError(logRes.error)) {
        throw new Error(logRes.error.message);
      }
    }

    return NextResponse.json({
      ok: true,
      review_id: reviewId,
      rating,
      state: computed.card.state,
      stability: computed.card.stability,
      difficulty: computed.card.difficulty,
      elapsed_days: computed.elapsedDays,
      scheduled_days: computed.scheduledDays,
      reps: computed.card.reps,
      lapses: computed.card.lapses,
      last_review: nowIso,
      is_leech: computed.isLeech,
      next_review_at: nextReviewAtIso,
      label: computed.label,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

// Tạm ẩn (snooze) thẻ đỉa (leech) hoặc cập nhật câu ví dụ (nếu là Admin)
export async function PATCH(req: Request) {
  try {
    const auth = await requireAuth();
    if (auth.errorResponse) return auth.errorResponse;
    const { ctx } = auth;
    const db = ctx.db;
    const userId = ctx.user.id;

    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      wordId?: number;
      days?: number;
      example?: string;
    };

    const wordId = Number(body.wordId);
    if (!Number.isFinite(wordId) || wordId <= 0) {
      return NextResponse.json({ error: "wordId không hợp lệ" }, { status: 400 });
    }

    if (body.action === "snooze") {
      const days = Math.min(90, Math.max(1, Math.round(Number(body.days ?? 14) || 14)));
      const now = new Date();
      const snoozedUntil = computeNextReviewAt(now, days, now);
      const { error } = await db
        .from("reviews")
        .update({ next_review_at: snoozedUntil.toISOString() })
        .eq("user_id", userId)
        .eq("word_id", wordId);

      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true, next_review_at: snoozedUntil.toISOString(), days });
    }

    if (body.action === "update_example") {
      if (!ctx.isAdmin) {
        return NextResponse.json({ error: "Chỉ quản trị viên mới sửa được ví dụ gốc" }, { status: 403 });
      }
      const nextExample = String(body.example ?? "").trim();
      const { error } = await db
        .from("words")
        .update({ example: nextExample })
        .eq("id", wordId);
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true, example: nextExample });
    }

    return NextResponse.json({ error: "Hành động không hỗ trợ" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
