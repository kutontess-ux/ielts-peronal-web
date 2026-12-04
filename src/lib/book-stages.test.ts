import test from "node:test";
import assert from "node:assert/strict";
import type { Word } from "./mock";
import {
  buildBookStages,
  computeNextStageRecord,
  findBookStageByQuery,
  parseBookStageId,
  resolveBookProgress,
  resolveStageProgress,
  type BookStageProgressRecord,
} from "./book-stages";

function makeWord(
  id: number,
  overrides: Partial<Word> = {}
): Word {
  return {
    id,
    word: `word_${id}`,
    ipa: `/w${id}/`,
    pos: "n",
    vi: `nghĩa ${id}`,
    en: `def ${id}`,
    example: `example ${id}`,
    level: "B1",
    topic: "Education",
    awl: false,
    source: "book-3000",
    ...overrides,
  };
}

test("1. buildBookStages chia lô 25 từ, sắp xếp Beginner -> Intermediate -> Advanced và ổn định theo id ASC", () => {
  const words: Word[] = [
    // Cố tình đảo lộn thứ tự đầu vào
    makeWord(50, { level: "C1", topic: "Technology" }),
    ...Array.from({ length: 30 }, (_, idx) =>
      makeWord(30 - idx, { level: "A2", topic: "Education" })
    ),
    makeWord(40, { level: "B2", topic: "Environment" }),
  ];

  const stages = buildBookStages("book-3000", words, 25);
  assert.equal(stages.length, 4);

  // Chặng 1 & 2: Beginner Education (25 từ + 5 từ), xếp đúng từ id 1..25 rồi 26..30
  assert.equal(stages[0].stageNumber, 1);
  assert.equal(stages[0].tier, "Beginner");
  assert.equal(stages[0].titleEn, "Education · Part 1");
  assert.equal(stages[0].subtitleVi, "1. Giáo dục (Phần 1/2)");
  assert.equal(stages[0].words.length, 25);
  assert.equal(stages[0].words[0].id, 1);
  assert.equal(stages[0].words[24].id, 25);

  assert.equal(stages[1].stageNumber, 2);
  assert.equal(stages[1].words.length, 5);
  assert.equal(stages[1].words[0].id, 26);
  assert.equal(stages[1].words[4].id, 30);

  // Chặng 3: Intermediate Environment
  assert.equal(stages[2].stageNumber, 3);
  assert.equal(stages[2].tier, "Intermediate");
  assert.equal(stages[2].topicVi, "Môi trường");

  // Chặng 4: Advanced Technology
  assert.equal(stages[3].stageNumber, 4);
  assert.equal(stages[3].tier, "Advanced");
  assert.equal(stages[3].topicVi, "Công nghệ");

  // Nạp thêm từ mới id=99 vào Education Beginner không làm đổi danh sách từ của Chặng 1
  const stagesAfterSeed = buildBookStages(
    "book-3000",
    [...words, makeWord(99, { level: "B1", topic: "Education" })],
    25
  );
  assert.deepEqual(
    stagesAfterSeed[0].words.map((w) => w.id),
    stages[0].words.map((w) => w.id)
  );
  assert.equal(stagesAfterSeed[1].words.length, 6);
  assert.equal(stagesAfterSeed[1].words[5].id, 99);
});

test("2. findBookStageByQuery và parseBookStageId định vị chính xác chặng học", () => {
  const words = Array.from({ length: 30 }, (_, i) =>
    makeWord(i + 1, { level: "B1", topic: "Work" })
  );
  const found = findBookStageByQuery("book-3000", words, {
    tier: "Beginner",
    topic: "Work",
    part: 2,
  });
  assert.ok(found);
  assert.equal(found.stage.stageNumber, 2);
  assert.equal(found.totalStages, 2);

  const parsed = parseBookStageId(found.stage.id);
  assert.deepEqual(parsed, {
    bookId: "book-3000",
    tier: "Beginner",
    topic: "Work",
    part: 2,
  });
});

