import test from 'node:test';
import assert from 'node:assert/strict';
import { computeStats, pct, daysWindow } from '../js/stats.js';
import { newLearningProgress, normalizeSettings } from '../js/srs.js';

const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
const log = (atTs, kind, extra = {}) => ({ id: 'l' + Math.random(), at: atTs, engineVersion: 2, kind, formulaId: 'a', subject: '物理', chapter: '第1章', elapsedMs: 60000, ...extra });
const fs = [1, 2, 3, 4].map(i => ({ id: ['a', 'b', 'c', 'd'][i - 1], subject: '物理', chapter: '第' + i + '章' }));
const states = {
  a: { ...newLearningProgress('a', at(25, 9), 'b1'), status: 'review', choicePassed: true, dictationPassed: true, learnedDayKey: '2026-12-25', dueDayKey: '2026-12-26', reviewStage: 0, currentIntervalDays: 1, choiceAttempts: 4, choiceCorrect: 4, dictationAttempts: 1 },
  b: { ...newLearningProgress('b', at(24, 9), 'b1'), status: 'review', choicePassed: true, dictationPassed: true, learnedDayKey: '2026-12-24', dueDayKey: '2026-12-25', reviewStage: 0, currentIntervalDays: 1 },
  c: { ...newLearningProgress('c', at(24, 9), 'b1'), status: 'review', choicePassed: true, dictationPassed: true, learnedDayKey: '2026-12-24', dueDayKey: '2026-12-26', reviewStage: 0, retryPending: true },
  d: { ...newLearningProgress('d', at(20, 9), 'b1'), status: 'stable', choicePassed: true, dictationPassed: true, learnedDayKey: '2026-12-01', dueDayKey: '2026-12-30', reviewStage: 6, currentIntervalDays: 60, stableChecks: 1 }
};
const logs = [
  log(at(24, 10), 'choice', { correct: true, elapsedMs: 30000 }),
  log(at(25, 9), 'choice', { correct: true, subject: '物理', chapter: '第1章' }),
  log(at(25, 9, 1), 'choice', { correct: true, subject: '物理', chapter: '第1章' }),
  log(at(25, 9, 2), 'choice', { correct: false, subject: '数学', chapter: '函数' }),
  log(at(25, 9, 3), 'dictation', { correct: false, formulaId: 'a', subject: '物理', chapter: '第2章' }),
  log(at(25, 10), 'review', { formulaId: 'b', grade: 'again', retry: false }),
  log(at(25, 10, 1), 'retry', { formulaId: 'c', correct: true, retry: true }),
  { id: 'old', at: at(22, 10), engineVersion: 1, kind: 'review', grade: 'good', formulaId: 'a', elapsedMs: 999999 },
  { id: 'old2', at: at(21, 10), engineVersion: 1, kind: 'choice', correct: true }
];

test('pct 与时间窗口', () => {
  assert.equal(pct(1, 2), 50); assert.equal(pct(1, 3), 33); assert.equal(pct(0, 0), null);
  const win = daysWindow(logs.filter(l => l.engineVersion === 2), '2026-12-25', 7);
  assert.equal(win.length, 7);
});

