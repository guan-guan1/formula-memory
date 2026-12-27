import test from 'node:test';
import assert from 'node:assert/strict';
import * as srs from '../js/srs.js';

const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
const settings = srs.normalizeSettings({});
const f = (id, extra = {}) => ({ id, title: id.toUpperCase(), latex: 'x_' + id + '=1', subject: '物理', chapter: '第1章', order: 1, ...extra });
function learnedAt(d, h = 10) {
  let p = srs.newLearningProgress('a', at(d, h), 'b1');
  for (let i = 0; i < 4; i++) p = srs.recordChoice(p, true, at(d, h));
  return srs.recordDictationCorrect(p, at(d, h) + 60000, settings);
}

test('学习日按本地凌晨 04:00 切日，日期键加减跨月/跨年', () => {
  assert.equal(srs.studyDayKey(at(25, 3, 59)), '2026-12-24');
  assert.equal(srs.studyDayKey(at(25, 4, 0)), '2026-12-25');
  assert.equal(srs.studyDayKey(at(25, 23, 59)), '2026-12-25');
  assert.equal(srs.addDayKey('2026-12-31', 1), '2027-01-01');
  assert.equal(srs.addDayKey('2026-03-01', -1), '2026-02-28');
  assert.equal(srs.daysBetweenKeys('2026-12-25', '2027-01-02'), 8);
  assert.equal(srs.dueAtForKey('2026-12-26'), at(26, 4));
  assert.equal(srs.dueLabel('2026-12-25', at(25, 10)), '今天到期');
  assert.equal(srs.dueLabel('2026-12-26', at(25, 10)), '明天到期');
  assert.equal(srs.dueLabel('2026-12-23', at(25, 10)), '已逾期 2 天');
});

test('四选一独立 4 连对才通过，错误只清零当前公式', () => {
  let p = srs.newLearningProgress('a', at(25, 10), 'b1');
  for (let i = 0; i < 3; i++) p = srs.recordChoice(p, true, at(25, 10));
  assert.equal(p.streak, 3); assert.equal(p.choicePassed, false);
  p = srs.recordChoice(p, false, at(25, 10));
  assert.equal(p.streak, 0); assert.equal(p.choicePassed, false); assert.equal(p.choiceAttempts, 4); assert.equal(p.choiceCorrect, 3);
  for (let i = 0; i < 4; i++) p = srs.recordChoice(p, true, at(25, 10));
  assert.equal(p.streak, 4); assert.equal(p.choicePassed, true); assert.equal(p.phase, 'waiting_dictation'); assert.equal(p.status, 'learning');
  assert.equal(srs.nextQuestionKind(p), 'formula2name');
  p = srs.recordChoice(p, false, at(25, 10));
  assert.equal(p.choicePassed, false); assert.equal(p.phase, 'choice');
});

test('两种题型交替：看公式选名称 / 看名称选公式', () => {
  let p = srs.newLearningProgress('a', at(25, 10), 'b1');
  const kinds = [];
  for (let i = 0; i < 4; i++) { kinds.push(srs.nextQuestionKind(p)); p = srs.recordChoice(p, true, at(25, 10)); }
  assert.deepEqual(kinds, ['formula2name', 'name2formula', 'formula2name', 'name2formula']);
});

test('默写：默错只记默写错误并保留四连对，默对才学成并排到次日', () => {
  let p = srs.newLearningProgress('a', at(25, 10), 'b1');
  for (let i = 0; i < 4; i++) p = srs.recordChoice(p, true, at(25, 10));
  p = srs.recordDictationWrong(p, at(25, 11));
  assert.equal(p.choicePassed, true); assert.equal(p.status, 'learning'); assert.equal(p.dictationMisses, 1); assert.equal(p.dictationPassed, false);
  p = srs.recordDictationCorrect(p, at(25, 12), settings);
  assert.equal(p.status, 'review'); assert.equal(p.learnedDayKey, '2026-12-25'); assert.equal(p.dueDayKey, '2026-12-26');
  assert.equal(p.currentIntervalDays, 1); assert.equal(p.reviewStage, 0); assert.equal(p.dictationPassed, true);
  const again = srs.recordDictationCorrect(p, at(25, 12) + 1000, settings);
  assert.equal(again.dictationAttempts, p.dictationAttempts);
  assert.equal(srs.isDue(p, at(26, 3, 59)), false);
  assert.equal(srs.isDue(p, at(26, 4, 0)), true);
});

