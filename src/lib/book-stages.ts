import type { Word } from "./mock";

export const BOOK_STAGE_CHUNK_SIZE = 25;
export const BOOK_STAGE_PASS_SCORE = 70;

export type BookStageTier = "Beginner" | "Intermediate" | "Advanced";
export type BookStageStatus = "not_started" | "in_progress" | "completed";
export type BookStageMode = "flashcards" | "learn" | "test" | "match";

export type TopicVisualMeta = {
  topic: string;
  vi: string;
  iconKey:
    | "grad"
    | "briefcase"
    | "leaf"
    | "cpu"
    | "health"
    | "trend"
    | "users"
    | "landmark"
    | "atom"
    | "news"
    | "palette"
    | "compass"
    | "scale"
    | "book";
  circleClass: string;
  order: number;
};

const TOPIC_META_LIST: TopicVisualMeta[] = [
  {
    topic: "Education",
    vi: "Giáo dục",
    iconKey: "grad",
    circleClass: "bg-amber-500/15 text-amber-600 dark:bg-amber-400/20 dark:text-amber-300",
    order: 1,
  },
  {
    topic: "Work",
    vi: "Công việc & Sự nghiệp",
    iconKey: "briefcase",
    circleClass: "bg-sky-500/15 text-sky-600 dark:bg-sky-400/20 dark:text-sky-300",
    order: 2,
  },
  {
    topic: "Environment",
    vi: "Môi trường",
    iconKey: "leaf",
    circleClass: "bg-emerald-500/15 text-emerald-600 dark:bg-emerald-400/20 dark:text-emerald-300",
    order: 3,
  },
  {
    topic: "Technology",
    vi: "Công nghệ",
    iconKey: "cpu",
    circleClass: "bg-indigo-500/15 text-indigo-600 dark:bg-indigo-400/20 dark:text-indigo-300",
    order: 4,
  },
  {
    topic: "Health",
    vi: "Sức khỏe",
    iconKey: "health",
    circleClass: "bg-rose-500/15 text-rose-600 dark:bg-rose-400/20 dark:text-rose-300",
    order: 5,
  },
  {
    topic: "Society",
    vi: "Xã hội & Đời sống",
    iconKey: "users",
    circleClass: "bg-violet-500/15 text-violet-600 dark:bg-violet-400/20 dark:text-violet-300",
    order: 6,
  },
  {
    topic: "Economy",
    vi: "Kinh tế & Tài chính",
    iconKey: "trend",
    circleClass: "bg-orange-500/15 text-orange-600 dark:bg-orange-400/20 dark:text-orange-300",
    order: 7,
  },
  {
    topic: "Culture",
    vi: "Văn hóa & Nghệ thuật",
    iconKey: "palette",
    circleClass: "bg-pink-500/15 text-pink-600 dark:bg-pink-400/20 dark:text-pink-300",
    order: 8,
  },
  {
    topic: "Travel",
    vi: "Du lịch & Giao thông",
    iconKey: "compass",
    circleClass: "bg-teal-500/15 text-teal-600 dark:bg-teal-400/20 dark:text-teal-300",
    order: 9,
  },
  {
    topic: "Media",
    vi: "Truyền thông & Báo chí",
    iconKey: "news",
    circleClass: "bg-fuchsia-500/15 text-fuchsia-600 dark:bg-fuchsia-400/20 dark:text-fuchsia-300",
    order: 10,
  },
  {
    topic: "Science",
    vi: "Khoa học & Nghiên cứu",
    iconKey: "atom",
    circleClass: "bg-cyan-500/15 text-cyan-600 dark:bg-cyan-400/20 dark:text-cyan-300",
    order: 11,
  },
  {
    topic: "Government",
    vi: "Chính phủ & Chính sách",
    iconKey: "landmark",
    circleClass: "bg-blue-500/15 text-blue-600 dark:bg-blue-400/20 dark:text-blue-300",
    order: 12,
  },
  {
    topic: "Crime",
    vi: "Pháp luật & Tội phạm",
    iconKey: "scale",
    circleClass: "bg-red-500/15 text-red-600 dark:bg-red-400/20 dark:text-red-300",
    order: 13,
  },
  {
    topic: "Other",
    vi: "Chủ đề tổng hợp",
    iconKey: "book",
    circleClass: "bg-brand/15 text-brand-hover",
    order: 99,
  },
];

const TOPIC_META_MAP = new Map<string, TopicVisualMeta>(
  TOPIC_META_LIST.map((m) => [m.topic.toLowerCase(), m])
);

