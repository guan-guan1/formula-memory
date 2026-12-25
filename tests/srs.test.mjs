import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSettings, gradeReview, nextDue, addLocalDays, dateKey, isDue, isDimensionStable, isComprehensiveCandidate, suspendState, resumeState, markMastered } from '../js/srs.js';
const card = { variantId: 'T::write', formulaId: 'T', type: 'write' };
const settings = normalizeSettings({ shortDelayMin: 10, stableMinDays: 60, stableMaxDays: 90, intervals: [1,2,4,7,15,30,60] });
// 用本地中午作为基准，避免跨日边界干扰测试
const T0 = new Date(2026, 0, 5, 12, 0, 0).getTime();
const g = (s, grade, now, rng=()=>0) => gradeReview(s, card, grade, now, settings, rng);
const at = (s, now) => g(s, 'good', now);

test('new + good -> 当日短测；短测通过 -> 1天档', () => {
  let s = g(null, 'good', T0);
  assert.equal(s.status, 'learning'); assert.equal(s.step, 0);
  assert.equal(s.due, T0 + 10*60000); assert.equal(s.reps, 1);
  const T1 = T0 + 10*60000;
  assert.equal(isDue(s, T0), false); assert.equal(isDue(s, T1), true);
  s = at(s, T1);
  assert.equal(s.status, 'review'); assert.equal(s.step, 0); assert.equal(s.intervalDays, 1);
  assert.equal(s.due, addLocalDays(T1, 1));
});

test('new + again：当日重学、不升级；随后 good -> 短测；再 hard -> 回炉', () => {
  let s = g(null, 'again', T0);
  assert.equal(s.status, 'learning'); assert.equal(s.step, -1); assert.equal(s.due, T0);
  assert.equal(s.lapses, 1); assert.equal(s.streak, 0);
  s = at(s, T0 + 60000);
  assert.equal(s.status, 'learning'); assert.equal(s.step, 0); assert.equal(s.due, T0 + 60000 + 10*60000);
  s = g(s, 'hard', T0 + 2*60000 + 10*60000);
  assert.equal(s.status, 'relearning'); assert.equal(s.step, -1); assert.equal(s.due, T0 + 2*60000 + 10*60000);
});

test('复习序列 1→2→4→7→15→30 不跳级；easy 也只升一级；到 60 天档且两轮独立正确 → 稳定', () => {
  let now = T0; let s = g(null, 'good', now); now = s.due; s = at(s, now);
  const seen = [];
  for (let i=0;i<4;i++) { now = s.due; s = at(s, now); seen.push([s.status, s.step, s.intervalDays]); }
  assert.deepEqual(seen, [['review',1,2],['review',2,4],['review',3,7],['review',4,15]]);
  now = s.due; s = g(s, 'easy', now);
  assert.equal(s.step, 5); assert.equal(s.intervalDays, 30); assert.equal(s.status, 'review');
  // 30 天复习独立正确：这是最近第二轮的 ≥7 天独立正确，到达 60 天档 → 已稳定
  now = s.due; s = at(s, now);
  assert.equal(s.status, 'stable'); assert.equal(s.step, 6); assert.equal(s.intervalDays, 60);
  assert.equal(s.due, addLocalDays(now, 60)); assert.equal(s.stableSince, now);
  // 稳定后抽检：随机 60–90 天
  const rng06 = () => 0.999;
  const before = s;
  const next = g(s, 'good', s.due, rng06);
  assert.equal(next.status, 'stable'); assert.equal(next.intervalDays, 90);
  assert.equal(next.due, addLocalDays(before.due, 90)); assert.equal(next.stableChecks, 1);
  assert.equal(before.status, 'stable'); // 纯函数，不修改入参
});

test('稳定后 hard 回退到 30 天档；again 回学习阶段', () => {
  let s = g(null, 'good', T0); let now = T0;
  for (let i=0;i<8;i++) { now = s.due; s = at(s, now); if (s.status==='stable') break; }
  assert.equal(s.status, 'stable');
  const hard = g(s, 'hard', s.due);
  assert.equal(hard.status, 'review'); assert.equal(hard.step, 5); assert.equal(hard.intervalDays, 30);
  const again = g(s, 'again', s.due);
  assert.equal(again.status, 'relearning'); assert.equal(again.step, -1); assert.equal(again.intervalDays, 0); assert.equal(again.due, s.due);
});

test('复习中 hard：不升级、回退一级，按回退后的间隔到期', () => {
  let s = g(null, 'good', T0); let now = s.due; s = at(s, now);
  now = s.due; s = at(s, now); // step1, 2d
  now = s.due; s = at(s, now); // step2, 4d
  now = s.due; s = at(s, now); // step3, 7d
  const before = s;
  s = g(s, 'hard', now);
  assert.equal(s.status, 'review'); assert.equal(s.step, 2); assert.equal(s.intervalDays, 4);
  assert.equal(s.due, addLocalDays(now, 4)); assert.equal(s.streak, 0);
  assert.equal(before.step, 3);
});