test('复习：记对升一档、模糊回退一档、记错回最短档并当日重默一次', () => {
  let p = learnedAt(25);
  p = srs.reviewGrade(p, 'good', at(26, 10), settings, () => 0);
  assert.equal(p.reviewStage, 1); assert.equal(p.currentIntervalDays, 2); assert.equal(p.dueDayKey, '2026-12-28');
  p = srs.reviewGrade(p, 'good', at(28, 10), settings, () => 0);
  assert.equal(p.reviewStage, 2); assert.equal(p.currentIntervalDays, 4); assert.equal(p.dueDayKey, '2027-01-01');
  const jan1 = new Date(2027, 0, 1, 10).getTime(); const jan3 = new Date(2027, 0, 3, 10).getTime();
  p = srs.reviewGrade(p, 'hard', jan1, settings, () => 0);
  assert.equal(p.reviewStage, 1); assert.equal(p.currentIntervalDays, 2); assert.equal(p.status, 'review'); assert.equal(p.dueDayKey, '2027-01-03');
  p = srs.reviewGrade(p, 'again', jan3, settings, () => 0);
  assert.equal(p.reviewStage, 0); assert.equal(p.currentIntervalDays, 1); assert.equal(p.dueDayKey, '2027-01-04');
  assert.equal(p.retryPending, true); assert.equal(p.lapseCount, 1); assert.equal(p.stableSince, null);
  assert.equal(srs.isDue(p, at(3, 10)), true);
  p = srs.clearRetry(p, at(3, 10), true);
  assert.equal(p.retryPending, false); assert.equal(p.dueDayKey, '2027-01-04'); assert.equal(p.lapseCount, 1);
  assert.equal(srs.isDue(p, at(3, 10)), false);
});

test('间隔阶梯逐档提升不跳级：1→2→4→7→15→30→60 天后进入 60–90 天抽检', () => {
  let p = learnedAt(25); let now = at(26, 10); const seen = [p.currentIntervalDays];
  const expected = [2, 4, 7, 15, 30, 60];
  for (const interval of expected) {
    p = srs.reviewGrade(p, 'good', now, settings, () => 0);
    seen.push(p.currentIntervalDays);
    assert.equal(p.status, 'review');
    now = srs.dueAtForKey(p.dueDayKey) + 3600000;
  }
  assert.deepEqual(seen, [1, ...expected]);
  p = srs.reviewGrade(p, 'good', now, settings, () => 0);
  assert.equal(p.status, 'stable'); assert.equal(p.currentIntervalDays, 60); assert.equal(p.stableChecks, 0); assert.ok(p.stableSince);
  now = srs.dueAtForKey(p.dueDayKey) + 3600000;
  p = srs.reviewGrade(p, 'good', now, settings, () => 0.5);
  assert.equal(p.status, 'stable'); assert.equal(p.stableChecks, 1); assert.ok(p.currentIntervalDays >= 60 && p.currentIntervalDays <= 90);
  const h = srs.reviewGrade(p, 'hard', now + 86400000, settings, () => 0);
  assert.equal(h.status, 'review'); assert.equal(h.stableSince, null); assert.equal(h.reviewStage, 5); assert.equal(h.currentIntervalDays, 30);
});

test('每日复习队列：逾期优先、受上限限制、当日重默不占新名额', () => {
  const fs = [f('a'), f('b'), f('c'), f('d')];
  const mk = (id, due, retry = false) => ({ ...learnedAt(25), id, dueDayKey: due, retryPending: retry });
  const states = { a: mk('a', '2026-12-23'), b: mk('b', '2026-12-24', true), c: mk('c', '2026-12-26'), d: { ...srs.newLearningProgress('d', at(25, 10), 'b1') } };
  const queue = srs.buildReviewQueue(fs, states, at(25, 10), settings);
  assert.deepEqual(queue.map(x => x.formulaId), ['a', 'b']); assert.equal(queue[1].retry, true);
  const limited = srs.buildReviewQueue(fs, states, at(25, 10), { ...settings, dailyReviewLimit: 0 });
  assert.deepEqual(limited.map(x => x.formulaId), ['b']);
  const none = srs.buildReviewQueue(fs, states, at(25, 10), { ...settings, planSubject: '数学' });
  assert.equal(none.length, 0);
  assert.deepEqual(srs.dueReviewSummary(states, fs, at(25, 10), settings), { due: 1, retry: 1, total: 2 });
});

