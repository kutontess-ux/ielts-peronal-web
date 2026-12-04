"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CharacterLoader } from "@/components/CharacterLoader";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Lightbulb,
  Loader2,
  NotebookPen,
  PartyPopper,
  PauseCircle,
  PlusCircle,
  Repeat,
  Settings2,
  Sparkles,
  Trash2,
  Volume2,
  X,
  XCircle,
} from "lucide-react";
import { ReviewOverview } from "./ReviewOverview";
import { levelColor, type Word } from "@/lib/mock";
import { notifyDueUpdated, updateDueSummaryCache } from "@/lib/due-events";
import { useMe } from "@/lib/use-me";
import { speakVietnamese, speakWord as speakTts } from "@/lib/tts";
import { VoiceSettingsButton } from "@/components/VoiceSettingsModal";
import { FONT_OPTIONS, useAppFont } from "@/lib/font";
import {
  checkRecallSoftMatch,
  checkVietnameseMeaningMatch,
  clearAllReviews,
  computeAnswerCharCount,
  computeFsrsReview,
  createEmptyFsrsStageCounts,
  DEFAULT_USER_SETTINGS,
  EASY_SUGGEST_MAX_MS_PER_CHAR,
  getCardExample,
  getProgressiveWordHint,
  getVietnameseMeaningHint,
  maskWordInExample,
  Rating,
  resolveReviewDowngradeReason,
  shouldRecommendEasy,
  splitExampleSentences,
  State,
  USER_SETTINGS_LIMITS,
  type FsrsCardSnapshot,
  type FsrsRating,
  type FsrsStageCounts,
  type ReviewDowngradeReason,
  type UserSettings,
  type VietnameseMeaningMatchResult,
} from "@/lib/srs";
import type { ReviewWord } from "@/app/api/reviews/route";

type SessionItem = ReviewWord & {
  isRetryInSession?: boolean;
};

type PromptSide = "meaning" | "word";
type DirectionPreference = "auto" | PromptSide;
type AnswerMode = "type" | "choice" | "mixed";

type ChoiceOption = {
  id: number;
  label: string;
  sub?: string;
  isCorrect: boolean;
};

type LeechPersonalNote = {
  note: string;
  customExample: string;
};

type FeedbackState = {
  isCorrect: boolean;
  isTypo: boolean;
  usedHint: boolean;
  responseMs: number;
  charCount: number;
  mode: "type" | "choice";
  direction: "L2_TO_L1" | "L1_TO_L2";
  ratingRaw: FsrsRating;
  defaultRating: FsrsRating;
  downgradeReason: ReviewDowngradeReason;
  nextLabel: string;
  nextScheduledDays: number;
  easyLabel: string | null;
  canChooseEasy: boolean;
  recommendEasy: boolean;
  nextCardSnapshot: FsrsCardSnapshot;
  easyCardSnapshot: FsrsCardSnapshot | null;
  typed: string;
  wasRetry: boolean;
  meaningMatch?: VietnameseMeaningMatchResult;
} | null;

const DIRECTION_PREF_KEY = "ielts_review_direction_pref_v2";
const ANSWER_MODE_KEY = "ielts_review_answer_mode_v1";
const REVIEW_SESSION_KEY = "ielts_review_session_v2";
const LEGACY_REVIEW_SESSION_KEY = "ielts_review_session_v1";
const LEECH_NOTES_KEY = "ielts_leech_notes_v1";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

type StoredReviewSession = {
  queue: SessionItem[];
  reviewedInSession: number;
  correctInSession: number;
  updatedAt: number;
};

function loadReviewSession(): StoredReviewSession | null {
  if (typeof window === "undefined") return null;
  try {
    localStorage.removeItem(LEGACY_REVIEW_SESSION_KEY);
    const raw = localStorage.getItem(REVIEW_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredReviewSession>;
    if (
      !Array.isArray(parsed.queue) ||
      parsed.queue.length === 0 ||
      typeof parsed.updatedAt !== "number" ||
      Date.now() - parsed.updatedAt > SESSION_TTL_MS ||
      typeof parsed.queue[0]?.stability !== "number"
    ) {
      localStorage.removeItem(REVIEW_SESSION_KEY);
      return null;
    }
    return {
      queue: parsed.queue,
      reviewedInSession: Number(parsed.reviewedInSession ?? 0),
      correctInSession: Number(parsed.correctInSession ?? 0),
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return null;
  }
}

function saveReviewSession(data: StoredReviewSession): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(REVIEW_SESSION_KEY, JSON.stringify(data));
  } catch {
    // bỏ qua nếu trình duyệt chặn localStorage
  }
}

function clearReviewSession(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(REVIEW_SESSION_KEY);
  } catch {
    // bỏ qua
  }
}

function loadLeechNotes(): Record<number, LeechPersonalNote> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(LEECH_NOTES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, LeechPersonalNote>;
    return parsed ?? {};
  } catch {
    return {};
  }
}

function saveLeechNotes(notes: Record<number, LeechPersonalNote>): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LEECH_NOTES_KEY, JSON.stringify(notes));
  } catch {
    // bỏ qua
  }
}

function getFsrsStateBadge(card: SessionItem): { label: string; cls: string } {
  if (card.state === State.New) {
    return {
      label: "Mới (New)",
      cls: "bg-slate-500/15 text-slate-700 dark:text-slate-300",
    };
  }
  if (card.state === State.Learning || card.state === State.Relearning) {
    return {
      label: card.state === State.Relearning ? "Ôn lại (Relearning)" : "Đang học (Learning)",
      cls: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
    };
  }
  const s = Number(card.stability ?? 0);
  const rPct = Math.round((card.retrievability ?? 0) * 100);
  if (s >= 21) {
    return {
      label: `Thành thạo · S=${s.toFixed(0)}d · R=${rPct}%`,
      cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    };
  }
  return {
    label: `Review · S=${s.toFixed(1)}d · R=${rPct}%`,
    cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  };
}

function buildChoiceOptions(
  card: SessionItem,
  pool: Word[],
  queue: SessionItem[],
  promptSide: PromptSide
): ChoiceOption[] {
  const candidates = new Map<number, { word: string; vi: string; pos: string; level: string }>();
  for (const w of pool) {
    if (w.id !== card.id) {
      candidates.set(w.id, { word: w.word, vi: w.vi, pos: w.pos, level: w.level });
    }
  }
  for (const q of queue) {
    if (q.id !== card.id && !candidates.has(q.id)) {
      candidates.set(q.id, { word: q.word, vi: q.vi, pos: q.pos, level: q.level });
    }
  }

  const all = Array.from(candidates.entries())
    .map(([id, item]) => ({ id, ...item }))
    .filter((item) => (promptSide === "meaning" ? Boolean(item.word) : Boolean(item.vi)));

  const scored = all.sort((a, b) => {
    const sa = (a.pos === card.pos ? 2 : 0) + (a.level === card.level ? 1 : 0);
    const sb = (b.pos === card.pos ? 2 : 0) + (b.level === card.level ? 1 : 0);
    if (sb !== sa) return sb - sa;
    return ((a.id * 37 + card.id * 13) % 97) - ((b.id * 37 + card.id * 13) % 97);
  });

  const distractors: ChoiceOption[] = scored.slice(0, 3).map((d) => ({
    id: d.id,
    label: promptSide === "meaning" ? d.word : d.vi,
    sub: promptSide === "meaning" ? d.pos || undefined : undefined,
    isCorrect: false,
  }));

  const correctOpt: ChoiceOption = {
    id: card.id,
    label: promptSide === "meaning" ? card.word : card.vi || card.en,
    sub: promptSide === "meaning" ? card.pos || undefined : undefined,
    isCorrect: true,
  };

  const combined = [correctOpt, ...distractors];
  for (let i = combined.length - 1; i > 0; i--) {
    const j = (card.id * 17 + i * 31) % (i + 1);
    [combined[i], combined[j]] = [combined[j], combined[i]];
  }
  return combined;
}

function snapshotToCardUpdate(snap: FsrsCardSnapshot) {
  return {
    state: snap.state,
    stability: snap.stability,
    difficulty: snap.difficulty,
    elapsed_days: snap.elapsed_days,
    scheduled_days: snap.scheduled_days,
    reps: snap.reps,
    lapses: snap.lapses,
    last_review: snap.last_review.toISOString(),
    next_review_at: snap.next_review_at.toISOString(),
    is_leech: snap.is_leech,
  };
}

type CachedReviewOverview = {
  words: SessionItem[];
  dueCount: number;
  dueReviewCount: number;
  newAvailableCount: number;
  allowedNew: number;
  newStudiedToday: number;
  dailyNewLimit: number;
  newCardsPaused: boolean;
  canLearnExtraNew: boolean;
  leechCount: number;
  totalOverdueCount: number;
  reviewedToday: number;
  dailyReviewLimit: number;
  dailyLimitRemaining: number;
  enrolledCount: number;
  totalWords: number;
  fsrsStageCounts: FsrsStageCounts;
  settings: UserSettings;
};

let cachedReviewOverview: CachedReviewOverview | null = null;
let cachedWordPool: Word[] | null = null;

