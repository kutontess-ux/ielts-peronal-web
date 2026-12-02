import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFsrsReviewQueue,
  clampUserSettings,
  computeAnswerCharCount,
  computeFsrsReview,
  computeNextReviewAt,
  DEFAULT_USER_SETTINGS,
  EASY_SUGGEST_MAX_MS_PER_CHAR,
  filterEnrollCandidatesByNormalizedLemma,
  filterUnenrolledSrsWords,
  FSRS_CONFIG,
  getCardExample,
  getCardFsrsStage,
  getCardRetrievability,
  getVnLogicalDayBounds,
  Rating,
  resolveReviewDowngradeReason,
  shouldRecommendEasy,
  SRS_SOURCE_PRIORITY,
  State,
  type FsrsCardInput,
  type FsrsQueueCardInput,
} from "./srs";

function fromVnTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0
): Date {
  // UTC+7 = UTC + 7h => UTC = VN - 7h
  return new Date(Date.UTC(year, month - 1, day, hour - 7, minute, second, 0));
}

test("1. Học lúc 22:30 UTC+7 với scheduledDays = 1 -> next_review_at là 04:00 UTC+7 sáng hôm sau", () => {
  const now = fromVnTime(2026, 11, 23, 22, 30, 0);
  const rawDue = new Date(now.getTime() + 86400_000);
  const next = computeNextReviewAt(now, 1, rawDue);
  const expected = fromVnTime(2026, 11, 24, 4, 0, 0);

  assert.equal(next.toISOString(), expected.toISOString());
});

test("2. Học lúc 01:30 UTC+7 rạng sáng với scheduledDays = 1 -> next_review_at là 04:00 UTC+7 sáng cùng ngày (sau 2.5 tiếng)", () => {
  const now = fromVnTime(2026, 11, 24, 1, 30, 0);
  const rawDue = new Date(now.getTime() + 86400_000);
  const next = computeNextReviewAt(now, 1, rawDue);
  const expected = fromVnTime(2026, 11, 24, 4, 0, 0);

  assert.equal(next.toISOString(), expected.toISOString());
  assert.equal((next.getTime() - now.getTime()) / (60 * 60 * 1000), 2.5);
});

test("2b. scheduledDays < 1 giữ nguyên rawDue (bước 10 phút trong ngày)", () => {
  const now = fromVnTime(2026, 11, 23, 22, 30, 0);
  const rawDue = new Date(now.getTime() + 10 * 60 * 1000);
  const next = computeNextReviewAt(now, 0, rawDue);

  assert.equal(next.toISOString(), rawDue.toISOString());
});

test("3. Chuỗi Good -> Good -> Again -> Good tăng/giảm stability hợp lý và không vượt maximumInterval = 365", () => {
  let now = fromVnTime(2026, 11, 1, 20, 0, 0);
  const card: FsrsCardInput = { cardId: 123, state: State.New };

  // 1. Good
  const r1 = computeFsrsReview(card, Rating.Good, now);
  assert.equal(r1.card.state, State.Review);
  assert.ok(r1.card.stability > 0);
  assert.ok(r1.scheduledDays >= 1 && r1.scheduledDays <= FSRS_CONFIG.maximumInterval);

  // 2. Good (đến hạn)
  now = new Date(r1.nextReviewAt.getTime());
  const r2 = computeFsrsReview(r1.card, Rating.Good, now);
  assert.equal(r2.card.state, State.Review);
  assert.ok(
    r2.card.stability > r1.card.stability,
    `Expected stability to increase: ${r2.card.stability} > ${r1.card.stability}`
  );
  assert.ok(r2.scheduledDays <= FSRS_CONFIG.maximumInterval);

  // 3. Again (quên -> tụt stability, tăng lapses, rơi vào Relearning 10m)
  now = new Date(r2.nextReviewAt.getTime());
  const r3 = computeFsrsReview(r2.card, Rating.Again, now);
  assert.equal(r3.card.state, State.Relearning);
  assert.equal(r3.card.lapses, 1);
  assert.equal(r3.scheduledDays, 0);
  assert.ok(
    r3.card.stability < r2.card.stability,
    `Expected stability to drop on Again: ${r3.card.stability} < ${r2.card.stability}`
  );

  // 4. Good (tốt nghiệp lại từ Relearning)
  now = new Date(r3.nextReviewAt.getTime());
  const r4 = computeFsrsReview(r3.card, Rating.Good, now);
  assert.equal(r4.card.state, State.Review);
  assert.ok(r4.card.stability >= r3.card.stability);
  assert.ok(r4.scheduledDays >= 1 && r4.scheduledDays <= FSRS_CONFIG.maximumInterval);

  // Kiểm tra chuỗi nhiều lần Easy liên tiếp không vượt quá maximumInterval = 365
  let longCard: FsrsCardInput = r4.card;
  let longNow = new Date(r4.nextReviewAt.getTime());
  for (let i = 0; i < 15; i++) {
    const res = computeFsrsReview(longCard, Rating.Easy, longNow);
    assert.ok(
      res.scheduledDays <= FSRS_CONFIG.maximumInterval,
      `scheduledDays ${res.scheduledDays} exceeded max ${FSRS_CONFIG.maximumInterval}`
    );
    longCard = res.card;
    longNow = new Date(res.nextReviewAt.getTime());
  }
});

