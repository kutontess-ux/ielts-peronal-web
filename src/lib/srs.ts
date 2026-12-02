import {
  dateChrono,
  defineScheduler,
  Rating,
  schedulerDesiredRetentionMiddleware,
  schedulerFuzzingMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
  State,
  type DefaultSchedulerCard,
  type Grade,
  type StepUnit,
} from "ts-fsrs";
import {
  clipFSRS6Parameters,
  FSRS6Model,
  migrateFSRS6Parameters,
} from "ts-fsrs/models/fsrs-6";
import { cleanTerm, normKey } from "./normalize";

export { Rating, State };
export type { Grade };

export type FsrsRating = 1 | 2 | 3 | 4;

export const FSRS_CONFIG = {
  version: "FSRS-6" as const,
  desiredRetention: 0.88,
  maximumInterval: 365,
  enableFuzz: true,
  enableShortTerm: true,
  learningSteps: ["10m"] as readonly StepUnit[],
  relearningSteps: ["10m"] as readonly StepUnit[],
  graduatingInterval: 1,
} as const;

/**
 * Ngưỡng gợi ý nút Easy (4) chuẩn hóa theo độ dài đáp án (ms/ký tự)
 * và số lượt ôn tối thiểu để tránh gợi ý Easy quá sớm.
 */
export const EASY_SUGGEST_MAX_MS_PER_CHAR = 350;
export const EASY_SUGGEST_MIN_REPS = 2;

export type ReviewDowngradeReason = "hint" | "multiple_choice" | "typo" | "none";

export const REVIEW_DOWNGRADE_REASONS: readonly ReviewDowngradeReason[] = [
  "hint",
  "multiple_choice",
  "typo",
  "none",
] as const;

/**
 * Xác định lý do ép điểm xuống Hard theo thứ tự ưu tiên:
 * hint -> multiple_choice -> typo. Nếu không bị ép thì trả về "none".
 */
export function resolveReviewDowngradeReason(opts: {
  isCorrect: boolean;
  isRetryInSession?: boolean;
  usedHint: boolean;
  mode: "type" | "choice";
  isTypo?: boolean;
}): ReviewDowngradeReason {
  if (!opts.isCorrect || opts.isRetryInSession) return "none";
  if (opts.usedHint) return "hint";
  if (opts.mode === "choice") return "multiple_choice";
  if (opts.isTypo) return "typo";
  return "none";
}

/**
 * Số ký tự của đáp án thực tế theo chiều đang hỏi:
 * - L1_TO_L2 (Việt -> Anh): độ dài từ tiếng Anh (card.word).
 * - L2_TO_L1 (Anh -> Việt): vế nghĩa tiếng Việt user khớp/gõ;
 *   fallback về card.word khi ở chế độ trắc nghiệm hoặc tự chấm.
 */
export function computeAnswerCharCount(opts: {
  direction: "L2_TO_L1" | "L1_TO_L2";
  word: string;
  mode: "type" | "choice";
  selfGradeMode?: boolean;
  bestMeaningClause?: string | null;
  typed?: string | null;
}): number {
  const wordLen = opts.word.trim().length;
  if (opts.direction === "L1_TO_L2") {
    return wordLen;
  }
  if (opts.mode === "choice" || opts.selfGradeMode) {
    return wordLen;
  }
  const bestClause = (opts.bestMeaningClause ?? "").trim();
  if (bestClause) return bestClause.length;
  const typedText = (opts.typed ?? "").trim();
  if (typedText && !typedText.startsWith("(")) return typedText.length;
  return wordLen;
}

/**
 * Gợi ý nổi bật nút Easy (4) khi tốc độ phản hồi chuẩn hóa theo số ký tự
 * nhỏ hơn EASY_SUGGEST_MAX_MS_PER_CHAR và đã ôn đủ EASY_SUGGEST_MIN_REPS lượt.
 */
export function shouldRecommendEasy(opts: {
  responseMs: number;
  charCount: number;
  reps: number;
}): boolean {
  if (opts.reps < EASY_SUGGEST_MIN_REPS) return false;
  if (!Number.isFinite(opts.responseMs) || opts.responseMs < 0) return false;
  if (!Number.isFinite(opts.charCount) || opts.charCount <= 0) return false;
  return opts.responseMs / opts.charCount < EASY_SUGGEST_MAX_MS_PER_CHAR;
}

const FSRS6_WEIGHTS = clipFSRS6Parameters(
  migrateFSRS6Parameters(),
  FSRS_CONFIG.relearningSteps.length,
  FSRS_CONFIG.enableShortTerm
);

const fsrsScheduler = defineScheduler({
  model: FSRS6Model,
  chrono: dateChrono,
})
  .use(
    schedulerDesiredRetentionMiddleware,
    schedulerFuzzingMiddleware,
    schedulerStatsMiddleware,
    schedulerScheduledDaysMiddleware,
    schedulerLearningStepsMiddleware,
    schedulerMaximumIntervalMiddleware,
    schedulerMonotonicIntervalMiddleware
  )
  .create({
    config: {
      fractionalDays: false,
      weights: FSRS6_WEIGHTS,
      enableShortTerm: FSRS_CONFIG.enableShortTerm,
      numRelearningSteps: FSRS_CONFIG.relearningSteps.length,
      desiredRetention: FSRS_CONFIG.desiredRetention,
      learningSteps: Array.from(FSRS_CONFIG.learningSteps),
      relearningSteps: Array.from(FSRS_CONFIG.relearningSteps),
      graduatingInterval: FSRS_CONFIG.graduatingInterval,
      allowModelOverride: false,
      enableFuzz: FSRS_CONFIG.enableFuzz,
      maximumInterval: FSRS_CONFIG.maximumInterval,
      clearStatsOnForget: true,
    },
  });

