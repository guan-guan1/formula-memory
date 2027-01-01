import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSettings, selectNewCandidates, studyDayKey, newLearningProgress } from '../js/srs.js';
import { normalizeActiveBatches } from '../js/db.js';
import { subjectDailyCounts } from '../js/stats.js';
import { parseJsonImport } from '../js/importer.js';

const now = new Date(2027, 0, 2, 10, 0, 0).getTime();
const today = studyDayKey(now);
const mk = (id, subject, order) => ({ id, title: id, subject, chapter: '第一章', section: '1-1', tags: [], latex: 'x=1', acceptedLatex: ['x=1'], auditStatus: 'pending', quizEnabled: true, order });
const formulas = [mk('P1', '物理', 1), mk('P2', '物理', 2), mk('C1', '电路', 3), mk('C2', '电路', 4)];

test('学科切换：每个学科独立计算每日新学额度，互不占用', () => {
  const states = { P1: { ...newLearningProgress('P1', now - 3600000, 'b1'), status: 'review', dictationPassed: true, learnedDayKey: today } };
  const base = normalizeSettings({ dailyNewLimit: 1, roundSize: 10, planSubject: '物理' });
  assert.equal(selectNewCandidates(formulas, states, now, base).candidates.length, 0);
  const circuit = normalizeSettings({ dailyNewLimit: 1, roundSize: 10, planSubject: '电路' });
  const res = selectNewCandidates(formulas, states, now, circuit);
  assert.equal(res.candidates.length, 1);
  assert.equal(res.candidates[0].subject, '电路');
  // 每轮条数仍生效：物理的额度用完后，电路仍可按自己的额度选新公式。
  const circuitRound2 = normalizeSettings({ dailyNewLimit: 2, roundSize: 2, planSubject: '电路' });
  assert.equal(selectNewCandidates(formulas, states, now, circuitRound2).candidates.length, 2);
});

test('学科切换：今日已学与已复习按学科独立统计，全部学科为汇总', () => {
  const p = { ...newLearningProgress('P1', now - 3600000, 'b1'), status: 'review', dictationPassed: true, learnedDayKey: today };
  const c = { ...newLearningProgress('C1', now - 3600000, 'b2'), status: 'review', dictationPassed: true, learnedDayKey: today };
  const data = { formulas, states: { P1: p, C1: c }, logs: [
    { id: 'l1', engineVersion: 2, kind: 'review', formulaId: 'P1', at: now, grade: 'good', retry: false },
    { id: 'l2', engineVersion: 2, kind: 'review', formulaId: 'P1', at: now, grade: 'good', retry: false },
    { id: 'l3', engineVersion: 2, kind: 'review', formulaId: 'C1', at: now, grade: 'good', retry: false },
    { id: 'l4', engineVersion: 2, kind: 'retry', formulaId: 'C1', at: now, correct: true, retry: true },
    { id: 'l5', engineVersion: 2, kind: 'review', formulaId: 'C1', at: now - 86400000, grade: 'good', retry: false }
  ] };
  assert.deepEqual(subjectDailyCounts(data, now, '物理'), { learnedToday: 1, reviewedToday: 1 });
  assert.deepEqual(subjectDailyCounts(data, now, '电路'), { learnedToday: 1, reviewedToday: 1 });
  assert.deepEqual(subjectDailyCounts(data, now, ''), { learnedToday: 2, reviewedToday: 2 });
});

test('旧版单批次迁移到按学科批次：单学科归入该科，混合或未知归入全部学科汇总', () => {
  const pBatch = { id: 'b-p', formulaIds: ['P1', 'P2'] };
  const cBatch = { id: 'b-c', formulaIds: ['C1'] };
  const mixed = { id: 'b-m', formulaIds: ['P1', 'C1'] };
  assert.deepEqual(normalizeActiveBatches(null, pBatch, formulas), { '物理': pBatch });
  assert.deepEqual(normalizeActiveBatches(null, mixed, formulas), { '': mixed });
  assert.deepEqual(normalizeActiveBatches(null, { id: 'b-x', formulaIds: ['GONE'] }, formulas), { '': { id: 'b-x', formulaIds: ['GONE'] } });
  const raw = { '电路': cBatch, '损坏': { id: 'bad' } };
  assert.deepEqual(normalizeActiveBatches(raw, pBatch, formulas), { '电路': cBatch, '物理': pBatch });
  // 新旧同时存在且指向同一批次时不重复；若某作用域已有新批次，不覆盖新结构。
  assert.deepEqual(normalizeActiveBatches({ '物理': { id: 'b-new', formulaIds: ['P2'] } }, pBatch, formulas), { '物理': { id: 'b-new', formulaIds: ['P2'] } });
});

test('设置归一化保存每科章节/顺序偏好，忽略畸形项', () => {
  const s = normalizeSettings({ planSubject: '物理', subjectPlans: { '物理': { planChapter: '第一章', planOrder: 'random' }, '电路': { planChapter: 3, planOrder: 'bad' }, '': { planChapter: '', planOrder: 'sequential' }, bad: null } });
  assert.deepEqual(s.subjectPlans, { '物理': { planChapter: '第一章', planOrder: 'random' }, '电路': { planChapter: '', planOrder: 'sequential' }, '': { planChapter: '', planOrder: 'sequential' } });
});

test('备份 JSON 接受并保留 activeBatches，拒绝畸形结构', () => {
  const formula = { id: 'P1', title: '测试公式', subject: '物理', latex: 'x=1', acceptedLatex: ['x=1'], symbols: 'x', conditions: '无', source: '测试' };
  const batch = { id: 'b-1', formulaIds: ['P1'], createdAt: now, dayKey: today, goal: 1 };
  const base = { kind: 'backup', app: 'formula-memory', schemaVersion: 2, formulas: [formula], settings: { planSubject: '物理' }, states: {}, logs: [], mistakes: [], notes: {}, feedback: [], activeBatch: null };
  const ok = parseJsonImport(JSON.stringify({ ...base, activeBatches: { '物理': batch } }), { validateLatex: () => null });
  assert.equal(ok.ok, true);
  assert.equal(ok.backup.activeBatches['物理'].id, 'b-1');
  const badArr = parseJsonImport(JSON.stringify({ ...base, activeBatches: [] }), { validateLatex: () => null });
  assert.equal(badArr.ok, false);
  const badBatch = parseJsonImport(JSON.stringify({ ...base, activeBatches: { '物理': { id: 'x' } } }), { validateLatex: () => null });
  assert.equal(badBatch.ok, false);
});