test("4. Đạt lapses = 5 tự động bật is_leech = true (và lapses = 4, difficulty >= 8.5)", () => {
  const now = fromVnTime(2026, 11, 23, 21, 0, 0);
  const almostLeech: FsrsCardInput = {
    cardId: 999,
    state: State.Review,
    stability: 3.0,
    difficulty: 7.5,
    scheduled_days: 3,
    reps: 8,
    lapses: 4,
    last_review: new Date(now.getTime() - 3 * 86400_000),
    next_review_at: now,
    is_leech: false,
  };

  const res = computeFsrsReview(almostLeech, Rating.Again, now);
  assert.equal(res.card.lapses, 5);
  assert.equal(res.isLeech, true);
  assert.equal(res.card.is_leech, true);

  // Trường hợp lapses = 4 và difficulty >= 8.5
  const hardCard: FsrsCardInput = {
    cardId: 1000,
    state: State.Review,
    stability: 2.0,
    difficulty: 8.2,
    scheduled_days: 2,
    reps: 7,
    lapses: 3,
    last_review: new Date(now.getTime() - 2 * 86400_000),
    next_review_at: now,
    is_leech: false,
  };
  const hardRes = computeFsrsReview(hardCard, Rating.Again, now);
  assert.equal(hardRes.card.lapses, 4);
  assert.ok(hardRes.card.difficulty >= 8.5);
  assert.equal(hardRes.isLeech, true);
});

test("5. getCardRetrievability trả về [0, 1] hợp lý theo thời gian trôi qua", () => {
  const now = fromVnTime(2026, 11, 23, 12, 0, 0);
  assert.equal(getCardRetrievability({ state: State.New }, now), 0);

  const card: FsrsCardInput = {
    state: State.Review,
    stability: 5.0,
    difficulty: 5.0,
    last_review: new Date(now.getTime() - 5 * 86400_000),
  };
  const rAt5Days = getCardRetrievability(card, now);
  const rAt0Days = getCardRetrievability(card, new Date(now.getTime() - 5 * 86400_000));
  assert.equal(rAt0Days, 1);
  assert.ok(rAt5Days > 0.85 && rAt5Days < 0.95, `Unexpected R at S=5d: ${rAt5Days}`);
});

test("6. DEFAULT_USER_SETTINGS và clampUserSettings ép đúng ngưỡng Pha 2", () => {
  assert.deepEqual(DEFAULT_USER_SETTINGS, {
    daily_review_limit: 120,
    daily_new_limit: 10,
    session_size: 15,
  });

  assert.deepEqual(
    clampUserSettings({ daily_review_limit: 10, daily_new_limit: 2, session_size: 99 }),
    { daily_review_limit: 50, daily_new_limit: 5, session_size: 50 }
  );

  assert.deepEqual(
    clampUserSettings({ daily_review_limit: 999, daily_new_limit: 40, session_size: 1 }),
    { daily_review_limit: 200, daily_new_limit: 20, session_size: 5 }
  );
});