export const SRS_SOURCE_PRIORITY = {
  AGENT: 1,
  AUTO_WRONG: 5,
  USER: 10,
} as const;

export type SrsSourcePriority = number;

export function normalizeSrsPriority(
  value: unknown,
  fallback: number = SRS_SOURCE_PRIORITY.AGENT
): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(1, n));
}

export type FsrsCardInput = {
  cardId?: number | string;
  state?: State | number | null;
  stability?: number | null;
  difficulty?: number | null;
  elapsed_days?: number | null;
  scheduled_days?: number | null;
  reps?: number | null;
  lapses?: number | null;
  last_review?: Date | string | null;
  next_review_at?: Date | string | null;
  is_leech?: boolean | null;
  priority?: number | null;
  created_at?: Date | string | null;
};

export type FsrsCardSnapshot = {
  state: State;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  reps: number;
  lapses: number;
  last_review: Date;
  next_review_at: Date;
  is_leech: boolean;
};

export type ComputedFsrsReview = {
  card: FsrsCardSnapshot;
  rating: Grade;
  nextReviewAt: Date;
  rawDue: Date;
  scheduledDays: number;
  elapsedDays: number;
  isLeech: boolean;
  retrievabilityBefore: number;
  label: string;
};

export type UserSettings = {
  daily_review_limit: number;
  daily_new_limit: number;
  session_size: number;
};

export const USER_SETTINGS_LIMITS = {
  daily_review_limit: { min: 50, max: 200, default: 120 },
  daily_new_limit: { min: 5, max: 20, default: 10 },
  session_size: { min: 5, max: 50, default: 15 },
  extra_new_step: 5,
  extra_new_daily_cap: 25,
} as const;

export const DEFAULT_USER_SETTINGS: UserSettings = {
  daily_review_limit: USER_SETTINGS_LIMITS.daily_review_limit.default,
  daily_new_limit: USER_SETTINGS_LIMITS.daily_new_limit.default,
  session_size: USER_SETTINGS_LIMITS.session_size.default,
};

export function clampSettingInt(
  val: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function clampUserSettings(
  input?: Partial<UserSettings> | null,
  fallback: UserSettings = DEFAULT_USER_SETTINGS
): UserSettings {
  return {
    daily_review_limit: clampSettingInt(
      input?.daily_review_limit,
      USER_SETTINGS_LIMITS.daily_review_limit.min,
      USER_SETTINGS_LIMITS.daily_review_limit.max,
      fallback.daily_review_limit
    ),
    daily_new_limit: clampSettingInt(
      input?.daily_new_limit,
      USER_SETTINGS_LIMITS.daily_new_limit.min,
      USER_SETTINGS_LIMITS.daily_new_limit.max,
      fallback.daily_new_limit
    ),
    session_size: clampSettingInt(
      input?.session_size,
      USER_SETTINGS_LIMITS.session_size.min,
      USER_SETTINGS_LIMITS.session_size.max,
      fallback.session_size
    ),
  };
}

export type NotificationSettings = {
  notify_daily_vocab: boolean;
  notify_review_due: boolean;
  notify_writing_streak: boolean;
  notify_morning: boolean;
  notify_evening: boolean;
};

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  notify_daily_vocab: true,
  notify_review_due: true,
  notify_writing_streak: true,
  notify_morning: true,
  notify_evening: true,
};

export type FullUserSettings = UserSettings & NotificationSettings;

export const DEFAULT_FULL_USER_SETTINGS: FullUserSettings = {
  ...DEFAULT_USER_SETTINGS,
  ...DEFAULT_NOTIFICATION_SETTINGS,
};

const MINUTE_MS = 60 * 1000;
const DAY_MS = 86400 * 1000;
const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
const VN_DAY_ROLLOVER_MS = 4 * 60 * 60 * 1000; // 04:00:00 AM UTC+7

export type VnLogicalDayBounds = {
  dayKey: string;
  startUtcMs: number;
  endUtcMs: number;
  startIso: string;
  endIso: string;
};

/**
 * Trả về khoảng thời gian của "ngày học logic" theo múi giờ UTC+7 với mốc chuyển ngày lúc 04:00:00 sáng.
 * Ví dụ 01:30 AM ngày 24/11 vẫn thuộc ngày học 23/11 (từ 04:00 23/11 đến 04:00 24/11).
 */
export function getVnLogicalDayBounds(now: Date = new Date()): VnLogicalDayBounds {
  const shifted = new Date(now.getTime() + VN_UTC_OFFSET_MS - VN_DAY_ROLLOVER_MS);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const d = shifted.getUTCDate();
  const startUtcMs = Date.UTC(y, m, d, 4, 0, 0, 0) - VN_UTC_OFFSET_MS;
  const endUtcMs = startUtcMs + DAY_MS;
  const dayKey = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return {
    dayKey,
    startUtcMs,
    endUtcMs,
    startIso: new Date(startUtcMs).toISOString(),
    endIso: new Date(endUtcMs).toISOString(),
  };
}

