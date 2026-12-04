import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/supabase-server";
import {
  BOOK_STAGE_PASS_SCORE,
  type BookStageMode,
  type BookStageProgressRecord,
  type BookStageStatus,
} from "@/lib/book-stages";

type StageProgressRow = {
  stage_id: string;
  book_id: string;
  status: string;
  best_score: number | null;
  last_score: number | null;
  last_mode: string | null;
  learned_word_ids: Array<number | string> | null;
  study_count: number | null;
  last_studied_at: string | null;
  completed_at: string | null;
};

function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205" || err.code === "42703") return true;
  const msg = (err.message ?? "").toLowerCase();
  return (
    (msg.includes("does not exist") ||
      msg.includes("schema cache") ||
      msg.includes("could not find")) &&
    msg.includes("book_stage_progress")
  );
}

function mapStageRow(r: StageProgressRow): BookStageProgressRecord {
  const status: BookStageStatus =
    r.status === "completed"
      ? "completed"
      : r.status === "in_progress"
        ? "in_progress"
        : "not_started";
  return {
    stageId: r.stage_id,
    bookId: r.book_id,
    status,
    bestScore: typeof r.best_score === "number" ? r.best_score : null,
    lastScore: typeof r.last_score === "number" ? r.last_score : null,
    lastMode: r.last_mode ?? null,
    learnedWordIds: (r.learned_word_ids ?? [])
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0),
    studyCount: Math.max(0, Number(r.study_count ?? 0)),
    lastStudiedAt: r.last_studied_at ?? null,
    completedAt: r.completed_at ?? null,
  };
}