test("7. getVnLogicalDayBounds chuyển ngày lúc 04:00:00 AM UTC+7", () => {
  const before4am = fromVnTime(2026, 11, 24, 3, 59, 59);
  const after4am = fromVnTime(2026, 11, 24, 4, 0, 0);

  assert.equal(getVnLogicalDayBounds(before4am).dayKey, "2026-11-23");
  assert.equal(getVnLogicalDayBounds(after4am).dayKey, "2026-11-24");
  assert.equal(
    getVnLogicalDayBounds(before4am).endIso,
    fromVnTime(2026, 11, 24, 4, 0, 0).toISOString()
  );
});

test("8. getCardExample xoay vòng câu ví dụ theo reps % examples.length", () => {
  const examples = ["Sentence A.", "Sentence B.", "Sentence C."];
  assert.equal(getCardExample({ examples, reps: 0 }), "Sentence A.");
  assert.equal(getCardExample({ examples, reps: 1 }), "Sentence B.");
  assert.equal(getCardExample({ examples, reps: 2 }), "Sentence C.");
  assert.equal(getCardExample({ examples, reps: 3 }), "Sentence A.");
  assert.equal(getCardExample({ example: "Line 1\nLine 2", reps: 1 }), "Line 2");
});

test("9. getCardFsrsStage phân loại đúng 4 giai đoạn FSRS-6", () => {
  assert.equal(getCardFsrsStage({ state: State.New, reps: 0, stability: 0 }), "new");
  assert.equal(getCardFsrsStage({ state: State.Learning, reps: 1, stability: 0.4 }), "learning");
  assert.equal(getCardFsrsStage({ state: State.Relearning, reps: 4, stability: 2.0 }), "learning");
  assert.equal(getCardFsrsStage({ state: State.Review, reps: 3, stability: 20.9 }), "review");
  assert.equal(getCardFsrsStage({ state: State.Review, reps: 5, stability: 21.0 }), "mastered");
});