export function splitExampleSentences(
  example?: string | null,
  examples?: string[] | null
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };

  if (Array.isArray(examples)) {
    for (const item of examples) {
      if (typeof item === "string") push(item);
    }
  }
  if (typeof example === "string" && example.trim()) {
    for (const line of example.split(/\r?\n+/)) {
      push(line);
    }
  }
  return out;
}

/**
 * Xoay vòng câu ví dụ theo số lần đã ôn `reps` để tránh học vẹt một câu cố định.
 */
export function getCardExample(card: {
  example?: string | null;
  examples?: string[] | null;
  reps?: number | null;
}): string {
  const list = splitExampleSentences(card.example, card.examples);
  if (list.length === 0) return "";
  const reps = Math.max(0, Math.floor(Number(card.reps ?? 0)));
  return list[reps % list.length] ?? list[0];
}

export type FsrsStage = "new" | "learning" | "review" | "mastered";
export type FsrsStageCounts = Record<FsrsStage, number>;

export function createEmptyFsrsStageCounts(): FsrsStageCounts {
  return { new: 0, learning: 0, review: 0, mastered: 0 };
}

export function getCardFsrsStage(card: FsrsCardInput): FsrsStage {
  const state = normalizeState(card.state);
  const reps = Math.max(0, Math.round(Number(card.reps ?? 0)));
  const stability = Number(card.stability ?? 0);

  if (state === State.New || (reps === 0 && stability <= 0)) {
    return "new";
  }
  if (state === State.Learning || state === State.Relearning) {
    return "learning";
  }
  if (state === State.Review && Number.isFinite(stability) && stability >= 21) {
    return "mastered";
  }
  return "review";
}

function parseOptionalDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function normalizeState(value: State | number | null | undefined): State {
  if (value === State.Learning || value === State.Review || value === State.Relearning) {
    return value;
  }
  return State.New;
}

function toScheduleStatus(state: State): "new" | "learning" | "review" {
  if (state === State.New) return "new";
  if (state === State.Review) return "review";
  return "learning";
}

export function normalizeFsrsRating(value: number): Grade {
  if (value === Rating.Again || value === Rating.Hard || value === Rating.Good || value === Rating.Easy) {
    return value;
  }
  throw new Error(`Invalid FSRS rating: ${value}`);
}

/**
 * Chuẩn hoá thời điểm đến hạn (next_review_at):
 * - Nếu scheduledDays < 1 (bước học/ôn lại ngắn trong ngày): giữ nguyên rawDue (ví dụ +10 phút).
 * - Nếu scheduledDays >= 1: quy đổi ngày hiện tại theo UTC+7 với mốc chuyển ngày 04:00:00 sáng
 *   (học lúc 01:30 sáng vẫn tính là ngày học hôm trước), cộng scheduledDays và trả về 04:00:00 AM UTC+7 của ngày đến hạn.
 */
export function computeNextReviewAt(
  now: Date,
  scheduledDays: number,
  rawDue: Date
): Date {
  if (!Number.isFinite(scheduledDays) || scheduledDays < 1) {
    return new Date(rawDue.getTime());
  }

  const { startUtcMs } = getVnLogicalDayBounds(now);
  const days = Math.max(1, Math.round(scheduledDays));
  return new Date(startUtcMs + days * DAY_MS);
}

/**
 * Tính xác suất nhớ hiện tại R in [0, 1] theo đường cong quên FSRS-6.
 * Thẻ mới hoặc chưa có lịch sử ôn trả về 0.
 */
export function getCardRetrievability(card: FsrsCardInput, now: Date = new Date()): number {
  const state = normalizeState(card.state);
  const stability = Number(card.stability ?? 0);
  const lastReview = parseOptionalDate(card.last_review);

  if (state === State.New || !Number.isFinite(stability) || stability <= 0 || !lastReview) {
    return 0;
  }

  const elapsedDays = Math.max(0, (now.getTime() - lastReview.getTime()) / DAY_MS);
  const r = fsrsScheduler.model.forgettingCurve(
    {
      stability,
      difficulty: Math.min(10, Math.max(1, Number(card.difficulty ?? 5))),
    },
    elapsedDays
  );

  if (!Number.isFinite(r)) return 0;
  return Math.min(1, Math.max(0, r));
}

function toSchedulerCard(
  card: FsrsCardInput,
  now: Date
): DefaultSchedulerCard<"FSRS-6"> {
  const cardId = card.cardId ?? 0;
  const state = normalizeState(card.state);
  const reps = Math.max(0, Math.round(Number(card.reps ?? 0)));
  const stability = Number(card.stability ?? 0);
  const lastReview = parseOptionalDate(card.last_review);

  if (state === State.New || (reps === 0 && stability <= 0)) {
    return fsrsScheduler.newCard({ now, cardId });
  }

  const dueAt = parseOptionalDate(card.next_review_at) ?? now;
  const difficulty = Math.min(10, Math.max(1, Number(card.difficulty ?? 5)));
  const scheduledDays = Math.max(0, Math.round(Number(card.scheduled_days ?? 0)));
  const lapses = Math.max(0, Math.round(Number(card.lapses ?? 0)));

  return {
    cardId,
    state,
    scheduleStatus: toScheduleStatus(state),
    stability: Math.max(0.1, Number.isFinite(stability) ? stability : 0.1),
    difficulty: Number.isFinite(difficulty) ? difficulty : 5,
    scheduledDays,
    reps,
    lapses,
    dueAt,
    lastReviewAt: lastReview,
    learningStep: 0,
  };
}