test('新学计划：数量上限、学科章节范围、顺序/随机、积压暂停与配额扣减', () => {
  const fs = Array.from({ length: 14 }, (_, i) => f('f' + String(i).padStart(2, '0'), { order: i + 1, subject: i < 12 ? '物理' : '数学', chapter: i % 2 ? 'B' : 'A' }));
  let r = srs.selectNewCandidates(fs, {}, at(25, 10), settings);
  assert.equal(r.paused, false); assert.equal(r.candidates.length, 10);
  assert.equal(r.candidates[0].id, 'f00');
  r = srs.selectNewCandidates(fs, {}, at(25, 10), { ...settings, planSubject: '物理', planChapter: 'A' });
  assert.equal(r.candidates.length, 6); assert.ok(r.candidates.every(x => x.subject === '物理' && x.chapter === 'A'));
  r = srs.selectNewCandidates(fs, {}, at(25, 10), { ...settings, roundSize: 5, planOrder: 'random', dailyNewLimit: 30 }, () => 0.5);
  assert.equal(r.candidates.length, 5); assert.equal(new Set(r.candidates.map(x => x.id)).size, 5);
  const todayLearned = { f00: { ...learnedAt(25, 8), id: 'f00' }, f01: { ...learnedAt(25, 8), id: 'f01' }, f02: { ...learnedAt(25, 8), id: 'f02' } };
  r = srs.selectNewCandidates(fs, todayLearned, at(25, 10), settings);
  assert.equal(r.candidates.length, 7); assert.ok(!r.candidates.some(x => ['f00', 'f01', 'f02'].includes(x.id)));
  const dueState = { f00: { ...learnedAt(24), id: 'f00', dueDayKey: '2026-12-25' } };
  r = srs.selectNewCandidates(fs, dueState, at(25, 10), { ...settings, dailyReviewLimit: 0 });
  assert.equal(r.paused, true); assert.equal(r.candidates.length, 0);
  r = srs.selectNewCandidates(fs, dueState, at(25, 10), { ...settings, dailyReviewLimit: 0, pauseNewWhenBacklog: false });
  assert.equal(r.paused, false); assert.equal(r.candidates.length, 10);
  r = srs.selectNewCandidates(fs, {}, at(25, 10), { ...settings, dailyNewLimit: 0 });
  assert.equal(r.candidates.length, 0); assert.equal(r.paused, false);
});

test('新学轮次：统计各阶段数量，全部默写通过后轮次结束', () => {
  const fs = [f('a'), f('b')];
  let states = {}; const batch = srs.startBatch(['a', 'b'], at(25, 10), () => 0);
  states.a = srs.newLearningProgress('a', at(25, 10), batch.id); states.b = srs.newLearningProgress('b', at(25, 10), batch.id);
  assert.equal(srs.batchCounts(batch, states).choicePending.length, 2);
  for (let i = 0; i < 4; i++) states.a = srs.recordChoice(states.a, true, at(25, 10));
  let c = srs.batchCounts(batch, states);
  assert.deepEqual(c.choicePending, ['b']); assert.deepEqual(c.dictationPending, ['a']); assert.equal(c.complete, false);
  assert.ok(srs.activeBatchFrom(batch, states));
  states.a = srs.recordDictationCorrect(states.a, at(25, 11), settings);
  assert.equal(srs.activeBatchFrom(batch, states).id, batch.id);
  for (let i = 0; i < 4; i++) states.b = srs.recordChoice(states.b, true, at(25, 11));
  states.b = srs.recordDictationCorrect(states.b, at(25, 11), settings);
  c = srs.batchCounts(batch, states); assert.equal(c.complete, true); assert.equal(srs.activeBatchFrom(batch, states), null);
});

test('暂停与标熟：学习/复习进度可恢复，标熟移出日常队列后再恢复从最短档开始', () => {
  let p = srs.newLearningProgress('a', at(25, 10), 'b1');
  for (let i = 0; i < 3; i++) p = srs.recordChoice(p, true, at(25, 10));
  let s = srs.suspendProgress(p, at(25, 11));
  assert.equal(s.status, 'suspended'); assert.equal(s.streak, 3);
  let back = srs.resumeProgress(s, at(25, 12), settings);
  assert.equal(back.status, 'learning'); assert.equal(back.batchId, 'b1'); assert.equal(back.streak, 3);
  let r = learnedAt(25);
  r = srs.reviewGrade(r, 'good', at(26, 10), settings, () => 0);
  const suspended = srs.suspendProgress(r, at(27, 10));
  assert.equal(suspended.status, 'suspended'); assert.equal(srs.isDue(suspended, at(28, 10)), false);
  const resumed = srs.resumeProgress(suspended, at(27, 11), settings);
  assert.equal(resumed.status, 'review'); assert.equal(resumed.reviewStage, r.reviewStage); assert.equal(resumed.dueDayKey, r.dueDayKey);
  const mastered = srs.markMastered(r, at(27, 10));
  assert.equal(mastered.status, 'mastered'); assert.equal(srs.isDue(mastered, at(28, 10)), false);
  const re = srs.resumeProgress(mastered, at(27, 12), settings);
  assert.equal(re.status, 'review'); assert.equal(re.reviewStage, 0); assert.equal(re.currentIntervalDays, 1); assert.equal(re.dueDayKey, '2026-12-28');
});

