import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFormula, parseJsonImport, formulasToMarkdown, parseMarkdownImport, mergeFormulaLists } from '../js/importer.js';

const base = {
  id: 'T-1', title: '匀变速直线运动的速度公式', subject: '物理', chapter: '力学', tags: ['运动学','速度'],
  latex: 'v=v_0+at', aliases: ['速度-时间关系'], symbols: '$v$ 末速度', conditions: '匀变速直线运动',
  source: '示例资料', auditStatus: 'checked', highRisk: true, acceptedLatex: ['v=v_0+at', 'v_t=v_0+at']
};

test('规范化：生成默认值、等价形式去重、缺字段报错', () => {
  const r = normalizeFormula(base, { validateLatex: () => null });
  assert.equal(r.errors.length, 0); assert.equal(r.formula.subject, '物理');
  assert.deepEqual(r.formula.acceptedLatex, ['v=v_0+at','v_t=v_0+at']);
  assert.equal(r.formula.auditStatus, 'checked');
  const bad = normalizeFormula({ title: 'x' }); assert.ok(bad.errors.some(e=>e.includes('latex')));
  const noSource = normalizeFormula({ ...base, source: '' }); assert.equal(noSource.formula.auditStatus, 'pending'); assert.ok(noSource.warnings.length);
  const invalid = normalizeFormula({ ...base }, { validateLatex: () => 'boom' }); assert.ok(invalid.errors[0].includes('LaTeX'));
  const gen = normalizeFormula({ title: '无ID', latex: 'x' }, { createId: () => 'U-GENERATED' });
  assert.equal(gen.formula.id, 'U-GENERATED'); assert.equal(gen.formula.auditStatus, 'pending');
});

test('JSON：单条、数组、{formulas}、备份', () => {
  let r = parseJsonImport(JSON.stringify(base)); assert.equal(r.kind,'formulas'); assert.equal(r.formulas.length,1);
  r = parseJsonImport(JSON.stringify([{ title: 'A', latex: 'a' }, { title: '', latex: 'b' }, { title: 'C', latex: 'c' }]));
  assert.equal(r.ok, true); assert.equal(r.formulas.length, 2); assert.equal(r.errors.length, 1);
  r = parseJsonImport(JSON.stringify({ formulas: [{ title: 'B', latex: 'b' }] })); assert.equal(r.formulas.length, 1);
  const backup = { app: 'formula-memory', kind: 'backup', schemaVersion: 1, formulas: [base], states: { 'T-1::write': { id: 'T-1::write', status: 'review' } }, logs: [{ at: 1, grade: 'good' }], mistakes: [], settings: { dailyNewLimit: 7 } };
  r = parseJsonImport(JSON.stringify(backup));
  assert.equal(r.ok, true); assert.equal(r.kind, 'backup'); assert.equal(r.backup.settings.dailyNewLimit, 7); assert.equal(r.backup.logs.length, 1);
});
test('JSON 非法输入与错误备份', () => {
  assert.equal(parseJsonImport('{bad').ok, false);
  assert.equal(parseJsonImport('"hello"').ok, false);
  assert.equal(parseJsonImport(JSON.stringify({ app: 'formula-memory', kind: 'backup', schemaVersion: 99, formulas: [] })).ok, false);
  assert.equal(parseJsonImport(JSON.stringify({ kind: 'backup', app: 'formula-memory', schemaVersion: 1, formulas: [{ title: '', latex: '' }] })).ok, false);
});