function formatReviewIntervalLabel(scheduledDays: number, now: Date, nextReviewAt: Date): string {
  if (scheduledDays < 1) {
    const mins = Math.max(1, Math.round((nextReviewAt.getTime() - now.getTime()) / MINUTE_MS));
    return `${mins} phút`;
  }
  return `${scheduledDays} ngày`;
}

/**
 * Tính toán trạng thái FSRS-6 tiếp theo cho thẻ từ vựng.
 * Tự động đánh dấu is_leech = true nếu sau lượt ôn lapses >= 5 hoặc (lapses >= 4 && difficulty >= 8.5).
 */
export function computeFsrsReview(
  card: FsrsCardInput,
  rating: Grade | FsrsRating,
  now: Date = new Date()
): ComputedFsrsReview {
  const grade = normalizeFsrsRating(rating);
  const schedulerCard = toSchedulerCard(card, now);
  const lastReviewBefore = schedulerCard.lastReviewAt;
  const elapsedDays = lastReviewBefore
    ? Math.max(0, Math.floor((now.getTime() - lastReviewBefore.getTime()) / DAY_MS))
    : 0;
  const retrievabilityBefore = getCardRetrievability(card, now);

  const result = fsrsScheduler.review({
    card: schedulerCard,
    now,
    grade,
  });

  const nextCard = result.card;
  const scheduledDays = Math.min(
    FSRS_CONFIG.maximumInterval,
    Math.max(0, Math.round(nextCard.scheduledDays))
  );
  const nextReviewAt = computeNextReviewAt(now, scheduledDays, nextCard.dueAt);
  const isLeech =
    Boolean(card.is_leech) ||
    nextCard.lapses >= 5 ||
    (nextCard.lapses >= 4 && nextCard.difficulty >= 8.5);

  const label = formatReviewIntervalLabel(scheduledDays, now, nextReviewAt);

  return {
    card: {
      state: nextCard.state,
      stability: nextCard.stability,
      difficulty: nextCard.difficulty,
      elapsed_days: elapsedDays,
      scheduled_days: scheduledDays,
      reps: nextCard.reps,
      lapses: nextCard.lapses,
      last_review: now,
      next_review_at: nextReviewAt,
      is_leech: isLeech,
    },
    rating: grade,
    nextReviewAt,
    rawDue: nextCard.dueAt,
    scheduledDays,
    elapsedDays,
    isLeech,
    retrievabilityBefore,
    label,
  };
}

export type FsrsQueueCardInput = FsrsCardInput & {
  id: number;
};

export type FsrsQueueEntry<T extends FsrsQueueCardInput = FsrsQueueCardInput> = {
  card: T;
  tier: 1 | 2 | 3;
  retrievability: number;
  dueMs: number;
};

export type BuiltFsrsQueue<T extends FsrsQueueCardInput = FsrsQueueCardInput> = {
  queue: FsrsQueueEntry<T>[];
  tier1Count: number;
  tier2Count: number;
  tier3Count: number;
  dueReviewCount: number;
  newAvailableCount: number;
  allowedNew: number;
  newCardsPaused: boolean;
  canLearnExtraNew: boolean;
  extraNewError?: string;
};

/**
 * Bộ điều phối hàng đợi ôn tập 3 tầng FSRS:
 * - Tầng 1 (Short-term due): state IN (1, 3), scheduled_days = 0, next_review_at <= now (cũ nhất trước)
 * - Tầng 2 (Review due): state IN (2, 3) (ngoài Tầng 1), next_review_at <= now.
 *   Nhóm R >= 0.50 xếp trước theo R tăng dần (cứu thẻ sắp quên nhất);
 *   Nhóm R < 0.50 (quá hạn sâu) xếp sau theo R giảm dần.
 * - Tầng 3 (New cards — Phanh tải tự động):
 *   allowedNew = max(0, min(daily_new_limit - newStudiedToday, daily_review_limit - dueReviewCount))
 */
