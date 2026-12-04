"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  computeNextStageRecord,
  type BookStageMode,
  type BookStageProgressRecord,
} from "./book-stages";

export const BOOK_PROGRESS_STORAGE_KEY = "ielts_book_progress_v1";
const BOOK_PROGRESS_EVENT = "ielts-book-progress-change";

type StoredBookProgressPayload = {
  stages: Record<string, BookStageProgressRecord>;
  reviewedWordIds: number[];
};

export type BookProgressSnapshot = {
  stageMap: Record<string, BookStageProgressRecord>;
  reviewedWordIds: ReadonlySet<number>;
};

const EMPTY_STAGE_MAP: Record<string, BookStageProgressRecord> = {};
const EMPTY_REVIEWED_SET: ReadonlySet<number> = new Set<number>();
const SERVER_SNAPSHOT: BookProgressSnapshot = {
  stageMap: EMPTY_STAGE_MAP,
  reviewedWordIds: EMPTY_REVIEWED_SET,
};

let cachedRaw: string | null | undefined;
let cachedSnapshot: BookProgressSnapshot = SERVER_SNAPSHOT;
let remoteSyncPromise: Promise<void> | null = null;

function parseStoredProgress(raw: string | null): BookProgressSnapshot {
  if (!raw) return SERVER_SNAPSHOT;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredBookProgressPayload>;
    const stageMap: Record<string, BookStageProgressRecord> = {};
    if (parsed.stages && typeof parsed.stages === "object") {
      for (const [key, val] of Object.entries(parsed.stages)) {
        if (!val || typeof val !== "object" || typeof val.stageId !== "string") continue;
        stageMap[key] = {
          stageId: val.stageId,
          bookId: String(val.bookId ?? ""),
          status:
            val.status === "completed"
              ? "completed"
              : val.status === "in_progress"
                ? "in_progress"
                : "not_started",
          bestScore: typeof val.bestScore === "number" ? val.bestScore : null,
          lastScore: typeof val.lastScore === "number" ? val.lastScore : null,
          lastMode: typeof val.lastMode === "string" ? val.lastMode : null,
          learnedWordIds: Array.isArray(val.learnedWordIds)
            ? val.learnedWordIds.map(Number).filter((n) => Number.isFinite(n) && n > 0)
            : [],
          studyCount: Math.max(0, Number(val.studyCount ?? 0)),
          lastStudiedAt: typeof val.lastStudiedAt === "string" ? val.lastStudiedAt : null,
          completedAt: typeof val.completedAt === "string" ? val.completedAt : null,
        };
      }
    }

    const reviewedList = Array.isArray(parsed.reviewedWordIds)
      ? parsed.reviewedWordIds.map(Number).filter((n) => Number.isFinite(n) && n > 0)
      : [];

    return {
      stageMap,
      reviewedWordIds: new Set(reviewedList),
    };
  } catch {
    return SERVER_SNAPSHOT;
  }
}

function getSnapshot(): BookProgressSnapshot {
  if (typeof window === "undefined") return SERVER_SNAPSHOT;
  try {
    const raw = localStorage.getItem(BOOK_PROGRESS_STORAGE_KEY);
    if (raw !== cachedRaw) {
      cachedRaw = raw;
      cachedSnapshot = parseStoredProgress(raw);
    }
    return cachedSnapshot;
  } catch {
    return SERVER_SNAPSHOT;
  }
}

function getServerSnapshot(): BookProgressSnapshot {
  return SERVER_SNAPSHOT;
}

function writeSnapshot(
  stageMap: Record<string, BookStageProgressRecord>,
  reviewedWordIds: Iterable<number>
) {
  const cleanReviewed = Array.from(new Set(reviewedWordIds)).filter(
    (n) => Number.isFinite(n) && n > 0
  );
  const payload: StoredBookProgressPayload = {
    stages: stageMap,
    reviewedWordIds: cleanReviewed,
  };
  const raw = JSON.stringify(payload);
  cachedRaw = raw;
  cachedSnapshot = {
    stageMap,
    reviewedWordIds: new Set(cleanReviewed),
  };

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(BOOK_PROGRESS_STORAGE_KEY, raw);
    } catch {
      // bỏ qua nếu trình duyệt chặn storage
    }
    window.dispatchEvent(new Event(BOOK_PROGRESS_EVENT));
  }
}