test("10. buildFsrsReviewQueue: ưu tiên 3 tầng, Ascending R, phanh tải tự động và kiểm tra extraNew", () => {
  const now = fromVnTime(2026, 11, 24, 10, 0, 0);
  const DAY = 86400_000;

  // Tạo các thẻ test rõ ràng theo từng tầng
  const tier1Older: FsrsQueueCardInput = {
    id: 1,
    state: State.Relearning,
    scheduled_days: 0,
    stability: 1.5,
    difficulty: 6,
    reps: 3,
    lapses: 1,
    last_review: new Date(now.getTime() - 20 * 60_000),
    next_review_at: new Date(now.getTime() - 10 * 60_000),
  };
  const tier1Newer: FsrsQueueCardInput = {
    id: 2,
    state: State.Learning,
    scheduled_days: 0,
    stability: 0.5,
    difficulty: 5,
    reps: 1,
    lapses: 0,
    last_review: new Date(now.getTime() - 12 * 60_000),
    next_review_at: new Date(now.getTime() - 2 * 60_000),
  };

  // Review due: R >= 0.50 (thẻ id=3 sắp quên hơn id=4), và R < 0.50 (quá hạn sâu id=5 > id=6)
  const tier2MidR: FsrsQueueCardInput = {
    id: 3,
    state: State.Review,
    scheduled_days: 5,
    stability: 5,
    difficulty: 5,
    reps: 3,
    lapses: 0,
    last_review: new Date(now.getTime() - 20 * DAY), // R ~ 0.65-0.75
    next_review_at: new Date(now.getTime() - 1 * DAY),
  };
  const tier2HighR: FsrsQueueCardInput = {
    id: 4,
    state: State.Review,
    scheduled_days: 10,
    stability: 10,
    difficulty: 5,
    reps: 4,
    lapses: 0,
    last_review: new Date(now.getTime() - 10 * DAY), // R ~ 0.88-0.90
    next_review_at: new Date(now.getTime() - 1 * DAY),
  };
  const tier2DeepOverdueA: FsrsQueueCardInput = {
    id: 5,
    state: State.Review,
    scheduled_days: 1,
    stability: 1,
    difficulty: 5,
    reps: 2,
    lapses: 0,
    last_review: new Date(now.getTime() - 250 * DAY), // R < 0.50 nhưng cao hơn thẻ 6
    next_review_at: new Date(now.getTime() - 2 * DAY),
  };
  const tier2DeepOverdueB: FsrsQueueCardInput = {
    id: 6,
    state: State.Review,
    scheduled_days: 1,
    stability: 1,
    difficulty: 5,
    reps: 1,
    lapses: 0,
    last_review: new Date(now.getTime() - 600 * DAY), // R < 0.50 thấp nhất
    next_review_at: new Date(now.getTime() - 3 * DAY),
  };
  const futureCard: FsrsQueueCardInput = {
    id: 7,
    state: State.Review,
    scheduled_days: 5,
    stability: 5,
    difficulty: 5,
    reps: 3,
    lapses: 0,
    last_review: now,
    next_review_at: new Date(now.getTime() + 5 * DAY),
  };
  const newCards: FsrsQueueCardInput[] = [101, 102, 103, 104, 105, 106].map((id, i) => ({
    id,
    state: State.New,
    next_review_at: new Date(now.getTime() - (10 - i) * 1000),
  }));

  const rMid = getCardRetrievability(tier2MidR, now);
  const rHigh = getCardRetrievability(tier2HighR, now);
  const rDeepA = getCardRetrievability(tier2DeepOverdueA, now);
  const rDeepB = getCardRetrievability(tier2DeepOverdueB, now);
  assert.ok(rHigh > rMid && rMid >= 0.5, `Expected rHigh(${rHigh}) > rMid(${rMid}) >= 0.5`);
  assert.ok(rDeepB < rDeepA && rDeepA < 0.5, `Expected rDeepB(${rDeepB}) < rDeepA(${rDeepA}) < 0.5`);

  const built = buildFsrsReviewQueue(
    [
      ...newCards,
      tier2HighR,
      tier2DeepOverdueB,
      futureCard,
      tier1Newer,
      tier2MidR,
      tier1Older,
      tier2DeepOverdueA,
    ],
    {
      now,
      settings: { daily_review_limit: 120, daily_new_limit: 5, session_size: 15 },
      newStudiedToday: 3, // còn allowedNew = min(5 - 3, 120 - 6) = 2
    }
  );

  assert.equal(built.dueReviewCount, 6);
  assert.equal(built.allowedNew, 2);
  assert.equal(built.newCardsPaused, false);
  assert.deepEqual(
    built.queue.map((e) => e.card.id),
    [1, 2, 3, 4, 5, 6, 101, 102]
  );

  // Phanh tải tự động khi dueReviewCount >= daily_review_limit
  const paused = buildFsrsReviewQueue([tier1Older, tier2MidR, ...newCards], {
    now,
    settings: { daily_review_limit: 2, daily_new_limit: 10, session_size: 15 },
    newStudiedToday: 0,
  });
  assert.equal(paused.allowedNew, 0);
  assert.equal(paused.newCardsPaused, true);
  assert.equal(paused.tier3Count, 0);

  // extraNew: từ chối nếu còn dueReviewCount > 0
  const rejectedDue = buildFsrsReviewQueue([tier1Older, ...newCards], {
    now,
    settings: DEFAULT_USER_SETTINGS,
    newStudiedToday: 10,
    extraNew: true,
  });
  assert.ok(rejectedDue.extraNewError);

  // extraNew: từ chối nếu newStudiedToday + 5 > 25
  const rejectedCap = buildFsrsReviewQueue(newCards, {
    now,
    settings: DEFAULT_USER_SETTINGS,
    newStudiedToday: 21,
    extraNew: true,
  });
  assert.ok(rejectedCap.extraNewError);

  // extraNew: hợp lệ khi dueReviewCount === 0 && newStudiedToday + 5 <= 25
  const acceptedExtra = buildFsrsReviewQueue(newCards, {
    now,
    settings: DEFAULT_USER_SETTINGS,
    newStudiedToday: 10,
    extraNew: true,
  });
  assert.equal(acceptedExtra.extraNewError, undefined);
  assert.equal(acceptedExtra.tier3Count, 5);
  assert.deepEqual(
    acceptedExtra.queue.map((e) => e.card.id),
    [101, 102, 103, 104, 105]
  );
});