export function buildFsrsReviewQueue<T extends FsrsQueueCardInput>(
  cards: T[],
  options: {
    now?: Date;
    settings: UserSettings;
    newStudiedToday: number;
    extraNew?: boolean;
  }
): BuiltFsrsQueue<T> {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const newStudiedToday = Math.max(0, Math.floor(options.newStudiedToday));
  const dailyNewLimit = Math.max(0, Math.floor(options.settings.daily_new_limit));
  const dailyReviewLimit = Math.max(1, Math.floor(options.settings.daily_review_limit));

  const tier1: FsrsQueueEntry<T>[] = [];
  const tier2HighR: FsrsQueueEntry<T>[] = [];
  const tier2LowR: FsrsQueueEntry<T>[] = [];
  const tier3Candidates: FsrsQueueEntry<T>[] = [];

  for (const card of cards) {
    const state = normalizeState(card.state);
    const scheduledDays = Math.max(0, Math.round(Number(card.scheduled_days ?? 0)));
    const dueDate = parseOptionalDate(card.next_review_at);
    const dueMs = dueDate ? dueDate.getTime() : 0;

    if (dueDate && dueMs > nowMs) {
      continue;
    }

    if (state === State.New) {
      tier3Candidates.push({
        card,
        tier: 3,
        retrievability: 0,
        dueMs,
      });
      continue;
    }

    if ((state === State.Learning || state === State.Relearning) && scheduledDays === 0) {
      tier1.push({
        card,
        tier: 1,
        retrievability: getCardRetrievability(card, now),
        dueMs,
      });
      continue;
    }

    const r = getCardRetrievability(card, now);
    const entry: FsrsQueueEntry<T> = {
      card,
      tier: 2,
      retrievability: r,
      dueMs,
    };
    if (r >= 0.5) {
      tier2HighR.push(entry);
    } else {
      tier2LowR.push(entry);
    }
  }

  tier1.sort((a, b) => a.dueMs - b.dueMs || a.card.id - b.card.id);
  tier2HighR.sort(
    (a, b) => a.retrievability - b.retrievability || a.dueMs - b.dueMs || a.card.id - b.card.id
  );
  tier2LowR.sort(
    (a, b) => b.retrievability - a.retrievability || a.dueMs - b.dueMs || a.card.id - b.card.id
  );
  tier3Candidates.sort((a, b) => {
    const pa = normalizeSrsPriority(a.card.priority, SRS_SOURCE_PRIORITY.AGENT);
    const pb = normalizeSrsPriority(b.card.priority, SRS_SOURCE_PRIORITY.AGENT);
    if (pb !== pa) return pb - pa;
    const ca = parseOptionalDate(a.card.created_at)?.getTime() ?? a.dueMs;
    const cb = parseOptionalDate(b.card.created_at)?.getTime() ?? b.dueMs;
    if (ca !== cb) return ca - cb;
    return a.dueMs - b.dueMs || a.card.id - b.card.id;
  });

  const tier2 = [...tier2HighR, ...tier2LowR];
  const dueReviewCount = tier1.length + tier2.length;

  const allowedNew = Math.max(
    0,
    Math.min(dailyNewLimit - newStudiedToday, dailyReviewLimit - dueReviewCount)
  );
  const newCardsPaused = dueReviewCount >= dailyReviewLimit;

  const step = USER_SETTINGS_LIMITS.extra_new_step;
  const cap = USER_SETTINGS_LIMITS.extra_new_daily_cap;
  const canGrantExtraQuota = dueReviewCount === 0 && newStudiedToday + step <= cap;
  const canLearnExtraNew = canGrantExtraQuota && tier3Candidates.length > allowedNew;

  let extraNewError: string | undefined;
  let newTake = allowedNew;

  if (options.extraNew) {
    if (dueReviewCount > 0) {
      extraNewError = `Còn ${dueReviewCount} thẻ ôn tập đến hạn — hãy hoàn thành trước khi học thêm từ mới.`;
    } else if (newStudiedToday + step > cap) {
      extraNewError = `Đã chạm trần tối đa ${cap} từ mới/ngày (${newStudiedToday}/${cap}).`;
    } else {
      newTake = Math.min(cap - newStudiedToday, allowedNew + step);
    }
  }

  const tier3 = tier3Candidates.slice(0, newTake);
  const queue = [...tier1, ...tier2, ...tier3];

  return {
    queue,
    tier1Count: tier1.length,
    tier2Count: tier2.length,
    tier3Count: tier3.length,
    dueReviewCount,
    newAvailableCount: tier3Candidates.length,
    allowedNew,
    newCardsPaused,
    canLearnExtraNew,
    extraNewError,
  };
}

/**
 * Kiểm tra đáp án Active Recall:
 * Không phân biệt hoa/thường, bỏ khoảng trắng/dấu câu thừa, chấp nhận biến thể Anh/Mỹ (analyse/analyze, color/colour).
 */
export function checkRecallAnswer(userInput: string, targetWord: string): boolean {
  const a = cleanTerm(userInput);
  const b = cleanTerm(targetWord);
  if (!a || !b) return false;
  if (a === b) return true;
  return normKey(a) === normKey(b);
}

/**
 * Tạo gợi ý chữ cái đầu cho từng từ (ví dụ "analyse" -> "a _ _ _ _ _ _")
 */
export function getWordHint(word: string): string {
  return getProgressiveWordHint(word, 1);
}

/**
 * Tạo gợi ý 3 nấc cho từ tiếng Anh:
 * - level 1: chỉ chữ cái đầu mỗi từ
 * - level 2: chữ đầu + chữ cuối + ~40% chữ ở giữa
 * - level 3: ~70% chữ cái
 */