test('四选一题目：四个不重复选项、仅一个正确项，两种题型对应展示内容', () => {
  const fs = [f('a'), f('b'), f('c'), f('d'), f('e')];
  for (const kind of ['formula2name', 'name2formula']) {
    const q = srs.buildChoiceQuestion(fs[0], fs, kind, () => 0.3);
    assert.equal(q.kind, kind); assert.equal(q.options.length, 4); assert.equal(q.correctId, 'a');
    assert.equal(q.options.filter(o => o.correct).length, 1);
    assert.equal(new Set(q.options.map(o => o.id)).size, 4);
    assert.equal(q.promptTitle, 'A'); assert.equal(q.promptLatex, fs[0].latex);
    for (const o of q.options) { if (kind === 'formula2name') { assert.equal(typeof o.text, 'string'); assert.equal(o.latex, null); } else { assert.ok(typeof o.latex === 'string' && o.latex.length > 0); } }
  }
});

test('设置归一化：兼容旧字段、间隔去重升序、稳定区间合法', () => {
  assert.equal(srs.normalizeSettings({ dailyNewCount: 7 }).dailyNewLimit, 7);
  const s = srs.normalizeSettings({ intervals: [7, 1, 4, 1, 2], stableMinDays: 10, stableMaxDays: 5 });
  assert.deepEqual(s.intervals, [1, 2, 4, 7]); assert.equal(s.stableMinDays, 30); assert.equal(s.stableMaxDays, 30);
  assert.equal(srs.normalizeSettings({ reminderTime: '25:00' }).reminderTime, '20:00');
  assert.equal(srs.normalizeSettings({ intervals: [1] }).intervals.length, 7);
});


test('新学自评与看答案：只有选对且记住了才计独立正确，错误/模糊/不认识/看答案都归零', () => {
  let p = srs.newLearningProgress('a', at(25, 10), 'b1');
  p = srs.recordChoiceOutcome(p, { correct: true, rating: 'remembered' }, at(25, 10));
  assert.equal(p.streak, 1); assert.equal(p.choiceAttempts, 1); assert.equal(p.choiceCorrect, 1); assert.equal(p.choiceRemembered, 1); assert.equal(p.choiceReveals, 0);
  p = srs.recordChoiceOutcome(p, { correct: true, rating: 'fuzzy' }, at(25, 10));
  assert.equal(p.streak, 0); assert.equal(p.choicePassed, false); assert.equal(p.choiceAttempts, 2); assert.equal(p.choiceCorrect, 2); assert.equal(p.choiceRemembered, 1);
  p = srs.recordChoiceOutcome(p, { correct: true, rating: 'remembered' }, at(25, 10));
  p = srs.recordChoiceOutcome(p, { correct: true, rating: 'remembered' }, at(25, 10));
  p = srs.recordChoiceOutcome(p, { correct: true, rating: 'remembered' }, at(25, 10));
  p = srs.recordChoiceOutcome(p, { correct: true, rating: 'remembered' }, at(25, 10));
  assert.equal(p.streak, 4); assert.equal(p.choicePassed, true); assert.equal(p.phase, 'waiting_dictation');
  let q = srs.newLearningProgress('b', at(25, 10), 'b1');
  q = srs.recordChoiceOutcome(q, { correct: false, rating: 'remembered', revealed: false }, at(25, 10));
  assert.equal(q.streak, 0); assert.equal(q.choicePassed, false); assert.equal(q.choiceCorrect, 0); assert.equal(q.choiceRemembered, 0);
  q = srs.recordChoiceOutcome(q, { correct: true, rating: 'remembered', revealed: true }, at(25, 10));
  assert.equal(q.streak, 0); assert.equal(q.choiceAttempts, 1); assert.equal(q.choiceCorrect, 0); assert.equal(q.choiceReveals, 1); assert.equal(q.choiceRemembered, 0);
  q = srs.recordChoiceOutcome(q, { correct: true, rating: 'unknown' }, at(25, 10));
  assert.equal(q.streak, 0); assert.equal(q.choiceAttempts, 2); assert.equal(q.choiceCorrect, 1); assert.equal(q.choiceRemembered, 0);
});