export default function Review() {
  const { isAdmin } = useMe();
  const [queue, setQueue] = useState<SessionItem[]>(() => cachedReviewOverview?.words ?? []);
  const [wordPool, setWordPool] = useState<Word[]>(() => cachedWordPool ?? []);
  const [dueCount, setDueCount] = useState(() => cachedReviewOverview?.dueCount ?? 0);
  const [dueReviewCount, setDueReviewCount] = useState(
    () => cachedReviewOverview?.dueReviewCount ?? 0
  );
  const [newAvailableCount, setNewAvailableCount] = useState(
    () => cachedReviewOverview?.newAvailableCount ?? 0
  );
  const [allowedNew, setAllowedNew] = useState(() => cachedReviewOverview?.allowedNew ?? 0);
  const [newStudiedToday, setNewStudiedToday] = useState(
    () => cachedReviewOverview?.newStudiedToday ?? 0
  );
  const [dailyNewLimit, setDailyNewLimit] = useState(
    () => cachedReviewOverview?.dailyNewLimit ?? DEFAULT_USER_SETTINGS.daily_new_limit
  );
  const [newCardsPaused, setNewCardsPaused] = useState(
    () => cachedReviewOverview?.newCardsPaused ?? false
  );
  const [canLearnExtraNew, setCanLearnExtraNew] = useState(
    () => cachedReviewOverview?.canLearnExtraNew ?? false
  );
  const [leechCount, setLeechCount] = useState(() => cachedReviewOverview?.leechCount ?? 0);
  const [totalOverdueCount, setTotalOverdueCount] = useState(
    () => cachedReviewOverview?.totalOverdueCount ?? 0
  );
  const [reviewedToday, setReviewedToday] = useState(
    () => cachedReviewOverview?.reviewedToday ?? 0
  );
  const [dailyReviewLimit, setDailyReviewLimit] = useState(
    () => cachedReviewOverview?.dailyReviewLimit ?? DEFAULT_USER_SETTINGS.daily_review_limit
  );
  const [dailyLimitRemaining, setDailyLimitRemaining] = useState(
    () => cachedReviewOverview?.dailyLimitRemaining ?? DEFAULT_USER_SETTINGS.daily_review_limit
  );
  const [enrolledCount, setEnrolledCount] = useState(
    () => cachedReviewOverview?.enrolledCount ?? 0
  );
  const [totalWords, setTotalWords] = useState(() => cachedReviewOverview?.totalWords ?? 0);
  const [fsrsStageCounts, setFsrsStageCounts] = useState<FsrsStageCounts>(
    () => cachedReviewOverview?.fsrsStageCounts ?? createEmptyFsrsStageCounts()
  );
  const [settings, setSettings] = useState<UserSettings>(
    () => cachedReviewOverview?.settings ?? DEFAULT_USER_SETTINGS
  );

  const [loading, setLoading] = useState(() => !cachedReviewOverview);
  const [viewMode, setViewMode] = useState<"overview" | "session">("overview");
  const [startingSession, setStartingSession] = useState(false);
  const [loadingExtraNew, setLoadingExtraNew] = useState(false);
  const [saving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [errMsg, setErrMsg] = useState("");

  // Active Recall state
  const [directionPref, setDirectionPref] = useState<DirectionPreference>("auto");
  const [cardDirectionOverride, setCardDirectionOverride] = useState<PromptSide | null>(null);
  const [answerMode, setAnswerMode] = useState<AnswerMode>("type");
  const [typed, setTyped] = useState("");
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2 | 3>(0);
  const [softHintMsg, setSoftHintMsg] = useState("");
  const [selfGradeMode, setSelfGradeMode] = useState(false);
  const [revealedMeaning, setRevealedMeaning] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState>(null);
  const [reviewedInSession, setReviewedInSession] = useState(0);
  const [correctInSession, setCorrectInSession] = useState(0);

  // Leech notes & modal state
  const [leechNotes, setLeechNotes] = useState<Record<number, LeechPersonalNote>>({});
  const [leechModalWord, setLeechModalWord] = useState<SessionItem | null>(null);
  const [draftLeechNote, setDraftLeechNote] = useState("");
  const [draftLeechExample, setDraftLeechExample] = useState("");
  const [savingLeech, setSavingLeech] = useState(false);

  // Settings modal state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { font, setAppFont } = useAppFont();
  const [draftSettings, setDraftSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const advancingRef = useRef(false);
  const cardShownAtRef = useRef<number>(0);

  const updateDirectionPref = useCallback((next: DirectionPreference) => {
    setDirectionPref(next);
    setCardDirectionOverride(null);
    setHintLevel(0);
    setSoftHintMsg("");
    setSelfGradeMode(false);
    setRevealedMeaning(false);
    setTyped("");
    try {
      localStorage.setItem(DIRECTION_PREF_KEY, next);
    } catch {
      // bỏ qua
    }
  }, []);

  const updateAnswerMode = useCallback((next: AnswerMode) => {
    setAnswerMode(next);
    setHintLevel(0);
    setSoftHintMsg("");
    setSelfGradeMode(false);
    setRevealedMeaning(false);
    try {
      localStorage.setItem(ANSWER_MODE_KEY, next);
    } catch {
      // bỏ qua
    }
  }, []);

  const applyReviewsPayload = useCallback(
    (j: Record<string, unknown>, options?: { forceUseServerWords?: boolean; switchToSession?: boolean }) => {
      const serverWords = (j.words ?? []) as SessionItem[];
      const savedSession = options?.forceUseServerWords ? null : loadReviewSession();

      if (savedSession && savedSession.queue.length > 0) {
        setQueue(savedSession.queue);
        const pendingNonRetry = savedSession.queue.filter(
          (item) => !item.isRetryInSession
        ).length;
        setDueCount(Math.max(Number(j.dueCount ?? 0), pendingNonRetry));
        setReviewedInSession(savedSession.reviewedInSession);
        setCorrectInSession(savedSession.correctInSession);
      } else {
        setQueue(serverWords);
        setDueCount(Number(j.dueCount ?? serverWords.length));
        setReviewedInSession(0);
        setCorrectInSession(0);
      }

      setDueReviewCount(Number(j.dueReviewCount ?? 0));
      setNewAvailableCount(Number(j.newAvailableCount ?? 0));
      setAllowedNew(Number(j.allowedNew ?? 0));
      setNewStudiedToday(Number(j.newStudiedToday ?? 0));
      setDailyNewLimit(Number(j.dailyNewLimit ?? DEFAULT_USER_SETTINGS.daily_new_limit));
      setNewCardsPaused(Boolean(j.newCardsPaused));
      setCanLearnExtraNew(Boolean(j.canLearnExtraNew));
      setLeechCount(Number(j.leechCount ?? 0));
      setTotalOverdueCount(Number(j.totalOverdueCount ?? j.dueCount ?? 0));
      setReviewedToday(Number(j.reviewedToday ?? 0));
      setDailyReviewLimit(Number(j.dailyReviewLimit ?? DEFAULT_USER_SETTINGS.daily_review_limit));
      setDailyLimitRemaining(Number(j.dailyLimitRemaining ?? 0));
      setEnrolledCount(Number(j.enrolledCount ?? 0));
      setTotalWords(Number(j.totalWords ?? 0));
      if (j.fsrsStageCounts) {
        setFsrsStageCounts(j.fsrsStageCounts as FsrsStageCounts);
      }
      if (j.settings) {
        setSettings(j.settings as UserSettings);
        setDraftSettings(j.settings as UserSettings);
      }
      setCardDirectionOverride(null);
      setTyped("");
      setHintLevel(0);
      setSoftHintMsg("");
      setSelfGradeMode(false);
      setRevealedMeaning(false);
      setFeedback(null);
      if (options?.switchToSession) {
        setViewMode("session");
      }
    },
    []
  );

  const load = useCallback(async () => {
    if (!cachedReviewOverview) {
      setLoading(true);
    }
    setErrMsg("");
    try {
      const [r, wRes] = await Promise.all([
        fetch("/api/reviews", { cache: "no-store" }),
        cachedWordPool ? Promise.resolve(null) : fetch("/api/words?scope=pool", { cache: "no-store" }),
      ]);
      if (r.ok) {
        const j = await r.json();
        const nextDueCount = Number(j.dueCount ?? 0);
        const nextTotalWords = Number(j.totalWords ?? 0);
        const nextStageCounts = (j.fsrsStageCounts as FsrsStageCounts | undefined) ?? createEmptyFsrsStageCounts();
        cachedReviewOverview = {
          words: (j.words ?? []) as SessionItem[],
          dueCount: nextDueCount,
          dueReviewCount: Number(j.dueReviewCount ?? 0),
          newAvailableCount: Number(j.newAvailableCount ?? 0),
          allowedNew: Number(j.allowedNew ?? 0),
          newStudiedToday: Number(j.newStudiedToday ?? 0),
          dailyNewLimit: Number(j.dailyNewLimit ?? DEFAULT_USER_SETTINGS.daily_new_limit),
          newCardsPaused: Boolean(j.newCardsPaused),
          canLearnExtraNew: Boolean(j.canLearnExtraNew),
          leechCount: Number(j.leechCount ?? 0),
          totalOverdueCount: Number(j.totalOverdueCount ?? nextDueCount),
          reviewedToday: Number(j.reviewedToday ?? 0),
          dailyReviewLimit: Number(j.dailyReviewLimit ?? DEFAULT_USER_SETTINGS.daily_review_limit),
          dailyLimitRemaining: Number(j.dailyLimitRemaining ?? 0),
          enrolledCount: Number(j.enrolledCount ?? 0),
          totalWords: nextTotalWords,
          fsrsStageCounts: nextStageCounts,
          settings: (j.settings as UserSettings | undefined) ?? DEFAULT_USER_SETTINGS,
        };
        updateDueSummaryCache({
          dueCount: nextDueCount,
          totalWords: nextTotalWords,
          masteredCount: Number(j.masteredCount ?? nextStageCounts.mastered ?? 0),
        });
        applyReviewsPayload(j);
      } else {
        const j = await r.json().catch(() => ({}));
        setErrMsg(j.error || "Không tải được dữ liệu ôn tập");
      }
      if (wRes && wRes.ok) {
        const wJson = await wRes.json();
        const pool = (wJson.words ?? []) as Word[];
        cachedWordPool = pool;
        setWordPool(pool);
      }
    } finally {
      setLoading(false);
    }
  }, [applyReviewsPayload]);

  const handleLearnExtraNew = useCallback(async () => {
    if (loadingExtraNew) return;
    setLoadingExtraNew(true);
    setErrMsg("");
    try {
      clearReviewSession();
      const res = await fetch("/api/reviews?extraNew=1", { cache: "no-store" });
      const j = await res.json();
      if (!res.ok) {
        throw new Error(j.error || "Không thể nạp thêm 5 từ mới");
      }
      applyReviewsPayload(j, { forceUseServerWords: true, switchToSession: true });
    } catch (e) {
      setErrMsg((e as Error).message);
    } finally {
      setLoadingExtraNew(false);
    }
  }, [loadingExtraNew, applyReviewsPayload]);

  useEffect(() => {
    if (loading) return;
    if (queue.length === 0) {
      clearReviewSession();
    } else if (reviewedInSession > 0) {
      saveReviewSession({
        queue,
        reviewedInSession,
        correctInSession,
        updatedAt: Date.now(),
      });
    }
  }, [loading, queue, reviewedInSession, correctInSession]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      try {
        const savedDir = localStorage.getItem(DIRECTION_PREF_KEY);
        if (savedDir === "auto" || savedDir === "word" || savedDir === "meaning") {
          setDirectionPref(savedDir);
        }
        const savedMode = localStorage.getItem(ANSWER_MODE_KEY);
        if (savedMode === "type" || savedMode === "choice" || savedMode === "mixed") {
          setAnswerMode(savedMode);
        }
        setLeechNotes(loadLeechNotes());
      } catch {
        // bỏ qua
      }
      void load();
    });
    return () => cancelAnimationFrame(id);
  }, [load]);

  const card = queue[0];

  // Phân tầng chiều truy xuất tự động:
  // stability < 7 -> L2_TO_L1 ("word": hiện tiếng Anh, nhớ nghĩa)
  // stability >= 7 -> L1_TO_L2 ("meaning": hiện nghĩa + Cloze, gõ tiếng Anh)
  const autoPromptSide: PromptSide = card
    ? (card.stability ?? 0) >= 7
      ? "meaning"
      : "word"
    : "word";

  const promptSide: PromptSide =
    cardDirectionOverride ??
    (directionPref === "auto" ? autoPromptSide : directionPref);

  const effectiveAnswerMode: "type" | "choice" =
    answerMode === "mixed"
      ? reviewedInSession % 2 === 0
        ? "choice"
        : "type"
      : answerMode;

  // Bắt đầu đếm thời gian phản hồi responseMs khi thẻ mới xuất hiện
  useEffect(() => {
    if (viewMode === "session" && card && !feedback) {
      cardShownAtRef.current = Date.now();
    }
  }, [viewMode, card, feedback]);

  useEffect(() => {
    if (
      viewMode === "session" &&
      card &&
      !feedback &&
      effectiveAnswerMode === "type" &&
      (promptSide === "meaning" || !selfGradeMode)
    ) {
      inputRef.current?.focus();
    }
  }, [viewMode, card, feedback, effectiveAnswerMode, promptSide, selfGradeMode]);

  const activeExample = useMemo(() => {
    if (!card) return "";
    const personal = leechNotes[card.id]?.customExample?.trim();
    if (personal) {
      const customList = splitExampleSentences(personal);
      return getCardExample({
        examples: customList,
        reps: card.reps ?? 0,
      });
    }
    return getCardExample({
      example: card.example,
      examples: card.examples,
      reps: card.reps ?? 0,
    });
  }, [card, leechNotes]);

  const activeLeechNote = card ? leechNotes[card.id]?.note?.trim() ?? "" : "";

  const startSession = useCallback(async () => {
    if (startingSession) return;
    if (queue.length > 0) {
      setViewMode("session");
      return;
    }
    setStartingSession(true);
    try {
      await load();
      setViewMode("session");
    } finally {
      setStartingSession(false);
    }
  }, [startingSession, queue.length, load]);

  const backToOverview = useCallback(() => {
    setViewMode("overview");
    void load();
  }, [load]);

  const speakWord = useCallback((word: string) => {
    speakTts(word);
  }, []);

  const handleClearAll = async () => {
    if (clearing) return;
    const answer = window.prompt(
      `CẢNH BÁO: Thao tác này sẽ xoá toàn bộ ${enrolledCount} từ khỏi danh sách ôn tập và MẤT HẾT tiến độ lẫn lịch sử ôn tập của chúng (từ vựng trong Kho vẫn giữ nguyên).\n\nNhập chính xác chữ XOA để xác nhận:`
    );
    if (answer?.trim().toUpperCase() !== "XOA") {
      return;
    }
    setClearing(true);
    setErrMsg("");
    try {
      await clearAllReviews();
      clearReviewSession();
      setQueue([]);
      setDueCount(0);
      setDueReviewCount(0);
      setTotalOverdueCount(0);
      setEnrolledCount(0);
      setFsrsStageCounts(createEmptyFsrsStageCounts());
      setFeedback(null);
      setTyped("");
      setSettingsOpen(false);
      notifyDueUpdated(0);
    } catch (e) {
      setErrMsg((e as Error).message);
    } finally {
      setClearing(false);
    }
  };

  const commitReviewToServer = useCallback(
    (
      targetCard: SessionItem,
      opts: {
        rating: FsrsRating;
        ratingRaw: FsrsRating;
        downgradeReason: ReviewDowngradeReason;
        charCount: number;
        mode: "type" | "choice";
        direction: "L2_TO_L1" | "L1_TO_L2";
        usedHint: boolean;
        responseMs: number;
      }
    ) => {
      const isRetry = Boolean(targetCard.isRetryInSession);
      const isCorrect = opts.rating >= Rating.Hard;
      setReviewedInSession((n) => n + 1);
      if (isCorrect) {
        setCorrectInSession((n) => n + 1);
        if (!isRetry) {
          const nextDue = Math.max(0, dueCount - 1);
          setReviewedToday((n) => n + 1);
          setDueCount(nextDue);
          if (targetCard.state === State.New) {
            setNewStudiedToday((n) => n + 1);
          } else {
            setDueReviewCount((n) => Math.max(0, n - 1));
          }
          setTotalOverdueCount((c) => Math.max(0, c - 1));
          setDailyLimitRemaining((c) => Math.max(0, c - 1));
          notifyDueUpdated(nextDue);
        } else {
          const nextDue = Math.max(0, dueCount - 1);
          setDueCount(nextDue);
          setDueReviewCount((n) => Math.max(0, n - 1));
          notifyDueUpdated(nextDue);
        }
      }

      void fetch("/api/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wordId: targetCard.id,
          rating: opts.rating,
          ratingRaw: opts.ratingRaw,
          ratingFinal: opts.rating,
          downgradeReason: opts.downgradeReason,
          charCount: opts.charCount,
          isRetryInSession: isRetry,
          mode: opts.mode,
          direction: opts.direction,
          usedHint: opts.usedHint,
          responseMs: opts.responseMs,
        }),
      })
        .then(async (res) => {
          if (!res.ok) {
            const j = await res.json().catch(() => ({}));
            throw new Error(j.error || "Không lưu được kết quả ôn tập");
          }
        })
        .catch((e: Error) => {
          setErrMsg(e.message);
        });
    },
    [dueCount]
  );

  const submitDirect = useCallback(
    (
      isCorrect: boolean,
      displayLabel: string,
      opts?: {
        isTypo?: boolean;
        meaningMatch?: VietnameseMeaningMatchResult;
      }
    ) => {
      if (!card || feedback) return;
      const isRetry = Boolean(card.isRetryInSession);
      const usedHint = hintLevel > 0;
      const isTypo = Boolean(opts?.isTypo);
      const mode = effectiveAnswerMode;
      const direction: "L2_TO_L1" | "L1_TO_L2" =
        promptSide === "meaning" ? "L1_TO_L2" : "L2_TO_L1";
      const responseMs =
        cardShownAtRef.current > 0
          ? Math.max(0, Date.now() - cardShownAtRef.current)
          : 0;
      const charCount = computeAnswerCharCount({
        direction,
        word: card.word,
        mode,
        selfGradeMode,
        bestMeaningClause: opts?.meaningMatch?.bestClause,
        typed: displayLabel,
      });

      const ratingRaw: FsrsRating = isCorrect ? Rating.Good : Rating.Again;
      const downgradeReason = resolveReviewDowngradeReason({
        isCorrect,
        isRetryInSession: isRetry,
        usedHint,
        mode,
        isTypo,
      });

      let defaultRating: FsrsRating;
      if (!isCorrect) {
        defaultRating = Rating.Again;
      } else if (isRetry) {
        // Khi làm lại đúng trong phiên, gửi rating = 3 (Good) để đẩy ra khỏi phiên và hẹn 04:00 AM sáng hôm sau
        defaultRating = Rating.Good;
      } else if (usedHint || mode === "choice" || isTypo) {
        defaultRating = Rating.Hard;
      } else {
        defaultRating = Rating.Good;
      }

      const now = new Date();
      const computedDefault = computeFsrsReview(card, defaultRating, now);
      const canChooseEasy =
        isCorrect && !isRetry && mode === "type" && !usedHint && !isTypo;
      const computedEasy = canChooseEasy
        ? computeFsrsReview(card, Rating.Easy, now)
        : null;
      const recommendEasy =
        canChooseEasy &&
        shouldRecommendEasy({
          responseMs,
          charCount,
          reps: card.reps ?? 0,
        });

      advancingRef.current = false;
      setErrMsg("");
      setSoftHintMsg("");
      speakWord(card.word);
      setFeedback({
        isCorrect,
        isTypo,
        usedHint,
        responseMs,
        charCount,
        mode,
        direction,
        ratingRaw,
        defaultRating,
        downgradeReason,
        nextLabel: computedDefault.label,
        nextScheduledDays: computedDefault.scheduledDays,
        easyLabel: computedEasy ? computedEasy.label : null,
        canChooseEasy,
        recommendEasy,
        nextCardSnapshot: computedDefault.card,
        easyCardSnapshot: computedEasy ? computedEasy.card : null,
        typed: displayLabel,
        wasRetry: isRetry,
        meaningMatch: opts?.meaningMatch,
      });
    },
    [card, feedback, hintLevel, effectiveAnswerMode, promptSide, selfGradeMode, speakWord]
  );

  const submitAnswer = useCallback(
    (forceWrong = false) => {
      if (!card || saving || feedback) return;
      const trimmed = typed.trim();
      if (!forceWrong && !trimmed) return;

      if (!forceWrong) {
        const match = checkRecallSoftMatch(trimmed, card.word, card.synonyms ?? []);
        if (match === "synonym") {
          setSoftHintMsg(
            `Từ "${trimmed}" đồng nghĩa, nhưng thẻ này cần từ bắt đầu bằng "${card.word.slice(0, 1).toUpperCase()}..." — hãy thử gõ lại nhé!`
          );
          return;
        }
        if (match === "typo") {
          submitDirect(true, trimmed, { isTypo: true });
          return;
        }
        submitDirect(match === "exact", trimmed);
        return;
      }

      submitDirect(false, "(Không nhớ)");
    },
    [card, saving, feedback, typed, submitDirect]
  );

  const submitMeaningAnswer = useCallback(
    (forceWrong = false) => {
      if (!card || saving || feedback) return;
      const trimmed = typed.trim();
      if (!forceWrong && !trimmed) return;

      if (forceWrong) {
        const emptyMatch = checkVietnameseMeaningMatch("", card.vi, card.en);
        submitDirect(false, "(Không nhớ)", { meaningMatch: emptyMatch });
        return;
      }

      const result = checkVietnameseMeaningMatch(trimmed, card.vi, card.en);
      submitDirect(result.isCorrect, trimmed, { meaningMatch: result });
    },
    [card, saving, feedback, typed, submitDirect]
  );

  const advanceWithRating = useCallback(
    (
      chosenRating: FsrsRating,
      opts?: {
        overrideSnapshot?: FsrsCardSnapshot;
        ratingRaw?: FsrsRating;
        downgradeReason?: ReviewDowngradeReason;
      }
    ) => {
      if (!card || !feedback || advancingRef.current) return;
      advancingRef.current = true;

      const isWrong = chosenRating === Rating.Again;
      const snapshot =
        opts?.overrideSnapshot ??
        (chosenRating === Rating.Easy && feedback.easyCardSnapshot
          ? feedback.easyCardSnapshot
          : chosenRating === feedback.defaultRating
            ? feedback.nextCardSnapshot
            : computeFsrsReview(card, chosenRating, new Date()).card);

      commitReviewToServer(card, {
        rating: chosenRating,
        ratingRaw: opts?.ratingRaw ?? feedback.ratingRaw,
        downgradeReason: opts?.downgradeReason ?? feedback.downgradeReason,
        charCount: feedback.charCount,
        mode: feedback.mode,
        direction: feedback.direction,
        usedHint: feedback.usedHint,
        responseMs: feedback.responseMs,
      });

      setQueue((prev) => {
        const rest = prev.slice(1);
        if (isWrong) {
          const retryItem: SessionItem = {
            ...card,
            ...snapshotToCardUpdate(snapshot),
            isRetryInSession: true,
          };
          // Chèn lại vào vị trí cách ít nhất 5 thẻ nữa (hoặc cuối hàng đợi nếu còn < 5 thẻ)
          const insertAt = Math.min(rest.length, 5);
          return [...rest.slice(0, insertAt), retryItem, ...rest.slice(insertAt)];
        }
        return rest;
      });

      setCardDirectionOverride(null);
      setTyped("");
      setHintLevel(0);
      setSoftHintMsg("");
      setSelfGradeMode(false);
      setRevealedMeaning(false);
      setFeedback(null);
    },
    [card, feedback, commitReviewToServer]
  );

  const goNext = useCallback(() => {
    if (!card || !feedback) return;
    advanceWithRating(feedback.defaultRating, {
      overrideSnapshot: feedback.nextCardSnapshot,
      ratingRaw: feedback.ratingRaw,
      downgradeReason: feedback.downgradeReason,
    });
  }, [card, feedback, advanceWithRating]);

  const chooseEasyAndNext = useCallback(() => {
    if (!card || !feedback || !feedback.canChooseEasy) return;
    advanceWithRating(Rating.Easy, {
      overrideSnapshot: feedback.easyCardSnapshot ?? undefined,
      ratingRaw: Rating.Easy,
      downgradeReason: "none",
    });
  }, [card, feedback, advanceWithRating]);

  const overrideAsCorrectAndNext = useCallback(() => {
    if (!card || !feedback) return;
    const rating: FsrsRating = feedback.wasRetry
      ? Rating.Good
      : feedback.usedHint || feedback.mode === "choice"
        ? Rating.Hard
        : Rating.Good;
    const downgradeReason = resolveReviewDowngradeReason({
      isCorrect: true,
      isRetryInSession: feedback.wasRetry,
      usedHint: feedback.usedHint,
      mode: feedback.mode,
      isTypo: false,
    });
    advanceWithRating(rating, {
      ratingRaw: Rating.Good,
      downgradeReason,
    });
  }, [card, feedback, advanceWithRating]);

  const overrideAsWrongAndNext = useCallback(() => {
    if (!card || !feedback) return;
    advanceWithRating(Rating.Again, {
      ratingRaw: Rating.Again,
      downgradeReason: "none",
    });
  }, [card, feedback, advanceWithRating]);

  const openLeechModal = useCallback(
    (target: SessionItem) => {
      const existing = leechNotes[target.id];
      setLeechModalWord(target);
      setDraftLeechNote(existing?.note ?? "");
      setDraftLeechExample(existing?.customExample ?? target.example ?? "");
    },
    [leechNotes]
  );

  const handleSaveLeechNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leechModalWord || savingLeech) return;
    setSavingLeech(true);
    try {
      const nextMap: Record<number, LeechPersonalNote> = {
        ...leechNotes,
        [leechModalWord.id]: {
          note: draftLeechNote.trim(),
          customExample: draftLeechExample.trim(),
        },
      };
      setLeechNotes(nextMap);
      saveLeechNotes(nextMap);

      if (isAdmin && draftLeechExample.trim() !== (leechModalWord.example ?? "").trim()) {
        const res = await fetch("/api/reviews", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "update_example",
            wordId: leechModalWord.id,
            example: draftLeechExample.trim(),
          }),
        });
        if (res.ok) {
          const nextEx = draftLeechExample.trim();
          setQueue((prev) =>
            prev.map((q) =>
              q.id === leechModalWord.id
                ? { ...q, example: nextEx, examples: splitExampleSentences(nextEx) }
                : q
            )
          );
        }
      }
      setLeechModalWord(null);
    } finally {
      setSavingLeech(false);
    }
  };

  const handleSnoozeLeech = async (target: SessionItem) => {
    if (savingLeech) return;
    setSavingLeech(true);
    setErrMsg("");
    try {
      const res = await fetch("/api/reviews", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "snooze", wordId: target.id, days: 14 }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Không tạm ẩn được thẻ");

      setQueue((prev) => prev.filter((q) => q.id !== target.id));
      const nextDue = Math.max(0, dueCount - 1);
      setDueCount(nextDue);
      setDueReviewCount((n) => Math.max(0, n - 1));
      notifyDueUpdated(nextDue);
      setFeedback(null);
      setTyped("");
      setHintLevel(0);
      setSoftHintMsg("");
      setCardDirectionOverride(null);
      setLeechModalWord(null);
    } catch (e) {
      setErrMsg((e as Error).message);
    } finally {
      setSavingLeech(false);
    }
  };

  const choiceOptions = useMemo(
    () => (card ? buildChoiceOptions(card, wordPool, queue, promptSide) : []),
    [card, wordPool, queue, promptSide]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (viewMode !== "session" || settingsOpen || leechModalWord || e.isComposing) return;
      if (feedback) {
        if (e.key === "Enter") {
          e.preventDefault();
          goNext();
        } else if (e.key === "4" && feedback.canChooseEasy) {
          e.preventDefault();
          chooseEasyAndNext();
        }
        return;
      }
      if (!card || saving) return;

      if (effectiveAnswerMode === "choice" && ["1", "2", "3", "4"].includes(e.key)) {
        const idx = Number(e.key) - 1;
        const opt = choiceOptions[idx];
        if (opt) {
          e.preventDefault();
          submitDirect(opt.isCorrect, opt.label);
        }
        return;
      }

      if (effectiveAnswerMode === "type" && promptSide === "word" && selfGradeMode) {
        if (!revealedMeaning && (e.key === " " || e.key === "Enter")) {
          e.preventDefault();
          setRevealedMeaning(true);
        } else if (revealedMeaning && e.key === "1") {
          e.preventDefault();
          submitDirect(false, "(Chưa nhớ)");
        } else if (revealedMeaning && e.key === "2") {
          e.preventDefault();
          submitDirect(true, "(Đã nhớ)");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    viewMode,
    settingsOpen,
    leechModalWord,
    feedback,
    goNext,
    chooseEasyAndNext,
    card,
    saving,
    effectiveAnswerMode,
    promptSide,
    selfGradeMode,
    choiceOptions,
    revealedMeaning,
    submitDirect,
  ]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingSettings) return;
    setSavingSettings(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draftSettings),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Không lưu được cài đặt");
      setSettingsOpen(false);
      clearReviewSession();
      await load();
      notifyDueUpdated();
    } catch (err) {
      setErrMsg((err as Error).message);
    } finally {
      setSavingSettings(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center">
        <CharacterLoader mode="reading" indicator="dots" size="md" />
      </div>
    );
  }

  if (totalWords === 0) {
    return (
      <div className="mx-auto max-w-xl rounded-3xl bg-card p-8 text-center sm:p-10">
        <Repeat size={44} strokeWidth={1.3} className="mx-auto text-brand-hover" />
        <h1 className="mt-4 text-2xl font-bold">Chưa có từ nào trong kho</h1>
        <p className="mt-2 text-muted">Hãy nạp từ vựng vào kho và tạo học phần trước khi ôn tập.</p>
        <Link href="/vocab/stats?tab=bank" className="mt-6 inline-block rounded-full bg-brand px-6 py-3 font-bold text-white hover:bg-brand-hover hover:text-bg">
          Đi tới Kho từ vựng
        </Link>
      </div>
    );
  }

  const settingsModal = settingsOpen && (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form
        onSubmit={handleSaveSettings}
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-card p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Cài đặt ôn tập</h2>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="rounded-lg p-1 text-muted hover:bg-bg hover:text-ink"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-4 space-y-4 text-sm">
          <label className="block">
            <span className="font-semibold">Giới hạn từ ôn tối đa / ngày</span>
            <p className="text-xs text-muted">
              Mặc định 120 từ (50–200). Khi thẻ cũ chạm ngưỡng này, hệ thống tự động phanh và tạm dừng xả thẻ mới.
            </p>
            <input
              type="number"
              min={USER_SETTINGS_LIMITS.daily_review_limit.min}
              max={USER_SETTINGS_LIMITS.daily_review_limit.max}
              value={draftSettings.daily_review_limit}
              onChange={(e) =>
                setDraftSettings((s) => ({ ...s, daily_review_limit: Number(e.target.value) }))
              }
              className="mt-1.5 w-full rounded-xl border border-line bg-bg px-3 py-2 font-semibold outline-none focus:border-brand"
            />
          </label>

          <label className="block">
            <span className="font-semibold">Giới hạn thẻ mới mỗi ngày</span>
            <p className="text-xs text-muted">
              Mặc định 10 từ mới/ngày (5–20) để giữ nhịp ôn bền vững, tránh dồn cục sau 3–7 ngày.
            </p>
            <input
              type="number"
              min={USER_SETTINGS_LIMITS.daily_new_limit.min}
              max={USER_SETTINGS_LIMITS.daily_new_limit.max}
              value={draftSettings.daily_new_limit}
              onChange={(e) =>
                setDraftSettings((s) => ({ ...s, daily_new_limit: Number(e.target.value) }))
              }
              className="mt-1.5 w-full rounded-xl border border-line bg-bg px-3 py-2 font-semibold outline-none focus:border-brand"
            />
          </label>

          <label className="block">
            <span className="font-semibold">Số từ mỗi phiên học (Session batch)</span>
            <p className="text-xs text-muted">Mặc định 15 từ (5–50) để hoàn thành gọn trong một phiên ngắn.</p>
            <input
              type="number"
              min={USER_SETTINGS_LIMITS.session_size.min}
              max={USER_SETTINGS_LIMITS.session_size.max}
              value={draftSettings.session_size}
              onChange={(e) =>
                setDraftSettings((s) => ({ ...s, session_size: Number(e.target.value) }))
              }
              className="mt-1.5 w-full rounded-xl border border-line bg-bg px-3 py-2 font-semibold outline-none focus:border-brand"
            />
          </label>

          <div className="border-t border-line pt-3">
            <span className="font-semibold">Chiều ôn tập</span>
            <p className="text-xs text-muted">
              Chế độ Tự động: Từ mới học ôn Từ → Nghĩa; khi đã nhớ vững tự chuyển sang Nghĩa + Điền từ → Gõ từ.
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => updateDirectionPref("auto")}
                className={`rounded-xl border px-2.5 py-2 text-xs font-bold transition ${
                  directionPref === "auto"
                    ? "border-brand bg-brand/15 text-brand-hover"
                    : "border-line bg-bg text-muted hover:text-ink"
                }`}
              >
                Tự động
              </button>
              <button
                type="button"
                onClick={() => updateDirectionPref("word")}
                className={`rounded-xl border px-2.5 py-2 text-xs font-bold transition ${
                  directionPref === "word"
                    ? "border-brand bg-brand/15 text-brand-hover"
                    : "border-line bg-bg text-muted hover:text-ink"
                }`}
              >
                Từ → Nghĩa
              </button>
              <button
                type="button"
                onClick={() => updateDirectionPref("meaning")}
                className={`rounded-xl border px-2.5 py-2 text-xs font-bold transition ${
                  directionPref === "meaning"
                    ? "border-brand bg-brand/15 text-brand-hover"
                    : "border-line bg-bg text-muted hover:text-ink"
                }`}
              >
                Nghĩa → Từ
              </button>
            </div>
          </div>

          <div>
            <span className="font-semibold">Chế độ trả lời</span>
            <p className="text-xs text-muted">Gõ phím (gợi ý 3 mức), Trắc nghiệm 4 đáp án, hoặc Kết hợp xen kẽ.</p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                onClick={() => updateAnswerMode("type")}
                className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
                  answerMode === "type"
                    ? "border-brand bg-brand/15 text-brand-hover"
                    : "border-line bg-bg text-muted hover:text-ink"
                }`}
              >
                Gõ từ / Tự chấm
              </button>
              <button
                type="button"
                onClick={() => updateAnswerMode("choice")}
                className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
                  answerMode === "choice"
                    ? "border-brand bg-brand/15 text-brand-hover"
                    : "border-line bg-bg text-muted hover:text-ink"
                }`}
              >
                Trắc nghiệm (1–4)
              </button>
              <button
                type="button"
                onClick={() => updateAnswerMode("mixed")}
                className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
                  answerMode === "mixed"
                    ? "border-brand bg-brand/15 text-brand-hover"
                    : "border-line bg-bg text-muted hover:text-ink"
                }`}
              >
                Kết hợp
              </button>
            </div>
          </div>

          <div className="border-t border-line pt-3">
            <span className="font-semibold">Phông chữ</span>
            <p className="text-xs text-muted">Đổi phông chữ hiển thị cho toàn bộ trang web.</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {FONT_OPTIONS.map((opt) => {
                const active = font === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAppFont(opt.id)}
                    style={{ fontFamily: opt.previewFamily }}
                    className={`rounded-xl border px-3 py-2 text-left transition ${
                      active
                        ? "border-brand bg-brand/15 text-ink"
                        : "border-line bg-bg text-ink hover:bg-card-hover"
                    }`}
                  >
                    <div className="text-xs font-bold leading-tight">{opt.label}</div>
                    <div className="mt-0.5 text-[11px] text-muted">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="rounded-full bg-line px-4 py-2 text-sm font-bold hover:bg-card-hover"
          >
            Huỷ
          </button>
          <button
            type="submit"
            disabled={savingSettings}
            className="rounded-full bg-brand px-5 py-2 text-sm font-bold text-white hover:bg-brand-hover hover:text-bg disabled:opacity-50"
          >
            {savingSettings ? "Đang lưu..." : "Lưu cài đặt"}
          </button>
        </div>

        {enrolledCount > 0 && (
          <div className="mt-5 flex items-center justify-between border-t border-line pt-4 text-xs">
            <span className="text-muted">
              Xoá danh sách ôn hiện tại ({enrolledCount} từ)
            </span>
            <button
              type="button"
              onClick={handleClearAll}
              disabled={clearing}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 disabled:opacity-40"
            >
              <Trash2 size={12} /> {clearing ? "Đang xoá..." : "Xoá danh sách ôn"}
            </button>
          </div>
        )}
      </form>
    </div>
  );

  const leechModal = leechModalWord && (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form
        onSubmit={handleSaveLeechNote}
        className="w-full max-w-md rounded-3xl bg-card p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold">Mẹo nhớ &amp; Ví dụ cho “{leechModalWord.word}”</h2>
            <p className="text-xs text-muted">{leechModalWord.vi || leechModalWord.en}</p>
          </div>
          <button
            type="button"
            onClick={() => setLeechModalWord(null)}
            className="rounded-lg p-1 text-muted hover:bg-bg hover:text-ink"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-4 space-y-3 text-sm">
          <label className="block">
            <span className="font-semibold">Ghi chú cá nhân / liên tưởng nhanh</span>
            <textarea
              rows={2}
              value={draftLeechNote}
              onChange={(e) => setDraftLeechNote(e.target.value)}
              placeholder="Ví dụ: phân biệt với từ gần nghĩa, ngữ cảnh IELTS hay gặp..."
              className="mt-1.5 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-brand"
            />
          </label>

          <label className="block">
            <span className="font-semibold">Câu ví dụ (ngăn cách nhiều câu bằng xuống dòng hoặc ;)</span>
            <textarea
              rows={3}
              value={draftLeechExample}
              onChange={(e) => setDraftLeechExample(e.target.value)}
              placeholder="Thêm câu ví dụ mới để hệ thống xoay vòng tránh học vẹt..."
              className="mt-1.5 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-brand"
            />
          </label>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={savingLeech}
            onClick={() => void handleSnoozeLeech(leechModalWord)}
            className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 px-3.5 py-2 text-xs font-bold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300 disabled:opacity-50"
          >
            <EyeOff size={14} /> Tạm ẩn 14 ngày
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLeechModalWord(null)}
              className="rounded-full bg-line px-4 py-2 text-sm font-bold hover:bg-card-hover"
            >
              Huỷ
            </button>
            <button
              type="submit"
              disabled={savingLeech}
              className="rounded-full bg-brand px-5 py-2 text-sm font-bold text-white hover:bg-brand-hover hover:text-bg disabled:opacity-50"
            >
              {savingLeech ? "Đang lưu..." : "Lưu ghi chú"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );

  if (viewMode === "overview") {
    return (
      <>
        {settingsModal}
        {leechModal}
        {errMsg && (
          <div className="mx-auto mb-4 max-w-2xl rounded-xl bg-rose-500/15 px-4 py-2.5 text-sm text-rose-700 dark:bg-rose-400/15 dark:text-rose-300">
            {errMsg}
          </div>
        )}
        <ReviewOverview
          isAdmin={isAdmin}
          enrolledCount={enrolledCount}
          totalWords={totalWords}
          dueCount={dueCount}
          dueReviewCount={dueReviewCount}
          newAvailableCount={newAvailableCount}
          allowedNew={allowedNew}
          newStudiedToday={newStudiedToday}
          dailyNewLimit={dailyNewLimit}
          newCardsPaused={newCardsPaused}
          canLearnExtraNew={canLearnExtraNew}
          leechCount={leechCount}
          totalOverdueCount={totalOverdueCount}
          reviewedToday={reviewedToday}
          dailyReviewLimit={dailyReviewLimit}
          dailyLimitRemaining={dailyLimitRemaining}
          fsrsStageCounts={fsrsStageCounts}
          startingSession={startingSession}
          loadingExtraNew={loadingExtraNew}
          onStartSession={startSession}
          onLearnExtraNew={handleLearnExtraNew}
          onOpenSettings={() => {
            setDraftSettings(settings);
            setSettingsOpen(true);
          }}
        />
      </>
    );
  }

  if (!card) {
    const hasMoreToday = dailyLimitRemaining > 0 && dueCount > 0;
    const hitDailyLimit = dailyLimitRemaining === 0 && totalOverdueCount > 0 && dueCount === 0;

    return (
      <div className="mx-auto max-w-xl rounded-3xl bg-card p-8 text-center shadow-xl shadow-slate-900/5 dark:shadow-black/30 sm:p-10">
        {settingsModal}
        {leechModal}
        <PartyPopper size={52} strokeWidth={1.2} className="mx-auto text-brand-hover" />
        <h1 className="mt-4 text-2xl font-bold">
          {enrolledCount === 0
            ? "Chưa có từ nào trong danh sách ôn"
            : hitDailyLimit
              ? "Đã đạt chỉ tiêu ôn tập hôm nay!"
              : "Hoàn thành phiên ôn tập!"}
        </h1>
        <p className="mt-2 text-muted">
          {reviewedInSession > 0
            ? isAdmin
              ? `Bạn đã hoàn thành phiên với ${correctInSession}/${reviewedInSession} lượt đúng. Hôm nay đã ôn ${reviewedToday}/${dailyReviewLimit} từ.`
              : `Bạn đã hoàn thành phiên với ${correctInSession}/${reviewedInSession} lượt đúng.`
            : enrolledCount === 0
              ? "Chỉ những từ sai/cần gợi ý khi học Học phần hoặc từ bạn chọn nạp vào ôn tập mới xuất hiện tại đây."
              : hitDailyLimit
                ? isAdmin
                  ? `Bạn đã hoàn thành ${reviewedToday}/${dailyReviewLimit} từ chỉ tiêu hôm nay. Còn ${totalOverdueCount} từ tồn đọng sẽ được ưu tiên vào ngày mai.`
                  : "Bạn đã hoàn thành chỉ tiêu ôn tập hôm nay. Hãy quay lại vào ngày mai nhé."
                : "Hiện tại không có từ nào đến hạn ôn. Hãy học thêm học phần hoặc quay lại sau."}
        </p>

        {errMsg && (
          <div className="mt-4 rounded-xl bg-rose-500/15 px-4 py-2.5 text-sm text-rose-700 dark:bg-rose-400/15 dark:text-rose-300">
            {errMsg}
          </div>
        )}

        {isAdmin && newCardsPaused && newAvailableCount > 0 && (
          <div className="mt-4 flex items-start gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-left text-xs text-amber-800 dark:text-amber-300">
            <PauseCircle size={15} className="mt-0.5 shrink-0" />
            <span>
              Đang tạm dừng xả {newAvailableCount} thẻ mới do thẻ cũ đến hạn chạm mức {dailyReviewLimit}/ngày.
            </span>
          </div>
        )}

        {isAdmin && enrolledCount > 0 && (
          <div className="mt-5 flex flex-wrap justify-center gap-1.5 text-xs">
            <span className="rounded-full bg-slate-500/15 px-2.5 py-1 font-semibold text-slate-700 dark:text-slate-300">
              Mới: {fsrsStageCounts.new}
            </span>
            <span className="rounded-full bg-rose-500/15 px-2.5 py-1 font-semibold text-rose-700 dark:text-rose-300">
              Đang học: {fsrsStageCounts.learning}
            </span>
            <span className="rounded-full bg-amber-500/15 px-2.5 py-1 font-semibold text-amber-700 dark:text-amber-300">
              Củng cố: {fsrsStageCounts.review}
            </span>
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
              Thành thạo: {fsrsStageCounts.mastered}
            </span>
          </div>
        )}

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {hasMoreToday && (
            <button
              type="button"
              onClick={load}
              className="rounded-full bg-brand px-6 py-3 text-sm font-bold text-white hover:bg-brand-hover hover:text-bg"
            >
              Ôn tiếp phiên mới ({Math.min(settings.session_size, dueCount)} từ)
            </button>
          )}
          {canLearnExtraNew && (
            <button
              type="button"
              disabled={loadingExtraNew}
              onClick={() => void handleLearnExtraNew()}
              className="inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-6 py-3 text-sm font-bold text-white hover:bg-sky-600 disabled:opacity-50"
            >
              <PlusCircle size={15} />
              {loadingExtraNew ? "Đang nạp thêm..." : "Học thêm (+5 từ)"}
            </button>
          )}
          <button
            type="button"
            onClick={backToOverview}
            className="inline-flex items-center gap-1.5 rounded-full bg-line px-5 py-3 text-sm font-bold hover:bg-card-hover"
          >
            <ArrowLeft size={15} /> Quay lại tổng quan
          </button>
          <button
            type="button"
            onClick={() => {
              setDraftSettings(settings);
              setSettingsOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-line px-5 py-3 text-sm font-bold hover:bg-card-hover"
          >
            <Settings2 size={16} /> Cài đặt ({dailyReviewLimit}/ngày)
          </button>
          <Link href="/vocab" className="rounded-full bg-line px-6 py-3 text-sm font-bold hover:bg-card-hover">
            Đi tới Thẻ ghi nhớ
          </Link>
        </div>
      </div>
    );
  }

  const totalSession = reviewedInSession + queue.length;
  const fsrsBadge = getFsrsStateBadge(card);

  return (
    <div className="mx-auto max-w-3xl">
      {settingsModal}
      {leechModal}

      {/* Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={backToOverview}
            className="mb-1.5 inline-flex items-center gap-1.5 text-xs font-bold text-muted transition hover:text-ink"
          >
            <ArrowLeft size={14} /> Quay lại tổng quan
          </button>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <Repeat size={24} strokeWidth={1.6} className="text-brand-hover" />{" "}
            Ôn tập từ vựng
          </h1>
          <p className="mt-0.5 text-sm text-muted">
            {isAdmin ? (
              <>
                Chỉ tiêu hôm nay: <b className="text-ink">{reviewedToday}/{dailyReviewLimit}</b> · Còn{" "}
                <b className="text-ink">{dueCount} từ</b>
                {totalOverdueCount > dailyLimitRemaining && (
                  <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                    Tổng tồn đọng: {totalOverdueCount}
                  </span>
                )}
              </>
            ) : (
              <>
                Còn <b className="text-ink">{dueCount} từ</b>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <VoiceSettingsButton variant="compact" />
          <button
            type="button"
            onClick={() => {
              setDraftSettings(settings);
              setSettingsOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-card px-3.5 py-1.5 text-xs font-bold shadow-sm shadow-slate-900/5 transition hover:bg-card-hover hover:shadow-md dark:shadow-black/25"
          >
            <Settings2 size={14} /> Cài đặt
          </button>
          <div className="ml-1 font-bold">
            {Math.min(reviewedInSession + 1, totalSession)} / {totalSession}
          </div>
        </div>
      </div>

      {/* Phân bố 4 giai đoạn FSRS (chỉ Admin xem) */}
      {isAdmin && (
        <div className="mb-4 flex flex-wrap gap-1.5 text-[11px]">
          <span className="rounded-full bg-slate-500/15 px-2.5 py-0.5 font-semibold text-slate-700 dark:text-slate-300">
            Mới: {fsrsStageCounts.new}
          </span>
          <span className="rounded-full bg-rose-500/15 px-2.5 py-0.5 font-semibold text-rose-700 dark:text-rose-300">
            Đang học: {fsrsStageCounts.learning}
          </span>
          <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
            Củng cố: {fsrsStageCounts.review}
          </span>
          <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
            Thành thạo: {fsrsStageCounts.mastered}
          </span>
        </div>
      )}

      {errMsg && (
        <div className="mb-4 rounded-xl bg-rose-500/15 px-4 py-2.5 text-sm text-rose-700 dark:bg-rose-400/15 dark:text-rose-300">
          {errMsg}
        </div>
      )}

      {/* Thanh tiến độ phiên */}
      <div className="mb-6 h-2 overflow-hidden rounded-full bg-card">
        <div
          className="h-full bg-brand-hover transition-all"
          style={{ width: `${(reviewedInSession / Math.max(1, totalSession)) * 100}%` }}
        />
      </div>

      {/* Thẻ Active Recall */}
      <div className="rounded-3xl bg-card p-6 shadow-xl shadow-slate-900/5 dark:shadow-black/30 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${fsrsBadge.cls}`}>
                {fsrsBadge.label}
              </span>
            )}
            <span className={`rounded-full px-3 py-1 text-xs font-bold ${levelColor[card.level]}`}>
              {card.level} · {card.topic}
            </span>
            {card.isRetryInSession && (
              <span className="rounded-full bg-orange-500/15 px-3 py-1 text-xs font-bold text-orange-700 dark:text-orange-300">
                Ôn lại trong phiên
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {!feedback && (
              <button
                type="button"
                onClick={() => {
                  setCardDirectionOverride(promptSide === "meaning" ? "word" : "meaning");
                  setHintLevel(0);
                  setSoftHintMsg("");
                  setSelfGradeMode(false);
                  setRevealedMeaning(false);
                }}
                title="Đổi chiều truy xuất cho thẻ này"
                className="inline-flex items-center gap-1 rounded-full bg-bg px-3 py-1.5 text-xs font-semibold text-muted hover:text-ink"
              >
                <ArrowLeftRight size={14} />
                {promptSide === "meaning" ? "Nghĩa → Từ" : "Từ → Nghĩa"}
              </button>
            )}
            <button
              type="button"
              onClick={() => speakWord(card.word)}
              title="Nghe phát âm"
              className="inline-flex items-center gap-1.5 rounded-full bg-bg px-3 py-1.5 text-xs font-semibold text-muted hover:text-ink"
            >
              <Volume2 size={16} strokeWidth={1.75} /> Nghe phát âm
            </button>
          </div>
        </div>

        {/* Cảnh báo Thẻ đỉa (Leech) */}
        {card.is_leech && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle size={15} className="shrink-0" />
              <span>Từ này hay nhầm — nên đổi câu ví dụ hoặc thêm ghi chú cá nhân</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => openLeechModal(card)}
                className="inline-flex items-center gap-1 rounded-full bg-card px-2.5 py-1 text-[11px] font-bold text-ink shadow-xs hover:bg-card-hover"
              >
                <NotebookPen size={12} /> Sửa ví dụ / ghi chú
              </button>
              <button
                type="button"
                disabled={savingLeech}
                onClick={() => void handleSnoozeLeech(card)}
                className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-500/25 dark:text-rose-300 disabled:opacity-50"
              >
                <EyeOff size={12} /> Tạm ẩn 14d
              </button>
            </div>
          </div>
        )}

        {activeLeechNote && (
          <div className="mt-2.5 flex items-center gap-1.5 rounded-xl bg-bg/75 px-3.5 py-2 text-xs text-muted">
            <NotebookPen size={13} className="shrink-0 text-brand-hover" />
            <span>
              <b className="text-ink">Ghi chú của bạn:</b> {activeLeechNote}
            </span>
          </div>
        )}

        {/* Khu vực câu hỏi (Prompt) */}
        <div className="my-7 space-y-3 text-center">
          {promptSide === "meaning" ? (
            <>
              <div className="text-xs font-semibold uppercase tracking-wider text-muted">
                {card.pos ? `Từ loại: ${card.pos}` : "Hãy nhớ từ tiếng Anh tương ứng"}
              </div>
              <div className="flex items-center justify-center gap-2 break-words text-2xl font-bold text-brand-hover sm:text-3xl">
                <span>{card.vi || card.en}</span>
                {card.vi && (
                  <button
                    type="button"
                    title="Nghe nghĩa tiếng Việt"
                    onClick={() => speakVietnamese(card.vi)}
                    className="shrink-0 rounded-full p-1.5 text-brand-hover/80 transition hover:bg-bg/60 hover:text-ink"
                  >
                    <Volume2 size={18} strokeWidth={1.7} />
                  </button>
                )}
              </div>
              {card.vi && card.en && (
                <div className="mx-auto max-w-xl break-words text-sm text-muted sm:text-base">
                  {card.en}
                </div>
              )}

              {activeExample && (
                <div className="mx-auto max-w-xl rounded-2xl bg-bg/70 px-4 py-2.5 text-xs italic text-muted sm:text-sm">
                  “{maskWordInExample(activeExample, card.word)}”
                </div>
              )}

              {effectiveAnswerMode === "type" && hintLevel >= 1 && !feedback && (
                <div className="mx-auto mt-3 max-w-lg space-y-2 rounded-2xl bg-bg/80 p-3.5 text-center shadow-sm shadow-slate-900/5 dark:shadow-black/20">
                  <div className="font-mono text-sm font-bold tracking-widest text-ink sm:text-base">
                    {getProgressiveWordHint(card.word, hintLevel as 1 | 2 | 3)}
                  </div>
                  {hintLevel >= 2 && card.ipa && (
                    <div className="text-xs font-medium text-muted">Phiên âm: {card.ipa}</div>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="text-xs font-semibold uppercase tracking-wider text-muted">
                {card.pos ? `Từ loại: ${card.pos}` : "Gõ nghĩa tiếng Việt tương ứng"}
              </div>
              <div className="break-words text-3xl font-bold text-brand-hover sm:text-4xl">
                {card.word}
              </div>
              {card.ipa && <div className="text-sm font-medium text-muted">{card.ipa}</div>}

              {effectiveAnswerMode === "type" && hintLevel >= 1 && !feedback && (
                <div className="mx-auto mt-3 max-w-lg space-y-2 rounded-2xl bg-bg/80 p-3.5 text-center shadow-sm shadow-slate-900/5 dark:shadow-black/20">
                  <div className="font-mono text-sm font-bold tracking-wider text-ink sm:text-base">
                    {getVietnameseMeaningHint(card.vi, hintLevel as 1 | 2 | 3, card.en)}
                  </div>
                  {hintLevel >= 2 && activeExample && (
                    <div className="text-xs italic text-muted">“{activeExample}”</div>
                  )}
                  {hintLevel >= 3 && card.vi && card.en && (
                    <div className="text-xs font-medium text-muted">Định nghĩa EN: {card.en}</div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Khu vực trả lời */}
        {!feedback ? (
          effectiveAnswerMode === "choice" ? (
            <div className="mx-auto max-w-xl space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {choiceOptions.map((opt, idx) => (
                  <button
                    key={`${opt.id}-${idx}`}
                    type="button"
                    disabled={saving}
                    onClick={() => void submitDirect(opt.isCorrect, opt.label)}
                    className="group flex items-start gap-3 rounded-2xl bg-bg px-4 py-3.5 text-left shadow-sm shadow-slate-900/5 transition hover:-translate-y-0.5 hover:bg-card-hover hover:shadow-md dark:shadow-black/25 disabled:opacity-50"
                  >
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-card text-xs font-bold text-muted shadow-xs group-hover:bg-brand group-hover:text-white">
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="break-words text-sm font-bold text-ink sm:text-base">
                        {opt.label}
                      </div>
                      {opt.sub && <div className="text-xs text-muted">{opt.sub}</div>}
                    </div>
                  </button>
                ))}
              </div>
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  onClick={() => void submitDirect(false, "(Không nhớ)")}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                >
                  <Eye size={14} /> Không nhớ
                </button>
              </div>
            </div>
          ) : promptSide === "meaning" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitAnswer(false);
              }}
              className="mx-auto max-w-md space-y-3"
            >
              <input
                ref={inputRef}
                type="text"
                value={typed}
                onChange={(e) => {
                  setTyped(e.target.value);
                  if (softHintMsg) setSoftHintMsg("");
                }}
                disabled={saving}
                placeholder="Gõ từ tiếng Anh và nhấn Enter..."
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className="w-full rounded-2xl bg-bg px-4 py-3.5 text-center text-lg font-bold shadow-sm shadow-slate-900/5 outline-none ring-2 ring-transparent transition focus:ring-brand/50 dark:shadow-black/25"
              />

              {softHintMsg && (
                <div className="rounded-xl bg-amber-500/10 px-3.5 py-2 text-center text-xs font-medium text-amber-800 shadow-xs dark:text-amber-300">
                  {softHintMsg}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="submit"
                  disabled={saving || !typed.trim()}
                  className="inline-flex items-center gap-2 rounded-full bg-brand px-6 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-brand-hover hover:text-bg disabled:opacity-40"
                >
                  {saving ? <Loader2 size={16} className="animate-spin" /> : "Kiểm tra (Enter)"}
                </button>
                <button
                  type="button"
                  onClick={() => setHintLevel((h) => (h < 3 ? ((h + 1) as 0 | 1 | 2 | 3) : 0))}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-full bg-bg px-4 py-2.5 text-sm font-semibold text-muted shadow-xs hover:text-ink"
                >
                  <Lightbulb size={15} />
                  {hintLevel === 3 ? "Ẩn gợi ý" : `Gợi ý (${hintLevel}/3)`}
                </button>
                <button
                  type="button"
                  onClick={() => void submitAnswer(true)}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                >
                  <Eye size={15} /> Không nhớ
                </button>
              </div>
            </form>
          ) : !selfGradeMode ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitMeaningAnswer(false);
              }}
              className="mx-auto max-w-md space-y-3"
            >
              <input
                ref={inputRef}
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                disabled={saving}
                placeholder="Gõ nghĩa tiếng Việt (có dấu hoặc không dấu)..."
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-2xl bg-bg px-4 py-3.5 text-center text-lg font-bold shadow-sm shadow-slate-900/5 outline-none ring-2 ring-transparent transition focus:ring-brand/50 dark:shadow-black/25"
              />

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="submit"
                  disabled={saving || !typed.trim()}
                  className="inline-flex items-center gap-2 rounded-full bg-brand px-6 py-2.5 text-sm font-bold text-white hover:bg-brand-hover hover:text-bg disabled:opacity-40"
                >
                  {saving ? <Loader2 size={16} className="animate-spin" /> : "Kiểm tra (Enter)"}
                </button>
                <button
                  type="button"
                  onClick={() => setHintLevel((h) => (h < 3 ? ((h + 1) as 0 | 1 | 2 | 3) : 0))}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-full bg-bg px-4 py-2.5 text-sm font-semibold text-muted hover:text-ink"
                >
                  <Lightbulb size={15} />
                  {hintLevel === 3 ? "Ẩn gợi ý" : `Gợi ý (${hintLevel}/3)`}
                </button>
                <button
                  type="button"
                  onClick={() => void submitMeaningAnswer(true)}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                >
                  <Eye size={15} /> Không nhớ
                </button>
              </div>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setSelfGradeMode(true);
                    setRevealedMeaning(false);
                  }}
                  className="text-xs font-semibold text-muted underline-offset-4 hover:text-ink hover:underline"
                >
                  Hoặc tự chấm nhanh (không cần gõ)
                </button>
              </div>
            </form>
          ) : (
            <div className="mx-auto max-w-md space-y-4 text-center">
              {!revealedMeaning ? (
                <button
                  type="button"
                  onClick={() => setRevealedMeaning(true)}
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-full bg-brand px-6 py-3 text-sm font-bold text-white hover:bg-brand-hover hover:text-bg"
                >
                  <Eye size={16} /> Hiện nghĩa & tự chấm (Space)
                </button>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-line bg-bg/70 p-4">
                    <div className="flex items-center justify-center gap-2 text-lg font-bold text-ink">
                      <span>{card.vi || card.en}</span>
                      {card.vi && (
                        <button
                          type="button"
                          title="Nghe nghĩa tiếng Việt"
                          onClick={() => speakVietnamese(card.vi)}
                          className="shrink-0 rounded-full p-1 text-brand-hover/80 transition hover:bg-bg/60 hover:text-ink"
                        >
                          <Volume2 size={16} strokeWidth={1.7} />
                        </button>
                      )}
                    </div>
                    {card.vi && card.en && (
                      <div className="mt-1 text-sm text-muted">{card.en}</div>
                    )}
                    {activeExample && (
                      <div className="mt-2 text-xs italic text-muted">“{activeExample}”</div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void submitDirect(false, "(Chưa nhớ)")}
                      className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 px-5 py-2.5 text-sm font-bold text-rose-700 hover:bg-rose-500/25 dark:text-rose-300"
                    >
                      <XCircle size={16} /> Chưa nhớ (1)
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void submitDirect(true, "(Đã nhớ)")}
                      className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-5 py-2.5 text-sm font-bold text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                    >
                      <Check size={16} /> Đã nhớ (2)
                    </button>
                  </div>
                </div>
              )}
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setSelfGradeMode(false);
                    setRevealedMeaning(false);
                  }}
                  className="text-xs font-semibold text-muted underline-offset-4 hover:text-ink hover:underline"
                >
                  Quay lại ô gõ nghĩa tiếng Việt
                </button>
              </div>
            </div>
          )
        ) : (
          <div className="mx-auto max-w-lg space-y-4">
            <div
              className={`rounded-2xl border p-4 text-center ${
                feedback.isCorrect
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : feedback.meaningMatch?.status === "partial"
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                    : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
              }`}
            >
              <div className="flex items-center justify-center gap-1 text-xs font-semibold">
                {feedback.isCorrect ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                {feedback.isCorrect
                  ? feedback.isTypo
                    ? "Chính xác (gần đúng chính tả)!"
                    : "Chính xác!"
                  : feedback.meaningMatch?.status === "partial"
                    ? "Khớp một phần"
                    : "Chưa chính xác"}
              </div>

              {feedback.isCorrect && feedback.isTypo && (
                <div className="mt-1 text-xs font-medium opacity-90">
                  Bạn gõ: <b className="underline">{feedback.typed}</b> — chấm mềm lỗi gõ (tối đa mức Khó)
                </div>
              )}

              {feedback.meaningMatch && (
                <div className="mt-2.5 space-y-2 rounded-xl bg-bg/75 p-3 text-xs text-ink">
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <span className="rounded-full bg-card px-2.5 py-0.5 font-bold">
                      Trùng {feedback.meaningMatch.matchedCount}/
                      {feedback.meaningMatch.totalTargetWords} từ (
                      {feedback.meaningMatch.matchPct}%)
                    </span>
                    {feedback.meaningMatch.usedAccentInsensitive && (
                      <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 font-semibold text-sky-700 dark:text-sky-300">
                        Khớp không dấu
                      </span>
                    )}
                  </div>

                  {feedback.meaningMatch.clauseBreakdown.length > 0 && (
                    <div className="flex flex-wrap items-center justify-center gap-1">
                      {feedback.meaningMatch.clauseBreakdown.map((item, i) => (
                        <span
                          key={`${item.word}-${i}`}
                          className={`rounded-md px-2 py-0.5 font-semibold ${
                            item.matched
                              ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                              : "border border-dashed border-line bg-bg text-muted"
                          }`}
                        >
                          {item.word}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="text-muted">
                    Bạn đã gõ: <b className="text-ink">{feedback.typed}</b>
                  </div>
                </div>
              )}

              {promptSide === "meaning" ? (
                <>
                  <div className="mt-3 break-words text-3xl font-bold text-ink sm:text-4xl">
                    {card.word}
                  </div>
                  {card.ipa && <div className="mt-1 text-sm text-muted">{card.ipa}</div>}
                  {(card.vi || card.en) && (
                    <div className="mt-1.5 text-sm font-semibold text-ink/80">
                      {card.vi || card.en}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {(card.vi || card.en) && (
                    <div className="mt-3 break-words text-3xl font-bold text-ink sm:text-4xl">
                      {card.vi || card.en}
                    </div>
                  )}
                  <div className="mt-1.5 text-sm font-semibold text-ink/80">{card.word}</div>
                  {card.ipa && <div className="text-xs text-muted">{card.ipa}</div>}
                </>
              )}
              {!feedback.isCorrect && !feedback.meaningMatch && (
                <div className="mt-1 text-xs opacity-90">Bạn đã chọn/nhập: {feedback.typed}</div>
              )}
              {activeExample && (
                <div className="mt-3 rounded-xl bg-bg/70 px-3 py-2 text-xs italic text-muted">
                  “{activeExample}”
                </div>
              )}
              <div className="mt-3 text-[11px] font-normal opacity-80">
                {!feedback.isCorrect
                  ? `Lại (Again) · Hỏi lại sau ít nhất 5 thẻ trong phiên${isAdmin ? ` (${feedback.nextLabel})` : ""}`
                  : feedback.wasRetry
                    ? `Xác nhận đúng · Hẹn ôn tiếp sau ${feedback.nextLabel}`
                    : feedback.defaultRating === Rating.Hard
                      ? `Khó (Hard · ${
                          feedback.usedHint
                            ? "dùng gợi ý"
                            : feedback.mode === "choice"
                              ? "trắc nghiệm"
                              : "lỗi gõ nhẹ"
                        }) · Ôn lại sau ${feedback.nextLabel}`
                      : `Tốt (Good) · Ôn lại sau ${feedback.nextLabel}`}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={goNext}
                className="inline-flex items-center gap-2 rounded-full bg-brand px-7 py-3 text-sm font-bold text-white hover:bg-brand-hover hover:text-bg"
              >
                Tiếp tục <ArrowRight size={16} />
              </button>
              {feedback.canChooseEasy && feedback.easyLabel && (
                <button
                  type="button"
                  onClick={chooseEasyAndNext}
                  title={`Phản xạ rất nhanh (< ${EASY_SUGGEST_MAX_MS_PER_CHAR} ms/ký tự) — đẩy giãn cách lịch ôn xa hơn (Phím 4)`}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-5 py-3 text-xs font-bold transition sm:text-sm ${
                    feedback.recommendEasy
                      ? "border-sky-400 bg-sky-500 text-white shadow-md shadow-sky-500/25 hover:bg-sky-600"
                      : "border-sky-500/40 bg-sky-500/15 text-sky-700 hover:bg-sky-500/25 dark:text-sky-300"
                  }`}
                >
                  <Sparkles size={15} />
                  Dễ ({feedback.easyLabel}) [4]
                  {feedback.recommendEasy && (
                    <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] font-extrabold">
                      Phản xạ nhanh
                    </span>
                  )}
                </button>
              )}
              {!feedback.isCorrect ? (
                <button
                  type="button"
                  onClick={overrideAsCorrectAndNext}
                  title="Hệ thống chấm chưa đúng hoặc bạn đã hiểu đúng ý? Xác nhận đạt & cho qua"
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-5 py-3 text-xs font-bold text-emerald-700 transition hover:bg-emerald-500/25 dark:text-emerald-300 sm:text-sm"
                >
                  <Check size={16} /> Tôi hiểu đúng ý / Cho qua
                </button>
              ) : (
                <button
                  type="button"
                  onClick={overrideAsWrongAndNext}
                  title="Hệ thống chấm nhầm? Đánh dấu tôi làm sai & ôn lại sau 5 thẻ"
                  className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/15 px-5 py-3 text-xs font-bold text-rose-700 transition hover:bg-rose-500/25 dark:text-rose-300 sm:text-sm"
                >
                  <X size={16} /> Tôi làm sai
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <p className="mt-4 text-center text-xs text-muted">
        Phím tắt: Enter kiểm tra / tiếp tục · Phím 4 chọn Dễ (khi gõ đúng) · 1–4 chọn đáp án (trắc nghiệm).
      </p>
    </div>
  );
}