export function getProgressiveWordHint(word: string, level: 1 | 2 | 3): string {
  return word
    .trim()
    .split(/\s+/)
    .map((part) => {
      const chars = Array.from(part);
      if (chars.length <= 1) return part;
      return chars
        .map((ch, idx) => {
          if (!/[a-zA-Z]/.test(ch)) return ch;
          if (idx === 0) return ch;
          if (level === 1) return "_";
          if (level === 2) {
            if (idx === chars.length - 1 && chars.length >= 4) return ch;
            return idx % 3 === 0 ? ch : "_";
          }
          // level 3
          if (idx === chars.length - 1) return ch;
          return idx % 3 !== 2 ? ch : "_";
        })
        .join(" ");
    })
    .join("   ");
}

/**
 * Che từ mục tiêu trong câu ví dụ thành "_____" để làm ngữ cảnh gợi ý.
 */
export function maskWordInExample(example: string, targetWord: string): string {
  if (!example.trim() || !targetWord.trim()) return example;
  const escaped = targetWord.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`\\b${escaped}(?:s|es|ed|d|ing)?\\b`, "gi");
  const masked = example.replace(re, "_____");
  return masked;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = tmp;
    }
  }
  return dp[n];
}

export type RecallMatchKind = "exact" | "synonym" | "typo" | "wrong";

/**
 * Kiểm tra mềm đáp án Active Recall:
 * - "exact": khớp từ mục tiêu (hoặc biến thể Anh/Mỹ)
 * - "synonym": khớp một từ đồng nghĩa đã lưu trong kho
 * - "typo": gõ sai 1 ký tự với từ dài >= 5 chữ
 * - "wrong": sai hoàn toàn
 */
export function checkRecallSoftMatch(
  userInput: string,
  targetWord: string,
  synonyms: string[] = []
): RecallMatchKind {
  if (checkRecallAnswer(userInput, targetWord)) return "exact";
  const cleanedInput = cleanTerm(userInput);
  if (!cleanedInput) return "wrong";

  for (const syn of synonyms) {
    if (syn && checkRecallAnswer(cleanedInput, syn)) {
      return "synonym";
    }
  }

  const cleanedTarget = cleanTerm(targetWord);
  if (cleanedTarget.length >= 5 && levenshtein(cleanedInput, cleanedTarget) === 1) {
    return "typo";
  }

  return "wrong";
}

export type VietnameseMeaningMatchResult = {
  status: "exact" | "partial" | "wrong";
  isCorrect: boolean;
  matchedCount: number;
  totalTargetWords: number;
  matchPct: number;
  bestClause: string;
  userWordCount: number;
  clauseBreakdown: { word: string; matched: boolean }[];
  usedAccentInsensitive: boolean;
};