export async function GET() {
  try {
    const auth = await requireAuth();
    if (auth.errorResponse) return auth.errorResponse;
    const { ctx } = auth;
    const db = ctx.db;
    const userId = ctx.user.id;

    const fetchStagesPromise = db
      .from("book_stage_progress")
      .select(
        "stage_id,book_id,status,best_score,last_score,last_mode,learned_word_ids,study_count,last_studied_at,completed_at"
      )
      .eq("user_id", userId);

    const fetchReviewedWordsPromise = (async (): Promise<number[]> => {
      const reviewedIds: number[] = [];
      const CHUNK = 1000;
      for (let from = 0; from < 50000; from += CHUNK) {
        const { data, error } = await db
          .from("reviews")
          .select("word_id,reps,state,last_reviewed_at")
          .eq("user_id", userId)
          .order("word_id", { ascending: true })
          .range(from, from + CHUNK - 1);

        if (error) {
          // Fallback schema cũ chưa có cột reps/state
          const legacyRes = await db
            .from("reviews")
            .select("word_id,last_reviewed_at")
            .eq("user_id", userId)
            .not("last_reviewed_at", "is", null)
            .range(from, from + CHUNK - 1);
          if (legacyRes.error) break;
          const legacyBatch = (legacyRes.data ?? []) as Array<{ word_id: number | string }>;
          for (const row of legacyBatch) {
            const wid = Number(row.word_id);
            if (Number.isFinite(wid) && wid > 0) reviewedIds.push(wid);
          }
          if (legacyBatch.length < CHUNK) break;
          continue;
        }

        const batch = (data ?? []) as Array<{
          word_id: number | string;
          reps?: number | null;
          state?: number | null;
          last_reviewed_at?: string | null;
        }>;
        for (const row of batch) {
          const wid = Number(row.word_id);
          if (!Number.isFinite(wid) || wid <= 0) continue;
          const studied =
            Number(row.reps ?? 0) > 0 ||
            Number(row.state ?? 0) > 0 ||
            Boolean(row.last_reviewed_at);
          if (studied) reviewedIds.push(wid);
        }
        if (batch.length < CHUNK) break;
      }
      return Array.from(new Set(reviewedIds));
    })();

    const [stagesRes, reviewedWordIds] = await Promise.all([
      fetchStagesPromise,
      fetchReviewedWordsPromise,
    ]);

    if (stagesRes.error) {
      if (isMissingTableError(stagesRes.error)) {
        return NextResponse.json({
          stages: [],
          reviewedWordIds,
          migrationMissing: true,
        });
      }
      throw new Error(stagesRes.error.message);
    }

    const stages = ((stagesRes.data ?? []) as StageProgressRow[]).map(mapStageRow);
    return NextResponse.json({
      stages,
      reviewedWordIds,
      migrationMissing: false,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireAuth();
    if (auth.errorResponse) return auth.errorResponse;
    const { ctx } = auth;
    const db = ctx.db;
    const userId = ctx.user.id;

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action ?? "");

    if (action === "record_stage") {
      const stageId = String(body.stageId ?? "").trim();
      const bookId = String(body.bookId ?? "").trim();
      if (!stageId || !bookId) {
        return NextResponse.json({ error: "Thiếu stageId hoặc bookId" }, { status: 400 });
      }

      const mode = String(body.mode ?? "flashcards") as BookStageMode;
      const scorePct = Math.max(0, Math.min(100, Math.round(Number(body.scorePct ?? 0))));
      const incomingIds = Array.isArray(body.learnedWordIds)
        ? body.learnedWordIds.map(Number).filter((n) => Number.isFinite(n) && n > 0)
        : [];
      const nowIso = new Date().toISOString();

      const existingRes = await db
        .from("book_stage_progress")
        .select(
          "stage_id,book_id,status,best_score,last_score,last_mode,learned_word_ids,study_count,last_studied_at,completed_at"
        )
        .eq("user_id", userId)
        .eq("stage_id", stageId)
        .maybeSingle();

      if (existingRes.error) {
        if (isMissingTableError(existingRes.error)) {
          return NextResponse.json({ ok: true, localOnly: true });
        }
        throw new Error(existingRes.error.message);
      }

      const prev = existingRes.data ? mapStageRow(existingRes.data as StageProgressRow) : null;
      const mergedIds = Array.from(new Set([...(prev?.learnedWordIds ?? []), ...incomingIds]));
      const qualifiesCompletion =
        (mode === "learn" || mode === "test") && scorePct >= BOOK_STAGE_PASS_SCORE;
      const nextStatus: BookStageStatus =
        prev?.status === "completed" || qualifiesCompletion ? "completed" : "in_progress";
      const bestScore =
        mode === "learn" || mode === "test"
          ? prev?.bestScore != null
            ? Math.max(prev.bestScore, scorePct)
            : scorePct
          : prev?.bestScore ?? null;
      const completedAt =
        nextStatus === "completed" ? prev?.completedAt ?? nowIso : null;

      const { error: upsertErr } = await db.from("book_stage_progress").upsert(
        {
          user_id: userId,
          book_id: bookId,
          stage_id: stageId,
          status: nextStatus,
          best_score: bestScore,
          last_score: scorePct,
          last_mode: mode,
          learned_word_ids: mergedIds,
          study_count: (prev?.studyCount ?? 0) + 1,
          last_studied_at: nowIso,
          completed_at: completedAt,
          updated_at: nowIso,
        },
        { onConflict: "user_id,stage_id" }
      );

      if (upsertErr) {
        if (isMissingTableError(upsertErr)) {
          return NextResponse.json({ ok: true, localOnly: true });
        }
        throw new Error(upsertErr.message);
      }

      return NextResponse.json({ ok: true });
    }

    if (action === "sync_local") {
      const items = Array.isArray(body.stages)
        ? (body.stages as Array<Record<string, unknown>>)
        : [];
      if (items.length === 0) return NextResponse.json({ ok: true });

      const nowIso = new Date().toISOString();
      const rows = items
        .map((item) => {
          const stageId = String(item.stageId ?? "").trim();
          const bookId = String(item.bookId ?? "").trim();
          if (!stageId || !bookId) return null;
          const status = item.status === "completed" ? "completed" : "in_progress";
          const bestScore =
            typeof item.bestScore === "number"
              ? Math.max(0, Math.min(100, Math.round(item.bestScore)))
              : null;
          const lastScore =
            typeof item.lastScore === "number"
              ? Math.max(0, Math.min(100, Math.round(item.lastScore)))
              : null;
          const learnedWordIds = Array.isArray(item.learnedWordIds)
            ? Array.from(
                new Set(
                  item.learnedWordIds
                    .map(Number)
                    .filter((n) => Number.isFinite(n) && n > 0)
                )
              )
            : [];
          return {
            user_id: userId,
            book_id: bookId,
            stage_id: stageId,
            status,
            best_score: bestScore,
            last_score: lastScore,
            last_mode: item.lastMode ? String(item.lastMode) : null,
            learned_word_ids: learnedWordIds,
            study_count: Math.max(1, Math.round(Number(item.studyCount ?? 1))),
            last_studied_at: item.lastStudiedAt ? String(item.lastStudiedAt) : nowIso,
            completed_at:
              status === "completed"
                ? item.completedAt
                  ? String(item.completedAt)
                  : nowIso
                : null,
            updated_at: nowIso,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      if (rows.length > 0) {
        const { error } = await db
          .from("book_stage_progress")
          .upsert(rows, { onConflict: "user_id,stage_id", ignoreDuplicates: true });
        if (error) {
          if (isMissingTableError(error)) {
            return NextResponse.json({ ok: true, localOnly: true });
          }
          throw new Error(error.message);
        }
      }

      return NextResponse.json({ ok: true });
    }

    if (action === "reset_book") {
      const bookId = String(body.bookId ?? "").trim();
      if (!bookId) {
        return NextResponse.json({ error: "Thiếu bookId" }, { status: 400 });
      }
      const { error } = await db
        .from("book_stage_progress")
        .delete()
        .eq("user_id", userId)
        .eq("book_id", bookId);
      if (error && !isMissingTableError(error)) {
        throw new Error(error.message);
      }
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Hành động không hợp lệ" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