export function getTopicVisualMeta(rawTopic?: string | null): TopicVisualMeta {
  const clean = (rawTopic ?? "").trim();
  if (!clean || clean.toLowerCase() === "general" || clean.toLowerCase() === "other") {
    return TOPIC_META_MAP.get("other")!;
  }
  const matched = TOPIC_META_MAP.get(clean.toLowerCase());
  if (matched) return matched;
  return {
    topic: clean,
    vi: clean,
    iconKey: "book",
    circleClass: "bg-brand/15 text-brand-hover",
    order: 50,
  };
}

export function getWordStageTier(level: string): BookStageTier {
  if (level === "C1" || level === "C2") return "Advanced";
  if (level === "B2") return "Intermediate";
  return "Beginner";
}

export function getTierCefrLabel(tier: BookStageTier): string {
  if (tier === "Beginner") return "A2–B1";
  if (tier === "Intermediate") return "B2";
  return "C1–C2";
}

function getTierOrder(tier: BookStageTier): number {
  if (tier === "Beginner") return 1;
  if (tier === "Intermediate") return 2;
  return 3;
}

export function makeBookStageId(
  bookId: string,
  tier: BookStageTier,
  topic: string,
  part: number
): string {
  return `book:${bookId}:${tier}:${topic}:p${part}`;
}

export function parseBookStageId(stageId: string): {
  bookId: string;
  tier: string;
  topic: string;
  part: number;
} | null {
  if (!stageId.startsWith("book:")) return null;
  const parts = stageId.split(":");
  if (parts.length < 5) return null;
  const bookId = parts[1] ?? "";
  const tier = parts[2] ?? "";
  const partSegment = parts[parts.length - 1] ?? "p1";
  const topic = parts.slice(3, parts.length - 1).join(":");
  const partNum = Math.max(1, Number(partSegment.replace(/^p/i, "")) || 1);
  if (!bookId.startsWith("book-")) return null;
  return { bookId, tier, topic, part: partNum };
}

export type BookStage = {
  id: string;
  bookId: string;
  stageNumber: number;
  tier: BookStageTier;
  cefrLabel: string;
  topic: string;
  topicVi: string;
  titleEn: string;
  subtitleVi: string;
  detailTitle: string;
  part: number;
  totalParts: number;
  words: Word[];
};

export function buildBookStages(
  bookId: string,
  words: Word[],
  chunkSize = BOOK_STAGE_CHUNK_SIZE
): BookStage[] {
  const safeChunk = Math.max(5, Math.floor(chunkSize));
  const bookWords = words.filter((w) => w.source === bookId);
  if (bookWords.length === 0) return [];

  type GroupBucket = {
    tier: BookStageTier;
    topic: string;
    meta: TopicVisualMeta;
    words: Word[];
  };

  const groupMap = new Map<string, GroupBucket>();

  for (const w of bookWords) {
    const tier = getWordStageTier(w.level);
    const cleanTopic = (w.topic ?? "").trim() || "Other";
    const normalizedTopic =
      cleanTopic.toLowerCase() === "general" ? "Other" : cleanTopic;
    const key = `${tier}::${normalizedTopic}`;
    let bucket = groupMap.get(key);
    if (!bucket) {
      bucket = {
        tier,
        topic: normalizedTopic,
        meta: getTopicVisualMeta(normalizedTopic),
        words: [],
      };
      groupMap.set(key, bucket);
    }
    bucket.words.push(w);
  }

  const buckets = Array.from(groupMap.values()).sort((a, b) => {
    const tierDiff = getTierOrder(a.tier) - getTierOrder(b.tier);
    if (tierDiff !== 0) return tierDiff;
    if (a.meta.order !== b.meta.order) return a.meta.order - b.meta.order;
    return a.topic.localeCompare(b.topic);
  });

  const stages: BookStage[] = [];
  let seq = 1;

  for (const bucket of buckets) {
    const orderedWords = [...bucket.words].sort((a, b) => a.id - b.id);
    const totalParts = Math.ceil(orderedWords.length / safeChunk);
    const cefrLabel = getTierCefrLabel(bucket.tier);
    const topicDisplayEn =
      bucket.topic === "Other" ? "Core Vocabulary" : bucket.topic;

    for (let i = 0; i < totalParts; i++) {
      const part = i + 1;
      const slice = orderedWords.slice(i * safeChunk, (i + 1) * safeChunk);
      const partEn = totalParts > 1 ? ` · Part ${part}` : "";
      const partVi = totalParts > 1 ? ` (Phần ${part}/${totalParts})` : "";
      const stageNumber = seq++;
      const titleEn = `${topicDisplayEn}${partEn}`;
      const subtitleVi = `${stageNumber}. ${bucket.meta.vi}${partVi}`;
      const detailTitle = `Chặng ${stageNumber}: ${titleEn} — ${bucket.meta.vi}`;

      stages.push({
        id: makeBookStageId(bookId, bucket.tier, bucket.topic, part),
        bookId,
        stageNumber,
        tier: bucket.tier,
        cefrLabel,
        topic: bucket.topic,
        topicVi: bucket.meta.vi,
        titleEn,
        subtitleVi,
        detailTitle,
        part,
        totalParts,
        words: slice,
      });
    }
  }

  return stages;
}

