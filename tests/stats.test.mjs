import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSettings, variantId, addLocalDays } from '../js/srs.js';
import { dimensionStats, dailySeries, computeStreak, errorDistribution, mistakeStats, dayStats } from '../js/stats.js';
import { completeness, searchFormulas } from '../js/library.js';
const settings = normalizeSettings({});
const T0 = new Date(2026, 0, 5, 12, 0, 0).getTime();
const formulas = [{ id: 'A', order: 1, highRisk: true, title: '欧姆定律', aliases: ['U=IR'], tags: ['电路'], latex: 'U=IR', symbols: '$U$ 电压', conditions: '纯电阻', source: '资料', subject: '物理', chapter: '电学' }];
test('分维度掌握度与综合候选', () => {
  const states = {
    [variantId('A','recognize')]: { id: variantId('A','recognize'), type: 'recognize', status: 'review', intervalDays: 15, history: [{ grade: 'good', intervalDays: 7 }, { grade: 'good', intervalDays: 15 }] },
    [variantId('A','write')]: { id: variantId('A','write'), type: 'write', status: 'review', intervalDays: 60, history: [{ grade: 'good', intervalDays: 30 }] },
    [variantId('A','condition')]: { id: variantId('A','condition'), type: 'condition', status: 'new', intervalDays: 0, history: [] }
  };
  const r = dimensionStats(formulas, states, settings);
  assert.equal(r.dims.recognize.total, 1); assert.equal(r.dims.recognize.stableDimension, 1); assert.equal(r.dims.recognize.introduced, 1);
  assert.equal(r.dims.write.introduced, 1); assert.equal(r.dims.write.stableDimension, 0);
  assert.equal(r.dims.condition.unseen, 1);
  assert.equal(r.comprehensiveCandidates, 1);
});
test('逐日统计、正确率、连续天数', () => {
  const logs = [
    { at: T0, variantId: 'A::write', grade: 'good', wasNew: true, elapsedMs: 60000 },
    { at: T0, variantId: 'A::read', grade: 'again', wasNew: false, elapsedMs: 30000 },
    { at: addLocalDays(T0,-1), variantId: 'A::write', grade: 'good', wasNew: false, elapsedMs: 30000 },
    { at: addLocalDays(T0,-2), variantId: 'A::write', grade: 'skip', wasNew: false, elapsedMs: 30000 },
    { at: addLocalDays(T0,-4), variantId: 'B::write', grade: 'easy', wasNew: true, elapsedMs: 30000 }
  ];
  const s = dayStats(logs, T0);
  assert.equal(s.newDone, 1); assert.equal(s.reviewAttempts, 1); assert.equal(s.attempts, 2); assert.equal(s.correct, 1); assert.equal(s.accuracy, 50); assert.equal(s.minutes, 1.5);
  const arr = dailySeries(logs, 5, T0);
  assert.equal(arr.length, 5); assert.equal(arr[4].key, '2026-01-05'); assert.equal(arr[4].newDone, 1);
  const st = computeStreak(logs, T0);
  // 连续：1/3 跳过不计数；1/4、1/5 有记录；1/1 有记录 => current=2（今天、昨天）
  assert.equal(st.current, 2); assert.equal(st.longest, 2);
});
test('错因分布与错题计数', () => {
  const ms = [{ resolved: false, errorTypes: ['符号','条件'] }, { resolved: true, errorTypes: ['单位'] }, { resolved: false, errorTypes: [] }];
  const e = errorDistribution(ms);
  assert.equal(e.counts['符号'], 1); assert.equal(e.counts['单位'], 1); assert.equal(e.active, 2); assert.equal(e.untaggedActive, 1);
  assert.deepEqual(mistakeStats(ms), { active: 2, resolved: 1, total: 3 });
});
test('完整性检查与搜索', () => {
  assert.equal(completeness(formulas[0]).complete, true);
  assert.deepEqual(completeness({ ...formulas[0], subject: '未分类', source: '' }).missing, ['学科','来源']);
  const res = searchFormulas([...formulas, { ...formulas[0], id: 'B', title: '速度公式', tags: ['运动'], aliases: [], latex: 'v=at', symbols: '', conditions: '' }], '电压');
  assert.equal(res[0].id, 'A');
  assert.equal(searchFormulas(formulas, '电路').length, 1);
  assert.equal(searchFormulas(formulas, 'u=ir').length, 1);
  assert.equal(searchFormulas(formulas, '不存在').length, 0);
});