test("3. computeNextStageRecord phân biệt Flashcards (in_progress) và Learn/Test >= 70% (completed)", () => {
  const stageId = "book:book-3000:Beginner:Education:p1";

  // Học Flashcards 100% vẫn chỉ là Đang học
  const afterFlashcards = computeNextStageRecord(undefined, {
    bookId: "book-3000",
    stageId,
    mode: "flashcards",
    scorePct: 100,
    learnedWordIds: [1, 2, 3],
    nowIso: "2026-12-04T01:00:00.000Z",
  });
  assert.equal(afterFlashcards.status, "in_progress");
  assert.equal(afterFlashcards.bestScore, null);
  assert.deepEqual(afterFlashcards.learnedWordIds, [1, 2, 3]);

  // Làm bài Học 60% (< 70%) -> vẫn Đang học, lưu bestScore = 60
  const afterLowLearn = computeNextStageRecord(afterFlashcards, {
    bookId: "book-3000",
    stageId,
    mode: "learn",
    scorePct: 60,
    learnedWordIds: [3, 4],
    nowIso: "2026-12-04T02:00:00.000Z",
  });
  assert.equal(afterLowLearn.status, "in_progress");
  assert.equal(afterLowLearn.bestScore, 60);
  assert.deepEqual(afterLowLearn.learnedWordIds.sort((a, b) => a - b), [1, 2, 3, 4]);

  // Làm bài Kiểm tra 85% (>= 70%) -> Hoàn thành!
  const afterPassTest = computeNextStageRecord(afterLowLearn, {
    bookId: "book-3000",
    stageId,
    mode: "test",
    scorePct: 85,
    learnedWordIds: [5],
    nowIso: "2026-12-04T03:00:00.000Z",
  });
  assert.equal(afterPassTest.status, "completed");
  assert.equal(afterPassTest.bestScore, 85);
  assert.equal(afterPassTest.completedAt, "2026-12-04T03:00:00.000Z");

  // Ôn lại bằng Flashcards sau khi đã completed -> vẫn giữ trạng thái completed
  const afterRevisit = computeNextStageRecord(afterPassTest, {
    bookId: "book-3000",
    stageId,
    mode: "flashcards",
    scorePct: 50,
    learnedWordIds: [6],
    nowIso: "2026-12-04T04:00:00.000Z",
  });
  assert.equal(afterRevisit.status, "completed");
  assert.equal(afterRevisit.bestScore, 85);
});

test("4. resolveBookProgress kết hợp Hybrid (stage records + SRS reviews) và chọn đúng Chặng hiện tại tô vàng", () => {
  const words = [
    ...Array.from({ length: 10 }, (_, i) =>
      makeWord(i + 1, { level: "A2", topic: "Education" })
    ),
    ...Array.from({ length: 10 }, (_, i) =>
      makeWord(i + 11, { level: "B2", topic: "Work" })
    ),
    ...Array.from({ length: 10 }, (_, i) =>
      makeWord(i + 21, { level: "C1", topic: "Science" })
    ),
  ];

  const stages = buildBookStages("book-3000", words, 10);
  assert.equal(stages.length, 3);

  // Ban đầu chưa học gì -> Chặng 1 là currentStage
  const initial = resolveBookProgress("book-3000", stages, {}, new Set());
  assert.equal(initial.percent, 0);
  assert.equal(initial.currentStageId, stages[0].id);

  // Chặng 1 đã thuộc toàn bộ 10 từ qua SRS reviews (dù chưa mở chặng), Chặng 2 chưa học, Chặng 3 đang học dở 5 từ
  const srsReviewed = new Set<number>([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const stageMap: Record<string, BookStageProgressRecord> = {
    [stages[2].id]: {
      stageId: stages[2].id,
      bookId: "book-3000",
      status: "in_progress",
      bestScore: null,
      lastScore: 100,
      lastMode: "flashcards",
      learnedWordIds: [21, 22, 23, 24, 25],
      studyCount: 1,
      lastStudiedAt: "2026-12-04T05:00:00.000Z",
      completedAt: null,
    },
  };

  const hybrid = resolveBookProgress("book-3000", stages, stageMap, srsReviewed);
  // Chặng 1 tự động completed nhờ SRS đủ 10/10 từ
  const sp1 = resolveStageProgress(stages[0], stageMap, srsReviewed);
  assert.equal(sp1.status, "completed");
  assert.equal(hybrid.completedStages, 1);
  assert.equal(hybrid.inProgressStages, 1);
  // Tổng từ đã học = 10 (Chặng 1) + 5 (Chặng 3) = 15 / 30 = 50%
  assert.equal(hybrid.learnedWords, 15);
  assert.equal(hybrid.percent, 50);
  // Ưu tiên tô vàng chặng đang học dở (Chặng 3)
  assert.equal(hybrid.currentStageId, stages[2].id);
});