export function findBookStageByQuery(
  bookId: string,
  allBookWords: Word[],
  query: {
    stageId?: string | null;
    tier?: string | null;
    topic?: string | null;
    part?: number;
  }
): { stage: BookStage; totalStages: number } | null {
  const stages = buildBookStages(bookId, allBookWords);
  if (stages.length === 0) return null;

  if (query.stageId) {
    const byId = stages.find((s) => s.id === query.stageId);
    if (byId) return { stage: byId, totalStages: stages.length };
  }

  const targetTier = (query.tier ?? "").trim().toLowerCase();
  const rawTopic = (query.topic ?? "").trim();
  const normalizedTopic =
    !rawTopic || rawTopic.toLowerCase() === "general" ? "other" : rawTopic.toLowerCase();
  const targetPart = Math.max(1, Math.floor(query.part ?? 1));

  const candidates = stages.filter((s) => {
    if (targetTier && s.tier.toLowerCase() !== targetTier) return false;
    if (rawTopic && s.topic.toLowerCase() !== normalizedTopic) return false;
    return true;
  });

  if (candidates.length === 0) return null;
  const exactPart =
    candidates.find((s) => s.part === targetPart) ??
    candidates[Math.min(targetPart - 1, candidates.length - 1)];
  return exactPart ? { stage: exactPart, totalStages: stages.length } : null;
}

export type BookStageProgressRecord = {
  stageId: string;
  bookId: string;
  status: BookStageStatus;
  bestScore: number | null;
  lastScore: number | null;
  lastMode: string | null;
  learnedWordIds: number[];
  studyCount: number;
  lastStudiedAt: string | null;
  completedAt: string | null;
};

export type ResolvedStageProgress = {
  status: BookStageStatus;
  learnedCount: number;
  totalCount: number;
  percent: number;
  bestScore: number | null;
  lastScore: number | null;
  lastMode: string | null;
  studyCount: number;
  lastStudiedAt: string | null;
  completedAt: string | null;
};

export function computeNextStageRecord(
  prev: BookStageProgressRecord | undefined,
  input: {
    bookId: string;
    stageId: string;
    mode: BookStageMode;
    scorePct: number;
    learnedWordIds: number[];
    nowIso?: string;
  }
): BookStageProgressRecord {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const cleanScore = Math.max(0, Math.min(100, Math.round(Number(input.scorePct) || 0)));
  const qualifiesCompletion =
    (input.mode === "learn" || input.mode === "test") &&
    cleanScore >= BOOK_STAGE_PASS_SCORE;

  const mergedIds = new Set<number>(prev?.learnedWordIds ?? []);
  for (const rawId of input.learnedWordIds) {
    const id = Number(rawId);
    if (Number.isFinite(id) && id > 0) mergedIds.add(id);
  }

  const wasCompleted = prev?.status === "completed";
  const nextStatus: BookStageStatus =
    wasCompleted || qualifiesCompletion ? "completed" : "in_progress";

  const bestScore =
    input.mode === "learn" || input.mode === "test"
      ? prev?.bestScore != null
        ? Math.max(prev.bestScore, cleanScore)
        : cleanScore
      : prev?.bestScore ?? null;

  return {
    stageId: input.stageId,
    bookId: input.bookId,
    status: nextStatus,
    bestScore,
    lastScore: cleanScore,
    lastMode: input.mode,
    learnedWordIds: Array.from(mergedIds),
    studyCount: (prev?.studyCount ?? 0) + 1,
    lastStudiedAt: nowIso,
    completedAt:
      nextStatus === "completed" ? prev?.completedAt ?? nowIso : null,
  };
}

