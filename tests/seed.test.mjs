import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED_FORMULAS, SEED_META } from '../src/data/seed.js';
import { missingSeedIds } from '../js/db.js';

test('内置种子：三科共 202 条、ID 唯一、必填元数据齐全', () => {
  assert.equal(SEED_FORMULAS.length, 202);
  assert.equal(SEED_META.count, 202);
  assert.equal(SEED_META.seedVersion, '2026-12-25.2');
  assert.equal(new Set(SEED_FORMULAS.map(f => f.id)).size, 202);
  assert.deepEqual(SEED_FORMULAS.map(f => f.order), Array.from({ length: 202 }, (_, i) => i));
  const counts = {};
  for (const f of SEED_FORMULAS) counts[f.subject] = (counts[f.subject] || 0) + 1;
  assert.deepEqual(counts, { '物理': 120, '数字电子技术': 25, '电路': 57 });
  for (const f of SEED_FORMULAS) {
    for (const k of ['id', 'title', 'subject', 'chapter', 'tags', 'latex', 'symbols', 'conditions', 'source', 'auditStatus']) {
      assert.ok(f[k] && (!Array.isArray(f[k]) || f[k].length), f.id + ' 缺少 ' + k);
    }
  }
  assert.equal(SEED_FORMULAS.filter(f => f.auditStatus === 'checked').length, 120);
  assert.equal(SEED_FORMULAS.filter(f => f.auditStatus === 'pending').length, 82);
  assert.equal(SEED_FORMULAS.filter(f => f.highRisk).length, 80);
});

test('增量种子迁移：只返回本地缺失的 id，不覆盖同 id 的已有公式', () => {
  const existing = ['F9-01', 'CUSTOM-1', 'DE-01', 'EC16-12'];
  const missing = missingSeedIds(SEED_FORMULAS, existing);
  assert.equal(missing.length, 199);
  const ids = new Set(missing.map(f => f.id));
  for (const id of existing) assert.equal(ids.has(id), false, id + ' 不应被覆盖');
  assert.ok(ids.has('DE-02') && ids.has('EC11-01'));
  assert.equal(missing.every(f => f.isSeed === true), true);
});

test('增量种子迁移：旧库已含全部 120 条物理时只补 82 条；无需补种时为空', () => {
  const physicsIds = SEED_FORMULAS.filter(f => f.subject === '物理').map(f => f.id);
  const added = missingSeedIds(SEED_FORMULAS, physicsIds);
  assert.equal(added.length, 82);
  assert.equal(added.filter(f => f.subject === '电路').length, 57);
  assert.equal(added.filter(f => f.subject === '数字电子技术').length, 25);
  assert.equal(missingSeedIds(SEED_FORMULAS, SEED_FORMULAS.map(f => f.id)).length, 0);
  assert.equal(missingSeedIds([...SEED_FORMULAS, SEED_FORMULAS[0]], physicsIds).length, 82);
});