test('复习中 again：回学习阶段，当日重现；随后 good → 短测 → 1 天档重新开始', () => {
  let s = g(null, 'good', T0); let now = s.due; s = at(s, now);
  now = s.due; s = g(s, 'again', now);
  const failedAt = now;
  assert.equal(s.status, 'relearning'); assert.equal(s.step, -1); assert.equal(s.lapses, 1);
  assert.ok(isDue(s, failedAt));
  s = at(s, failedAt + 1000);
  assert.equal(s.status, 'learning'); assert.equal(s.step, 0); assert.equal(s.due, failedAt + 1000 + 10*60000);
  now = s.due; s = at(s, now);
  assert.equal(s.status, 'review'); assert.equal(s.step, 0); assert.equal(s.intervalDays, 1);
});

test('skip 不改变状态、不记对错、不记历史', () => {
  const init = g(null, 'good', T0);
  const skipped = g(init, 'skip', T0 + 99999);
  assert.deepEqual(skipped, init);
  assert.notEqual(skipped, init);
  let s = g(null, 'again', T0);
  const before = structuredClone(s);
  assert.deepEqual(g(s, 'skip', T0 + 1000), before);
});

test('暂停 / 恢复 / 标熟 / 取消标熟', () => {
  let s = g(null, 'good', T0); let now = T0; s = at(s, now);
  now = s.due; s = at(s, now); // step1 2d
  const due = s.due;
  const p = suspendState(s, now + 1000);
  assert.equal(p.status, 'suspended'); assert.equal(p.due, due); assert.equal(isDue(p, due + 1), false);
  assert.equal(g(p, 'good', due + 1).status, 'suspended'); // 已暂停不进评分
  const r = resumeState(p, now + 2000, settings);
  assert.equal(r.status, 'review'); assert.equal(r.due, due); assert.equal(r.step, s.step);
  const m = markMastered(s, now + 3000);
  assert.equal(m.status, 'mastered'); assert.equal(m.due, null);
  assert.equal(g(m, 'again', now + 4000).status, 'mastered');
  const back = resumeState(m, T0 + 10000, settings);
  assert.equal(back.status, 'review'); assert.equal(back.step, 6); assert.equal(back.intervalDays, 60);
  assert.equal(back.due, addLocalDays(T0 + 10000, 60));
});

test('nextDue 便捷包装', () => {
  assert.equal(nextDue(null, card, 'good', T0, settings), T0 + 600000);
  assert.equal(nextDue(null, card, 'skip', T0, settings), null);
});

test('维度稳定：最近两次评分均独立正确且间隔 ≥7 天', () => {
  const base = { status: 'review', type: 'write', intervalDays: 15, history: [
    { grade: 'good', intervalDays: 7, independent: true }, { grade: 'good', intervalDays: 15, independent: true }
  ] };
  assert.equal(isDimensionStable(base, settings), true);
  assert.equal(isDimensionStable({ ...base, history: [base.history[0], { grade: 'hard', intervalDays: 15 }] }, settings), false);
  assert.equal(isDimensionStable({ ...base, history: [{ grade: 'good', intervalDays: 4 }, { grade: 'good', intervalDays: 15 }] }, settings), false);
  assert.equal(isDimensionStable({ ...base, history: [{ grade: 'good', intervalDays: 15 }, { grade: 'skip', intervalDays: 30 }] }, settings), false);
  assert.equal(isDimensionStable({ ...base, status: 'learning', intervalDays: 0 }, settings), false);
});

test('综合稳定候选：默写 30 天间隔仍独立正确', () => {
  const st = { type: 'write', status: 'review', intervalDays: 60, history: [{ grade: 'good', intervalDays: 30, independent: true }] };
  assert.equal(isComprehensiveCandidate(st, settings), true);
  assert.equal(isComprehensiveCandidate({ ...st, type: 'recognize' }, settings), false);
  assert.equal(isComprehensiveCandidate({ ...st, history: [{ grade: 'hard', intervalDays: 30 }] }, settings), false);
  assert.equal(isComprehensiveCandidate({ ...st, history: [{ grade: 'good', intervalDays: 15 }] }, settings), false);
});

test('设置规范化：非法值回落默认，间隔排序去重', () => {
  const s = normalizeSettings({ dailyNewLimit: -5, intervals: [7, 1, 7, 2], shortDelayMin: 0, stableMinDays: 10, stableMaxDays: 5 });
  assert.equal(s.dailyNewLimit, 0); assert.deepEqual(s.intervals, [1,2,7]);
  assert.equal(s.shortDelayMin, 1); assert.ok(s.stableMinDays >= 30); assert.ok(s.stableMaxDays >= s.stableMinDays);
  assert.equal(typeof dateKey(T0), 'string');
});