export function resolveStageProgress(
  stage: BookStage,
  progressMap: ReadonlyMap<string, BookStageProgressRecord> | Record<string, BookStageProgressRecord>,
  reviewedWordIds: ReadonlySet<number>
): ResolvedStageProgress {
  const rec =
    progressMap instanceof Map
      ? progressMap.get(stage.id)
      : (progressMap as Record<string, BookStageProgressRecord>)[stage.id];

  const totalCount = stage.words.length;
  if (totalCount === 0) {
    return {
      status: "not_started",
      learnedCount: 0,
      totalCount: 0,
      percent: 0,
      bestScore: null,
      lastScore: null,
      lastMode: null,
      studyCount: 0,
      lastStudiedAt: null,
      completedAt: null,
    };
  }

  const stageLearnedSet = new Set<number>(rec?.learnedWordIds ?? []);
  let learnedCount = 0;
  let allInSrsReviewed = true;

  for (const w of stage.words) {
    const inSrs = reviewedWordIds.has(w.id);
    if (!inSrs) allInSrsReviewed = false;
    if (inSrs || stageLearnedSet.has(w.id)) {
      learnedCount += 1;
    }
  }

  let status: BookStageStatus = "not_started";
  if (rec?.status === "completed" || allInSrsReviewed) {
    status = "completed";
    learnedCount = totalCount;
  } else if (rec?.status === "in_progress" || (rec?.studyCount ?? 0) > 0 || learnedCount > 0) {
    status = "in_progress";
  }

  const percent = Math.min(100, Math.round((learnedCount / totalCount) * 100));

  return {
    status,
    learnedCount,
    totalCount,
    percent,
    bestScore: rec?.bestScore ?? null,
    lastScore: rec?.lastScore ?? null,
    lastMode: rec?.lastMode ?? null,
    studyCount: rec?.studyCount ?? 0,
    lastStudiedAt: rec?.lastStudiedAt ?? null,
    completedAt: rec?.completedAt ?? null,
  };
}

export type ResolvedBookProgress = {
  bookId: string;
  totalWords: number;
  learnedWords: number;
  percent: number;
  totalStages: number;
  completedStages: number;
  inProgressStages: number;
  currentStageId: string | null;
  currentStage: BookStage | null;
  stageProgressMap: Map<string, ResolvedStageProgress>;
};

export function resolveBookProgress(
  bookId: string,
  stages: BookStage[],
  progressMap: ReadonlyMap<string, BookStageProgressRecord> | Record<string, BookStageProgressRecord>,
  reviewedWordIds: ReadonlySet<number>
): ResolvedBookProgress {
  const stageProgressMap = new Map<string, ResolvedStageProgress>();
  const uniqueBookWordIds = new Set<number>();
  const learnedBookWordIds = new Set<number>();

  let completedStages = 0;
  let inProgressStages = 0;
  let firstInProgress: BookStage | null = null;
  let firstNotStarted: BookStage | null = null;

  for (const stage of stages) {
    const sp = resolveStageProgress(stage, progressMap, reviewedWordIds);
    stageProgressMap.set(stage.id, sp);

    const rec =
      progressMap instanceof Map
        ? progressMap.get(stage.id)
        : (progressMap as Record<string, BookStageProgressRecord>)[stage.id];
    const recLearned = new Set<number>(rec?.learnedWordIds ?? []);

    for (const w of stage.words) {
      uniqueBookWordIds.add(w.id);
      if (
        sp.status === "completed" ||
        reviewedWordIds.has(w.id) ||
        recLearned.has(w.id)
      ) {
        learnedBookWordIds.add(w.id);
      }
    }

    if (sp.status === "completed") {
      completedStages += 1;
    } else if (sp.status === "in_progress") {
      inProgressStages += 1;
      if (!firstInProgress) firstInProgress = stage;
    } else if (!firstNotStarted) {
      firstNotStarted = stage;
    }
  }

  const totalWords = uniqueBookWordIds.size;
  const learnedWords = learnedBookWordIds.size;
  const percent =
    totalWords === 0 ? 0 : Math.min(100, Math.round((learnedWords / totalWords) * 100));
  const currentStage = firstInProgress ?? firstNotStarted ?? null;

  return {
    bookId,
    totalWords,
    learnedWords,
    percent,
    totalStages: stages.length,
    completedStages,
    inProgressStages,
    currentStageId: currentStage?.id ?? null,
    currentStage,
    stageProgressMap,
  };
}