test("11. Tầng 3 (state = 0) sắp xếp theo priority DESC, created_at ASC (user > wrong > agent)", () => {
  const now = fromVnTime(2026, 11, 24, 12, 0, 0);
  const MIN = 60_000;

  const agentOldest: FsrsQueueCardInput = {
    id: 1,
    state: State.New,
    priority: SRS_SOURCE_PRIORITY.AGENT, // 1
    created_at: new Date(now.getTime() - 120 * MIN),
    next_review_at: now,
  };
  const autoWrongNewer: FsrsQueueCardInput = {
    id: 2,
    state: State.New,
    priority: SRS_SOURCE_PRIORITY.AUTO_WRONG, // 5
    created_at: new Date(now.getTime() - 20 * MIN),
    next_review_at: now,
  };
  const autoWrongOlder: FsrsQueueCardInput = {
    id: 3,
    state: State.New,
    priority: SRS_SOURCE_PRIORITY.AUTO_WRONG, // 5
    created_at: new Date(now.getTime() - 40 * MIN),
    next_review_at: now,
  };
  const userNewer: FsrsQueueCardInput = {
    id: 4,
    state: State.New,
    priority: SRS_SOURCE_PRIORITY.USER, // 10
    created_at: new Date(now.getTime() - 5 * MIN),
    next_review_at: now,
  };
  const userOlder: FsrsQueueCardInput = {
    id: 5,
    state: State.New,
    priority: SRS_SOURCE_PRIORITY.USER, // 10
    created_at: new Date(now.getTime() - 15 * MIN),
    next_review_at: now,
  };

  const built = buildFsrsReviewQueue(
    [agentOldest, autoWrongNewer, userNewer, autoWrongOlder, userOlder],
    {
      now,
      settings: { daily_review_limit: 120, daily_new_limit: 10, session_size: 15 },
      newStudiedToday: 0,
    }
  );

  // Thứ tự kỳ vọng: userOlder(5), userNewer(4), autoWrongOlder(3), autoWrongNewer(2), agentOldest(1)
  assert.deepEqual(
    built.queue.map((e) => e.card.id),
    [5, 4, 3, 2, 1]
  );
});

test("12. filterEnrollCandidatesByNormalizedLemma chống trùng theo trim().toLowerCase()", () => {
  const { acceptedIds, skippedDuplicateIds } = filterEnrollCandidatesByNormalizedLemma(
    [
      { id: 10, lemma: "  Sustainable " }, // trùng lemma đã có "sustainable"
      { id: 11, lemma: "MITIGATE" },        // trùng word_id 11 đã có
      { id: 12, lemma: "  Carbon Footprint " }, // hợp lệ đầu tiên
      { id: 13, lemma: "carbon footprint" },    // trùng ngay trong cùng batch
      { id: 14, lemma: "Resilience" },          // hợp lệ
    ],
    [11],
    ["sustainable ", "  alleviate"]
  );

  assert.deepEqual(acceptedIds, [12, 14]);
  assert.deepEqual(skippedDuplicateIds, [10, 11, 13]);
});