function stripViDiacritics(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

function normalizeViText(s: string): string {
  return s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[“”"'‘’`()\[\]{}<>.,;:!?/\\|—–\-_+*=~@#$%^&]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeVi(s: string): string[] {
  const normalized = normalizeViText(s);
  return normalized ? normalized.split(" ").filter(Boolean) : [];
}

function splitVietnameseMeaningClauses(meaningVi: string, definitionEn = ""): string[] {
  const source = meaningVi.trim() || definitionEn.trim();
  if (!source) return [];

  const rawParts = source
    .split(/[,;\n/|]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const candidates: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (text: string) => {
    const tokens = tokenizeVi(text);
    if (tokens.length === 0) return;
    const key = tokens.join(" ");
    if (!seen.has(key)) {
      seen.add(key);
      candidates.push(text.trim());
    }
  };

  for (const part of rawParts) {
    pushUnique(part);
    const withoutParens = part.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
    if (withoutParens && withoutParens !== part) {
      pushUnique(withoutParens);
    }
  }

  return candidates;
}

/**
 * Đối chiếu câu trả lời nghĩa tiếng Việt của người dùng với nghĩa trong từ điển:
 * - Tách nhiều vế nghĩa (ngăn cách bởi dấu phẩy, chấm phẩy, gạch chéo)
 * - Hỗ trợ cả gõ có dấu đầy đủ lẫn không dấu
 * - Trả về số từ trùng, % khớp theo vế gần nhất và danh sách từ khớp/thiếu
 */
export function checkVietnameseMeaningMatch(
  userInput: string,
  meaningVi: string,
  definitionEn = ""
): VietnameseMeaningMatchResult {
  const clauses = splitVietnameseMeaningClauses(meaningVi, definitionEn);
  const fallbackClause = clauses[0] ?? (meaningVi.trim() || definitionEn.trim());
  const userTokens = tokenizeVi(userInput);

  if (clauses.length === 0 || userTokens.length === 0) {
    const fallbackTokens = tokenizeVi(fallbackClause);
    return {
      status: "wrong",
      isCorrect: false,
      matchedCount: 0,
      totalTargetWords: fallbackTokens.length,
      matchPct: 0,
      bestClause: fallbackClause,
      userWordCount: userTokens.length,
      clauseBreakdown: fallbackTokens.map((word) => ({ word, matched: false })),
      usedAccentInsensitive: false,
    };
  }

  const userExactSet = new Set(userTokens);
  const userNoAccentSet = new Set(userTokens.map(stripViDiacritics));

  type CandidateScore = {
    clause: string;
    totalTargetWords: number;
    matchedCount: number;
    exactAccentCount: number;
    matchPct: number;
    isCorrect: boolean;
    clauseBreakdown: { word: string; matched: boolean }[];
  };

  let best: CandidateScore | null = null;

  for (const clause of clauses) {
    const clauseTokens = tokenizeVi(clause);
    if (clauseTokens.length === 0) continue;

    let matchedCount = 0;
    let exactAccentCount = 0;
    const clauseBreakdown = clauseTokens.map((word) => {
      const exactHit = userExactSet.has(word);
      const noAccentHit = exactHit || userNoAccentSet.has(stripViDiacritics(word));
      if (noAccentHit) matchedCount += 1;
      if (exactHit) exactAccentCount += 1;
      return { word, matched: noAccentHit };
    });

    const totalTargetWords = clauseTokens.length;
    const matchPct = Math.round((matchedCount / totalTargetWords) * 100);
    const isFullMatch = matchedCount === totalTargetWords;
    const isThresholdMatch =
      totalTargetWords >= 3 && matchedCount >= 2 && matchPct >= 65;
    const antiSpamOk =
      userTokens.length <= Math.max(6, totalTargetWords * 2) ||
      matchedCount / userTokens.length >= 0.35;
    const isCorrect = (isFullMatch || isThresholdMatch) && antiSpamOk;

    const current: CandidateScore = {
      clause,
      totalTargetWords,
      matchedCount,
      exactAccentCount,
      matchPct,
      isCorrect,
      clauseBreakdown,
    };

    if (!best) {
      best = current;
      continue;
    }

    if (current.isCorrect !== best.isCorrect) {
      if (current.isCorrect) best = current;
      continue;
    }
    if (current.matchPct !== best.matchPct) {
      if (current.matchPct > best.matchPct) best = current;
      continue;
    }
    if (current.matchedCount !== best.matchedCount) {
      if (current.matchedCount > best.matchedCount) best = current;
      continue;
    }
    if (current.exactAccentCount > best.exactAccentCount) {
      best = current;
    }
  }

  if (!best) {
    return {
      status: "wrong",
      isCorrect: false,
      matchedCount: 0,
      totalTargetWords: 0,
      matchPct: 0,
      bestClause: fallbackClause,
      userWordCount: userTokens.length,
      clauseBreakdown: [],
      usedAccentInsensitive: false,
    };
  }

  const status: VietnameseMeaningMatchResult["status"] = best.isCorrect
    ? "exact"
    : best.matchedCount > 0
      ? "partial"
      : "wrong";

  return {
    status,
    isCorrect: best.isCorrect,
    matchedCount: best.matchedCount,
    totalTargetWords: best.totalTargetWords,
    matchPct: best.matchPct,
    bestClause: best.clause,
    userWordCount: userTokens.length,
    clauseBreakdown: best.clauseBreakdown,
    usedAccentInsensitive:
      best.matchedCount > 0 && best.exactAccentCount < best.matchedCount,
  };
}

function maskViWordFirstChar(word: string): string {
  const chars = Array.from(word);
  if (chars.length <= 1) return word;
  return `${chars[0]}${"_".repeat(chars.length - 1)}`;
}

function maskViWordFirstAndLast(word: string): string {
  const chars = Array.from(word);
  if (chars.length <= 2) return maskViWordFirstChar(word);
  return `${chars[0]}${"_".repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

/**
 * Tạo gợi ý 3 nấc theo từng từ cho nghĩa tiếng Việt:
 * - Nấc 1: chỉ hiện chữ cái đầu của mỗi tiếng (ví dụ "s___  l___ (2 từ)")
 * - Nấc 2: mở khoảng 50% số từ đầu (ví dụ "sinh  l___ (2 từ)")
 * - Nấc 3: mở gần hết các từ, giữ từ cuối (ví dụ "sinh  l_i (2 từ)" hoặc "mang lại lợi  n____ (4 từ)")
 */
export function getVietnameseMeaningHint(
  meaningVi: string,
  level: 1 | 2 | 3,
  definitionEn = ""
): string {
  const clauses = splitVietnameseMeaningClauses(meaningVi, definitionEn);
  const firstClause = clauses[0] ?? (meaningVi.trim() || definitionEn.trim());
  const tokens = tokenizeVi(firstClause);
  if (tokens.length === 0) return "";

  const total = tokens.length;
  const masked = tokens
    .map((part, idx) => {
      if (level === 1) {
        return maskViWordFirstChar(part);
      }
      if (level === 2) {
        if (total === 1) return maskViWordFirstAndLast(part);
        const revealCount = Math.max(1, Math.floor(total / 2));
        return idx < revealCount ? part : maskViWordFirstChar(part);
      }
      // level === 3
      if (total === 1) return maskViWordFirstAndLast(part);
      if (idx < total - 1) return part;
      return total === 2 ? maskViWordFirstAndLast(part) : maskViWordFirstChar(part);
    })
    .join("  ");

  return `${masked} (${total} từ)`;
}

export type EnrollResult = {
  enrolled: number;
  deferred: number;
  totalRequested: number;
  scheduledFromDay?: string;
};

export function normalizeSrsWord(word: string): string {
  return word.trim().toLowerCase();
}

export type EnrollCandidateWord = {
  id: number;
  lemma: string;
};

/**
 * Chuẩn hóa từ về chữ thường (trim().toLowerCase()) để bỏ qua các từ đã tồn tại
 * trong reviews (hoặc trùng trong chính batch đầu vào) kể cả khi khác hoa/thường
 * hoặc dư khoảng trắng.
 */
export function filterEnrollCandidatesByNormalizedLemma(
  candidates: EnrollCandidateWord[],
  existingWordIds: Iterable<number>,
  existingLemmas: Iterable<string>
): {
  acceptedIds: number[];
  skippedDuplicateIds: number[];
} {
  const seenIds = new Set<number>();
  for (const rawId of existingWordIds) {
    const id = Number(rawId);
    if (Number.isFinite(id) && id > 0) seenIds.add(id);
  }

  const seenNormalized = new Set<string>();
  for (const rawLemma of existingLemmas) {
    const norm = normalizeSrsWord(String(rawLemma ?? ""));
    if (norm) seenNormalized.add(norm);
  }

  const acceptedIds: number[] = [];
  const skippedDuplicateIds: number[] = [];

  for (const item of candidates) {
    const id = Number(item.id);
    if (!Number.isFinite(id) || id <= 0) continue;
    const norm = normalizeSrsWord(String(item.lemma ?? ""));

    if (seenIds.has(id) || (norm && seenNormalized.has(norm))) {
      skippedDuplicateIds.push(id);
      continue;
    }

    seenIds.add(id);
    if (norm) seenNormalized.add(norm);
    acceptedIds.push(id);
  }

  return { acceptedIds, skippedDuplicateIds };
}

export type EnrollWordsOptions = {
  priority?: SrsSourcePriority;
  candidateWords?: Array<{ id: number; word?: string; lemma?: string }>;
  existingWords?: string[];
};

export async function enrollWordsInSrs(
  wordIds: number[],
  options: EnrollWordsOptions = {}
): Promise<EnrollResult> {
  const uniqueIds = Array.from(new Set(wordIds.map(Number))).filter(
    (id) => Number.isFinite(id) && id > 0
  );
  if (uniqueIds.length === 0) return { enrolled: 0, deferred: 0, totalRequested: 0 };

  let idsToSend = uniqueIds;
  if (options.candidateWords?.length || options.existingWords?.length) {
    const lemmaById = new Map<number, string>();
    for (const cw of options.candidateWords ?? []) {
      const id = Number(cw.id);
      const raw = cw.lemma ?? cw.word ?? "";
      if (Number.isFinite(id) && id > 0 && raw) {
        lemmaById.set(id, raw);
      }
    }
    const candidates: EnrollCandidateWord[] = uniqueIds.map((id) => ({
      id,
      lemma: lemmaById.get(id) ?? "",
    }));
    const { acceptedIds } = filterEnrollCandidatesByNormalizedLemma(
      candidates,
      [],
      options.existingWords ?? []
    );
    idsToSend = acceptedIds;
  }

  if (idsToSend.length === 0) {
    return { enrolled: 0, deferred: 0, totalRequested: uniqueIds.length };
  }

  const priority = normalizeSrsPriority(options.priority, SRS_SOURCE_PRIORITY.AGENT);

  const res = await fetch("/api/reviews", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ wordIds: idsToSend, priority }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Không chuyển được từ vào ôn tập");
  return {
    enrolled: Number(json.enrolled ?? 0),
    deferred: Number(json.deferred ?? 0),
    totalRequested: Number(json.totalRequested ?? uniqueIds.length),
    scheduledFromDay: json.scheduledFromDay,
  };
}

export type EnrolledSrsSet = {
  wordIds: number[];
  lemmas: string[];
};

/**
 * Lọc bỏ những từ đã tồn tại trong SRS của user (khớp theo id hoặc lemma chuẩn hóa trim().toLowerCase()).
 */
export function filterUnenrolledSrsWords<
  T extends { id: number; word?: string; lemma?: string },
>(words: T[], enrolled: EnrolledSrsSet): T[] {
  if (words.length === 0) return [];
  const candidates: EnrollCandidateWord[] = words.map((w) => ({
    id: Number(w.id),
    lemma: String(w.lemma ?? w.word ?? ""),
  }));
  const { acceptedIds } = filterEnrollCandidatesByNormalizedLemma(
    candidates,
    enrolled.wordIds,
    enrolled.lemmas
  );
  const acceptedSet = new Set(acceptedIds);
  return words.filter((w) => acceptedSet.has(Number(w.id)));
}

export async function fetchEnrolledSrsSet(): Promise<EnrolledSrsSet> {
  const res = await fetch("/api/reviews?scope=enrolled", { cache: "no-store" });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || "Không kiểm tra được danh sách từ đã có trong SRS");
  }
  return {
    wordIds: Array.isArray(json.enrolledWordIds)
      ? json.enrolledWordIds.map(Number).filter((n: number) => Number.isFinite(n) && n > 0)
      : [],
    lemmas: Array.isArray(json.enrolledLemmas)
      ? json.enrolledLemmas.map((s: unknown) => normalizeSrsWord(String(s ?? ""))).filter(Boolean)
      : [],
  };
}

export async function clearAllReviews(): Promise<void> {
  const res = await fetch("/api/reviews", { method: "DELETE" });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Không xoá được danh sách ôn tập");
}