test('Markdown 导出→导入往返保持关键字段与多行/LaTeX', () => {
  const f2 = { ...base, id: 'T-2', title: '多行公式', highRisk: false, latex: '\\begin{cases} a=b \\\\ c=d \\end{cases}', acceptedLatex: ['\\begin{cases} a=b \\\\ c=d \\end{cases}', 'a=b'], conditions: '条件一\n条件二：x>0', derivation: '第一步\n第二步', commonMistakes: '漏掉负号', example: '例题内容', symbols: '$a$ 为常数' };
  const md = formulasToMarkdown([base, f2]);
  const r = parseMarkdownImport(md, { validateLatex: () => null });
  assert.equal(r.ok, true); assert.equal(r.formulas.length, 2); assert.equal(r.errors.length, 0);
  const [a,b] = r.formulas;
  assert.equal(a.title, base.title); assert.equal(a.latex, base.latex); assert.equal(a.subject, '物理'); assert.equal(a.source, '示例资料');
  assert.deepEqual(a.tags, base.tags); assert.deepEqual(a.acceptedLatex, base.acceptedLatex); assert.equal(a.highRisk, true); assert.equal(a.auditStatus, 'checked');
  assert.equal(b.latex, f2.latex); assert.equal(b.conditions, f2.conditions); assert.equal(b.derivation, f2.derivation); assert.equal(b.commonMistakes, f2.commonMistakes);
  assert.equal(b.example, f2.example); assert.deepEqual(b.acceptedLatex, f2.acceptedLatex); assert.equal(b.highRisk, false);
});
test('schemaVersion 2 备份接受 notes / feedback / activeBatch，并拒绝畸形扩展字段', () => {
  const v2 = { app: 'formula-memory', kind: 'backup', schemaVersion: 2, exportedAt: '2026-12-25T10:00:00.000Z', formulas: [base], states: { 'T-1': { id: 'T-1', engineVersion: 2, status: 'review', streak: 2 } }, logs: [{ at: 1, engineVersion: 2, kind: 'choice', correct: true }], mistakes: [], notes: { 'T-1': { id: 'T-1', content: '我的笔记 $a=b$', updatedAt: '2026-12-25T09:00:00.000Z' } }, feedback: [{ id: 'fb-1', category: '解释不够深入', text: '希望补充推导', formulaId: 'T-1' }], settings: { planSubject: '物理', dailyNewLimit: 8 }, activeBatch: { id: 'b1', formulaIds: ['T-1'], goal: 1 } };
  let r = parseJsonImport(JSON.stringify(v2));
  assert.equal(r.ok, true); assert.equal(r.kind, 'backup'); assert.equal(r.backup.notes['T-1'].content, '我的笔记 $a=b$'); assert.equal(r.backup.feedback.length, 1); assert.equal(r.backup.settings.dailyNewLimit, 8); assert.equal(r.backup.activeBatch.id, 'b1');
  r = parseJsonImport(JSON.stringify({ ...v2, notes: [] })); assert.equal(r.ok, false);
  r = parseJsonImport(JSON.stringify({ ...v2, feedback: {} })); assert.equal(r.ok, false);
});

test('Markdown 往返保留新增知识字段（直观理解/等价说明/记忆线索/关联公式）', () => {
  const rich = { ...base, id: 'T-3', highRisk: false, intuition: '回复力指向平衡位置', equivNotes: '由 $\\omega^2=k/m$ 得到', memoryTip: '劲度系数越大越快', related: ['F9-20', 'F9-24'], enrichmentLevel: 'deep', conditions: '仅弹簧振子', acceptedLatex: ['F=-kx'] };
  const md = formulasToMarkdown([rich]);
  const r = parseMarkdownImport(md, { validateLatex: () => null });
  assert.equal(r.ok, true); assert.equal(r.formulas.length, 1);
  const [f] = r.formulas;
  assert.equal(f.intuition, rich.intuition); assert.equal(f.equivNotes, rich.equivNotes); assert.equal(f.memoryTip, rich.memoryTip); assert.deepEqual(f.related, rich.related); assert.equal(f.enrichmentLevel, 'deep');
});


test('Markdown 错误围栏、空文本报告错误', () => {
  assert.equal(parseMarkdownImport('随便写点什么').ok, false);
  const r = parseMarkdownImport('## 标题\n- id: X\n$$\nx=1\n');
  assert.ok(r.errors.some(e=>e.includes('未闭合')));
  const noTitle = parseMarkdownImport('## 标题\n$$\nx=1\n$$\n- subject: 物理'); // meta after $$ 被忽略，仍可解析但 subject 默认未分类
  assert.equal(noTitle.formulas.length, 1); assert.equal(noTitle.formulas[0].subject, '未分类');
});

test('合并：skip 保留旧值，overwrite 覆盖并更新，统计正确', () => {
  const old = [{ ...base, title: '旧标题' }];
  const inc = [{ ...base, title: '新标题' }, { ...base, id: 'T-2', title: '新增' }];
  const skip = mergeFormulaLists(old, inc, 'skip');
  assert.equal(skip.formulas.length, 2); assert.equal(skip.formulas[0].title, '旧标题'); assert.equal(skip.added, 1); assert.equal(skip.skipped, 1);
  const ow = mergeFormulaLists(old, inc, 'overwrite');
  assert.equal(ow.formulas.length, 2); assert.equal(ow.formulas[0].title, '新标题'); assert.equal(ow.updated, 1); assert.equal(ow.added, 1);
});
