import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeReview, normalizeSettings, addLocalDays, variantId } from '../js/srs.js';
import { buildCards, buildDailyPlan, buildMistakeQueue, dayCounts } from '../js/scheduler.js';
const settings = normalizeSettings({ dailyNewLimit: 2, dailyReviewLimit: 2, pauseNewWhenBacklog: true, shortDelayMin: 10 });
const T0 = new Date(2026, 0, 5, 10, 0, 0).getTime();
const formulas = [
  { id: 'A', order: 1, highRisk: true, title: 'A' },
  { id: 'B', order: 2, highRisk: false, title: 'B' }
];
const cardOf = (fid, type) => ({ variantId: variantId(fid, type), formulaId: fid, type });
function reviewed(fid, type, when, grade='good') {
  return gradeReview(null, cardOf(fid,type), grade, when, settings, ()=>0);
}

test('变体展开：高风险多一个条件判断', () => {
  const cards = buildCards(formulas);
  assert.deepEqual(cards.map(c=>c.variantId), ['A::recognize','A::write','A::condition','B::recognize','B::write']);
});

test('新学上限与顺序', () => {
  const p = buildDailyPlan({ formulas, states: {}, logs: [], now: T0, settings });
  assert.deepEqual(p.newQueue.map(c=>c.variantId), ['A::recognize','A::write']);
  assert.equal(p.newAvailableTotal, 5); assert.equal(p.backlog, false);
});

test('到期优先逾期：due 早的在前；到期总量超过上限时暂停新学', () => {
  const day = 86400000;
  const states = {
    [variantId('A','recognize')]: { ...reviewed('A','recognize', T0 - 3*day), due: T0 - 2*day },
    [variantId('A','write')]: { ...reviewed('A','write', T0 - day), due: T0 - 24*3600000 }, // 昨日之前，逾期
    [variantId('B','recognize')]: { ...reviewed('B','recognize', T0 - 1000), due: T0 - 1000 }, // 今天早些，逾期
    [variantId('B','write')]: reviewed('B','write', T0 + 5000) // 未到期
  };
  const p = buildDailyPlan({ formulas, states, logs: [], now: T0, settings });
  // 3 个到期 > dailyReviewLimit=2 => backlog 暂停新学，只取最早 2 个
  assert.equal(p.backlog, true); assert.equal(p.dueTotal, 3); assert.equal(p.dueQueue.length, 2);
  assert.deepEqual(p.dueQueue.map(x=>x.variantId), ['A::recognize','A::write']);
  assert.equal(p.newQueue.length, 0); assert.ok(p.overdueCount >= 2);
});

test('复习上限、已学新数、积压消失后可新学', () => {
  const states = { [variantId('A','recognize')]: { ...reviewed('A','recognize', T0-1000), status: 'review', step: 0, intervalDays: 1, due: T0-1000 } };
  const logsToday = [{ at: T0 - 5000, variantId: variantId('A','write'), grade: 'good', wasNew: true, gradeWas: 'good', elapsedMs: 1000 }];
  // A::recognize 已到期且只此一个（1<=2）；今日新学 1/2
  let p = buildDailyPlan({ formulas, states, logs: logsToday, now: T0, settings });
  assert.equal(p.counts.newDone, 1); assert.equal(p.newRemainingRaw, 1); assert.equal(p.newQueue.length, 1);
  assert.equal(p.backlog, false);
  // 今日复习已达上限
  const more = [...logsToday, { at: T0-3000, variantId: 'X', grade: 'good', wasNew: false, elapsedMs: 1000 }, { at: T0-2000, variantId: 'Y', grade: 'good', wasNew: false, elapsedMs: 1000 }];
  p = buildDailyPlan({ formulas, states, logs: more, now: T0, settings });
  assert.equal(p.counts.reviewDone, 2); assert.equal(p.dueQueue.length, 0); assert.equal(p.reviewRemaining, 0);
  assert.equal(p.backlog, true); assert.equal(p.newQueue.length, 0);
});

test('昨天的记录不计入今天；skip 与练习记录不计数', () => {
  const logs = [
    { at: addLocalDays(T0, -1), variantId: 'A::write', grade: 'good', wasNew: true, elapsedMs: 99999 },
    { at: T0, variantId: 'A::write', grade: 'skip', wasNew: true, elapsedMs: 1000 },
    { at: T0, variantId: 'A::recognize', grade: 'good', wasNew: false, practice: true, elapsedMs: 1000 }
  ];
  const c = dayCounts(logs, T0);
  assert.equal(c.newDone, 0); assert.equal(c.reviewDone, 0); assert.equal(c.graded, 0);
});

test('当日短测待办计数', () => {
  const states = { [variantId('A','write')]: reviewed('A','write', T0-60000) };
  const p = buildDailyPlan({ formulas, states, logs: [], now: T0, settings });
  assert.equal(p.pendingShortCount, 1); assert.equal(p.nextShortDue, T0 - 60000 + 10*60000);
});

test('错题强化队列：去重、忽略已解决、最近优先', () => {
  const q = buildMistakeQueue([
    { variantId: 'A::write', resolved: false, lastAt: 100 },
    { variantId: 'A::write', resolved: false, lastAt: 300 },
    { variantId: 'B::write', resolved: true, lastAt: 500 },
    { variantId: 'C::write', resolved: false, lastAt: 200 }
  ]);
  assert.deepEqual(q, ['A::write','C::write']);
});