test('学习统计只计新版日志：正确率、默写错误率、用时、薄弱章节', () => {
  const s = computeStats({ formulas: fs, states, logs, settings: normalizeSettings({}), notes: { a: { id: 'a', content: 'x' }, b: { id: 'b', content: 'y' } }, feedback: [{ id: 'fb1' }] }, at(25, 20));
  assert.equal(s.dayKey, '2026-12-25');
  assert.equal(s.today.choice.attempts, 3); assert.equal(s.today.choice.correct, 2); assert.equal(s.today.choiceAccuracy, 67);
  assert.equal(s.today.dictation.attempts, 1); assert.equal(s.today.dictation.wrong, 1); assert.equal(s.today.dictationWrongRate, 100);
  assert.equal(s.today.review.total, 1); assert.equal(s.today.review.again, 1); assert.equal(s.today.reviewPassRate, 0);
  assert.equal(s.all.choice.attempts, 4); assert.equal(s.all.choice.correct, 3); assert.equal(s.all.choiceAccuracy, 75);
  assert.equal(s.all.review.total, 1); assert.equal(s.all.minutes, 6.5);
  assert.equal(s.today.newLearned, 1); assert.equal(s.reviewedToday, 1); assert.equal(s.retriesDone, 1);
  assert.equal(s.summary.due, 1); assert.equal(s.summary.retry, 1); assert.equal(s.summary.total, 2);
  assert.equal(s.duePool, 3); assert.equal(s.dueCompletion, 33);
  assert.equal(s.streakDays, 2); assert.equal(s.learningDays, 2);
  assert.equal(s.totals.formulas, 4); assert.equal(s.totals.started, 4); assert.equal(s.totals.learned, 4); assert.equal(s.totals.stable, 1); assert.equal(s.totals.notes, 2); assert.equal(s.totals.feedback, 1);
  assert.deepEqual(s.status, { learning: 0, review: 3, stable: 1, suspended: 0, mastered: 0 });
  assert.equal(s.weakChapters[0].key, '数学 · 函数'); assert.equal(s.weakChapters[0].errors, 1);
  const byKey = Object.fromEntries(s.weakChapters.map(x => [x.key, x]));
  assert.equal(byKey['物理 · 第1章'].attempts, 4); assert.equal(byKey['物理 · 第1章'].errors, 1);
  assert.equal(byKey['物理 · 第2章'].errors, 1);
  assert.equal(s.activity.length, 14); assert.equal(s.activity[13].key, '2026-12-25');
});

test('无记录时不产生 NaN/虚假 100%，完成率无到期为 null', () => {
  const s = computeStats({ formulas: [], states: {}, logs: [], settings: {} }, at(25, 20));
  assert.equal(s.today.choiceAccuracy, null); assert.equal(s.today.dictationWrongRate, null); assert.equal(s.today.reviewPassRate, null);
  assert.equal(s.dueCompletion, null); assert.equal(s.streakDays, 0); assert.equal(s.totals.started, 0);
  assert.equal(s.today.minutes, 0); assert.equal(s.d7.review.total, 0);
});

test('今日只显示今日统计，昨日答对不混入今日正确率', () => {
  const onlyOld = [log(at(24, 10), 'choice', { correct: true })];
  const s = computeStats({ formulas: fs, states: {}, logs: onlyOld, settings: {} }, at(25, 9));
  assert.equal(s.today.choice.attempts, 0); assert.equal(s.today.count, 0); assert.equal(s.streakDays, 1);
  assert.equal(s.d7.choice.attempts, 1); assert.equal(s.d7.choiceAccuracy, 100);
});


test('新学自评与看答案单独统计，看答案不混入四选一作答次数', () => {
  const rated = [
    log(at(25, 11), 'choice', { correct: true, rating: 'remembered', revealed: false }),
    log(at(25, 11, 1), 'choice', { correct: true, rating: 'fuzzy', revealed: false }),
    log(at(25, 11, 2), 'choice', { correct: false, rating: 'unknown', revealed: false }),
    log(at(25, 11, 3), 'choice_reveal', { correct: false, rating: 'remembered', revealed: true, selectedId: null })
  ];
  const s = computeStats({ formulas: fs, states: {}, logs: rated, settings: normalizeSettings({}) }, at(25, 20));
  assert.equal(s.today.choice.attempts, 3); assert.equal(s.today.choice.correct, 2); assert.equal(s.today.choiceAccuracy, 67);
  assert.equal(s.today.choiceReveals, 1);
  assert.deepEqual(s.today.selfRatings, { remembered: 2, fuzzy: 1, unknown: 1 });
  assert.equal(s.today.choice.remembered, 1);
});