test("13. resolveReviewDowngradeReason ưu tiên đúng thứ tự hint -> multiple_choice -> typo -> none", () => {
  // Đủ cả 3 lý do -> ưu tiên hint
  assert.equal(
    resolveReviewDowngradeReason({
      isCorrect: true,
      usedHint: true,
      mode: "choice",
      isTypo: true,
    }),
    "hint"
  );
  // choice + typo -> ưu tiên multiple_choice
  assert.equal(
    resolveReviewDowngradeReason({
      isCorrect: true,
      usedHint: false,
      mode: "choice",
      isTypo: true,
    }),
    "multiple_choice"
  );
  // Chỉ typo -> typo
  assert.equal(
    resolveReviewDowngradeReason({
      isCorrect: true,
      usedHint: false,
      mode: "type",
      isTypo: true,
    }),
    "typo"
  );
  // Trả lời đúng chuẩn / sai / làm lại trong phiên -> none
  assert.equal(
    resolveReviewDowngradeReason({
      isCorrect: true,
      usedHint: false,
      mode: "type",
      isTypo: false,
    }),
    "none"
  );
  assert.equal(
    resolveReviewDowngradeReason({
      isCorrect: false,
      usedHint: true,
      mode: "choice",
      isTypo: false,
    }),
    "none"
  );
  assert.equal(
    resolveReviewDowngradeReason({
      isCorrect: true,
      isRetryInSession: true,
      usedHint: true,
      mode: "choice",
      isTypo: true,
    }),
    "none"
  );
});

test("14. computeAnswerCharCount tính theo đáp án thực tế từng chiều và fallback card.word", () => {
  assert.equal(
    computeAnswerCharCount({
      direction: "L1_TO_L2",
      word: " sustainable ",
      mode: "type",
      bestMeaningClause: "bền vững",
    }),
    11
  );
  assert.equal(
    computeAnswerCharCount({
      direction: "L2_TO_L1",
      word: "sustainable",
      mode: "type",
      bestMeaningClause: "bền vững",
      typed: "ben vung",
    }),
    8
  );
  // Trắc nghiệm hoặc tự chấm ở chiều L2_TO_L1 -> fallback độ dài card.word
  assert.equal(
    computeAnswerCharCount({
      direction: "L2_TO_L1",
      word: "mitigate",
      mode: "choice",
      bestMeaningClause: "giảm thiểu",
    }),
    8
  );
  assert.equal(
    computeAnswerCharCount({
      direction: "L2_TO_L1",
      word: "mitigate",
      mode: "type",
      selfGradeMode: true,
    }),
    8
  );
});

test("15. shouldRecommendEasy chuẩn hóa theo response_ms / char_count < EASY_SUGGEST_MAX_MS_PER_CHAR", () => {
  assert.equal(EASY_SUGGEST_MAX_MS_PER_CHAR, 350);
  // Từ dài 12 ký tự gõ 3.6s (300 ms/ký tự < 350) -> gợi ý Easy
  assert.equal(shouldRecommendEasy({ responseMs: 3600, charCount: 12, reps: 2 }), true);
  // Từ ngắn 4 ký tự gõ 2.0s (500 ms/ký tự >= 350) -> không gợi ý Easy
  assert.equal(shouldRecommendEasy({ responseMs: 2000, charCount: 4, reps: 3 }), false);
  // Chưa đủ reps >= 2 -> không gợi ý Easy
  assert.equal(shouldRecommendEasy({ responseMs: 1000, charCount: 10, reps: 1 }), false);
});

test("16. filterUnenrolledSrsWords loại bỏ từ đã có trong SRS theo wordId hoặc lemma chuẩn hóa và chống trùng", () => {
  const result = filterUnenrolledSrsWords(
    [
      { id: 101, word: "contraceptive" },
      { id: 102, word: "  Capsized " },
      { id: 103, word: "allegation" },
      { id: 104, lemma: "Aftermath" },
      { id: 105, word: "explosion" },
      { id: 106, word: "  EXPLOSION  " },
    ],
    {
      wordIds: [101],
      lemmas: ["capsized", "aftermath"],
    },
  );
  assert.deepEqual(
    result.map((w) => w.id),
    [103, 105],
  );
});