test('阅读专用概念条目不进入新学与复习队列，也不作为四选一干扰项', () => {
  const formulas = [f('a', { title: 'alpha', latex: 'a=1' }), f('b', { title: 'beta', latex: 'b=2' }), f('c', { title: 'gamma', latex: 'c=3' }), f('d', { title: 'delta', latex: 'd=4' }), { ...f('z'), title: '仅阅读', latex: 'z=9', quizEnabled: false }];
  const cand = srs.selectNewCandidates(formulas, {}, at(25, 10), settings).candidates.map(x => x.id);
  assert.equal(cand.includes('z'), false);
  const pz = { ...srs.newLearningProgress('z', at(25, 9), 'b1'), status: 'review', choicePassed: true, dictationPassed: true, learnedDayKey: '2026-12-24', dueDayKey: '2026-12-25', reviewStage: 0, currentIntervalDays: 1 };
  assert.equal(srs.buildReviewQueue(formulas, { z: pz }, at(25, 10), settings).length, 0);
  const q = srs.buildChoiceQuestion(formulas[0], formulas, 'name2formula', () => 0.2);
  assert.equal(q.options.some(o => o.id === 'z'), false);
  assert.equal(q.options.length, 4);
});

test('复习设置：每轮默认 10 条并可配置，限制在 1–30', () => {
  const d = srs.normalizeSettings({});
  assert.equal(d.reviewRoundSize, 10);
  assert.equal(srs.normalizeSettings({ reviewRoundSize: '15' }).reviewRoundSize, 15);
  assert.equal(srs.normalizeSettings({ reviewRoundSize: 0 }).reviewRoundSize, 1);
  assert.equal(srs.normalizeSettings({ reviewRoundSize: 999 }).reviewRoundSize, 30);
  assert.equal(srs.normalizeSettings({ reviewRoundSize: 'abc' }).reviewRoundSize, 10);
});

test('新学自评「不认识」会让之后复习提前；markAccelerate 幂等', () => {
  let p = srs.newLearningProgress('a', at(25, 10), 'b1');
  p = srs.recordChoiceOutcome(p, { correct: true, rating: 'remembered' }, at(25, 10));
  assert.equal(p.accelerate, false);
  p = srs.recordChoiceOutcome(p, { correct: true, rating: 'unknown' }, at(25, 10));
  assert.equal(p.accelerate, true);
  const once = srs.markAccelerate(p, at(25, 11));
  const twice = srs.markAccelerate(once, at(25, 12));
  assert.equal(once, p);
  assert.equal(twice, once);
});

test('有失误标记的公式，之后复习间隔提前一档；无标记保持常规/稳定抽检', () => {
  const base = learnedAt(25, 10);
  assert.equal(base.reviewStage, 0); assert.equal(base.dueDayKey, '2026-12-26');
  const normal = srs.reviewGrade(base, 'good', at(26, 10), settings);
  assert.equal(normal.reviewStage, 1);
  assert.equal(normal.currentIntervalDays, settings.intervals[1]);
  assert.equal(normal.dueDayKey, srs.addDayKey('2026-12-26', settings.intervals[1]));
  const fast = srs.reviewGrade(srs.markAccelerate(base, at(25, 11)), 'good', at(26, 10), settings);
  assert.equal(fast.reviewStage, 1);
  assert.equal(fast.currentIntervalDays, settings.intervals[0]);
  assert.equal(fast.dueDayKey, srs.addDayKey('2026-12-26', settings.intervals[0]));
  const flaggedHard = srs.markAccelerate({ ...base, reviewStage: 2, status: 'review', currentIntervalDays: 4 }, at(26, 9));
  const hard = srs.reviewGrade(flaggedHard, 'hard', at(26, 10), settings);
  assert.equal(hard.reviewStage, 1);
  assert.equal(hard.currentIntervalDays, settings.intervals[0]);
  assert.equal(srs.reviewGrade(base, 'hard', at(26, 10), settings).currentIntervalDays, settings.intervals[0]);
});