function subscribe(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === BOOK_PROGRESS_STORAGE_KEY) {
      cachedRaw = undefined;
      callback();
    }
  };
  window.addEventListener(BOOK_PROGRESS_EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(BOOK_PROGRESS_EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}

function mergeStageRecords(
  remoteList: BookStageProgressRecord[],
  localMap: Record<string, BookStageProgressRecord>
): {
  merged: Record<string, BookStageProgressRecord>;
  unsyncedLocal: BookStageProgressRecord[];
} {
  const merged: Record<string, BookStageProgressRecord> = {};
  const remoteMap = new Map(remoteList.map((r) => [r.stageId, r]));

  for (const r of remoteList) {
    const local = localMap[r.stageId];
    if (!local) {
      merged[r.stageId] = r;
      continue;
    }
    const mergedWords = Array.from(
      new Set([...r.learnedWordIds, ...local.learnedWordIds])
    );
    const status =
      r.status === "completed" || local.status === "completed"
        ? "completed"
        : "in_progress";
    const bestScore =
      r.bestScore != null && local.bestScore != null
        ? Math.max(r.bestScore, local.bestScore)
        : r.bestScore ?? local.bestScore ?? null;
    const remoteMs = r.lastStudiedAt ? new Date(r.lastStudiedAt).getTime() : 0;
    const localMs = local.lastStudiedAt ? new Date(local.lastStudiedAt).getTime() : 0;
    const newer = localMs > remoteMs ? local : r;

    merged[r.stageId] = {
      stageId: r.stageId,
      bookId: r.bookId || local.bookId,
      status,
      bestScore,
      lastScore: newer.lastScore,
      lastMode: newer.lastMode,
      learnedWordIds: mergedWords,
      studyCount: Math.max(r.studyCount, local.studyCount),
      lastStudiedAt: newer.lastStudiedAt,
      completedAt: r.completedAt ?? local.completedAt ?? null,
    };
  }

  const unsyncedLocal: BookStageProgressRecord[] = [];
  for (const [stageId, local] of Object.entries(localMap)) {
    if (!remoteMap.has(stageId)) {
      merged[stageId] = local;
      unsyncedLocal.push(local);
    }
  }

  return { merged, unsyncedLocal };
}

async function postBookProgressSync(payload: Record<string, unknown>) {
  try {
    await fetch("/api/books/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    // bỏ qua lỗi mạng tạm thời, localStorage vẫn giữ nguyên
  }
}

export function ensureBookProgressSynced(force = false) {
  if (typeof window === "undefined") return;
  if (!force && remoteSyncPromise) return;

  const task = (async () => {
    try {
      const res = await fetch("/api/books/progress", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        stages?: BookStageProgressRecord[];
        reviewedWordIds?: number[];
        migrationMissing?: boolean;
      };

      const current = getSnapshot();
      const remoteStages = Array.isArray(json.stages) ? json.stages : [];
      const remoteReviewed = Array.isArray(json.reviewedWordIds)
        ? json.reviewedWordIds
        : Array.from(current.reviewedWordIds);

      const { merged, unsyncedLocal } = mergeStageRecords(
        remoteStages,
        current.stageMap
      );
      writeSnapshot(merged, remoteReviewed);

      if (!json.migrationMissing && unsyncedLocal.length > 0) {
        void postBookProgressSync({
          action: "sync_local",
          stages: unsyncedLocal,
        });
      }
    } catch {
      // giữ nguyên dữ liệu localStorage khi offline
    }
  })();

  remoteSyncPromise = task;
  void task.finally(() => {
    if (remoteSyncPromise === task) {
      remoteSyncPromise = null;
    }
  });
}

export function recordBookStageSession(input: {
  bookId: string;
  stageId: string;
  mode: BookStageMode;
  scorePct: number;
  learnedWordIds: number[];
}): BookStageProgressRecord {
  const current = getSnapshot();
  const prev = current.stageMap[input.stageId];
  const updated = computeNextStageRecord(prev, input);

  const nextStageMap = {
    ...current.stageMap,
    [input.stageId]: updated,
  };
  writeSnapshot(nextStageMap, current.reviewedWordIds);

  void postBookProgressSync({
    action: "record_stage",
    bookId: input.bookId,
    stageId: input.stageId,
    mode: input.mode,
    scorePct: updated.lastScore ?? 0,
    learnedWordIds: updated.learnedWordIds,
  });

  return updated;
}

export function useBookProgress(): BookProgressSnapshot {
  useEffect(() => {
    ensureBookProgressSynced();
  }, []);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
