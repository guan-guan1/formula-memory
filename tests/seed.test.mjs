import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED_FORMULAS, SEED_META } from '../src/data/seed.js';
import { missingSeedIds, planSeedContentUpdate } from '../js/db.js';

test('内置种子：三科共 209 条、ID 唯一、必填元数据齐全', () => {
  assert.equal(SEED_FORMULAS.length, 209);
  assert.equal(SEED_META.count, 209);
  assert.equal(SEED_META.seedVersion, '2027-01-01.1');
  assert.equal(new Set(SEED_FORMULAS.map(f => f.id)).size, 209);
  assert.deepEqual(SEED_FORMULAS.map(f => f.order), Array.from({ length: 209 }, (_, i) => i));
  const counts = {};
  for (const f of SEED_FORMULAS) counts[f.subject] = (counts[f.subject] || 0) + 1;
  assert.deepEqual(counts, { '物理': 121, '数字电子技术': 25, '电路': 63 });
  for (const f of SEED_FORMULAS) {
    for (const k of ['id', 'title', 'subject', 'chapter', 'tags', 'latex', 'symbols', 'conditions', 'source', 'auditStatus']) {
      assert.ok(f[k] && (!Array.isArray(f[k]) || f[k].length), f.id + ' 缺少 ' + k);
    }
  }
  assert.equal(SEED_FORMULAS.filter(f => f.auditStatus === 'checked').length, 120);
  assert.equal(SEED_FORMULAS.filter(f => f.auditStatus === 'pending').length, 89);
  assert.equal(SEED_FORMULAS.filter(f => f.highRisk).length, 85);
  // 内容纠错：标题不残留 LaTeX 源码；每条主式是唯一默写标准；精讲与基础提示分层
  for (const f of SEED_FORMULAS) {
    assert.equal(f.title.includes('$'), false, f.id + ' 标题残留源码: ' + f.title);
    assert.deepEqual(f.acceptedLatex, [f.latex], f.id + ' 应只保留同条件主式');
    assert.ok(f.intuition && f.memoryTip && f.equivNotes, f.id + ' 缺少知识提示');
  }
  assert.equal(SEED_FORMULAS.filter(f => f.enrichmentLevel === 'deep').length, 28);
  assert.equal(SEED_FORMULAS.filter(f => f.enrichmentLevel === 'basic').length, 181);
  const spring = SEED_FORMULAS.find(f => f.id === 'F9-09');
  assert.equal(spring.title, '弹簧振子的圆频率');
  assert.equal(spring.latex, '\\omega=\\sqrt{\\dfrac{k}{m}}');
  assert.ok(spring.conditions.includes('弹簧') && spring.conditions.includes('单摆') && spring.conditions.includes('复摆'));
  assert.equal(SEED_FORMULAS.find(f => f.id === 'F9-24').title, '复摆的圆频率');
  // 本轮全库名式核对：反馈涉及的公式与概念条目
  const byId = id => SEED_FORMULAS.find(f => f.id === id);
  assert.equal(byId('F9-12').quizEnabled, true);
  assert.equal(byId('F9-12').title, '简谐运动旋转矢量的轴向投影');
  assert.equal(byId('F9-12').latex, 'x=A\\cos(\\omega t+\\varphi)');
  assert.equal(SEED_FORMULAS.filter(f => f.quizEnabled === false).length, 0);
  assert.equal(byId('F9-25').latex.includes('[\\omega A\\sin'), false);
  assert.ok(byId('F9-25').latex.includes('\\sin^{2}'));
  assert.equal(byId('F9-22').title, '复摆的小角振动微分方程');
  assert.equal(byId('F9-40').title, '拍频与拍周期');
  assert.equal(byId('F10-24').latex.includes('\\dfrac{A_0r_0}{r}'), true);
  assert.ok(byId('F10-24').latex.includes('r-r_0'));
  assert.equal(byId('F10-33').latex.includes('2A\\cos'), true);
  assert.equal(byId('F11-28').latex.includes('\\begin{cases}'), true);
  assert.equal(byId('F13-52').title, '熵的定义式');
  const entropy = byId('F13-56');
  assert.equal(entropy.title, '理想气体的熵变');
  assert.equal(entropy.latex, '\\Delta S=\\nu C_{V,\\mathrm m}\\ln\\dfrac{T_2}{T_1}+\\nu R\\ln\\dfrac{V_2}{V_1}');
  assert.deepEqual(entropy.acceptedLatex, [entropy.latex]);
  assert.equal(entropy.auditStatus, 'pending');
  assert.equal(entropy.enrichmentLevel, 'deep');
  assert.equal(entropy.aiReview, undefined);
  assert.ok(entropy.conditions.includes('理想气体') && entropy.conditions.includes('C_{V,\\mathrm m}'));
  assert.ok(entropy.equivNotes.includes('C_{p,\\mathrm m}'));
  assert.ok(entropy.derivation.includes('\\delta Q_{\\mathrm{rev}}'));
  assert.ok(entropy.source.includes('2026-12-29'));
  assert.equal(SEED_FORMULAS.findIndex(f => f.id === 'F13-56'), SEED_FORMULAS.findIndex(f => f.id === 'F13-55') + 1);
  const newCircuitIds = ['CIR-11-01', 'CIR-12-01', 'CIR-13-01', 'CIR-14-01', 'CIR-15-01', 'CIR-16-01'];
  for (const cid of newCircuitIds) {
    const c = byId(cid);
    assert.ok(c, cid + ' 应存在');
    assert.equal(c.subject, '电路', cid);
    assert.equal(c.auditStatus, 'pending', cid);
    assert.equal(c.enrichmentLevel, 'deep', cid);
    assert.equal(c.aiReview, undefined, cid);
    assert.equal(c.isSeed, true, cid);
    const mathFields = ['symbols','conditions','intuition','equivNotes','derivation','commonMistakes','example','memoryTip'].filter(k => String(c[k] || '').includes('$'));
    assert.ok(c.symbols.includes('$') && mathFields.length >= 5, cid + ' 讲解中的行内公式应有 $ 定界符');
  }
  assert.equal(byId('CIR-11-01').example.includes('3.16'), true);
  assert.equal(byId('CIR-14-01').example.includes('无 $0^-$ 到 $0^+$ 的跳变'), true);
  assert.ok(byId('CIR-16-01').latex.includes('\\begin{bmatrix}'));
  assert.ok(byId('CIR-16-01').symbols.includes('$\\dot{U}_1$'));
  assert.equal(SEED_FORMULAS.findIndex(f => f.id === 'CIR-11-01'), SEED_FORMULAS.length - 6);
  assert.equal(byId('F14-36').latex, 'E^{2}=E_{0}^{2}+p^{2}c^{2}');
  assert.ok(byId('F14-37').latex.includes('E=h\\nu'));
  for (const f of SEED_FORMULAS) assert.equal(f.quizEnabled !== false, true);
  // AI 复核标识：2026-12-26 的 202 条有独立状态（pass 13 / revised 189）；2026-12-29 新增 F13-56 未纳入该轮复核
  assert.equal(SEED_FORMULAS.filter(f => f.aiReview === 'pass').length, 13);
  assert.equal(SEED_FORMULAS.filter(f => f.aiReview === 'revised').length, 189);
  assert.equal(SEED_FORMULAS.filter(f => !!f.aiReview).length, 202);
  const unreviewed = new Set(['F13-56', 'CIR-11-01', 'CIR-12-01', 'CIR-13-01', 'CIR-14-01', 'CIR-15-01', 'CIR-16-01']);
  assert.equal(SEED_FORMULAS.every(f => unreviewed.has(f.id) ? !f.aiReview && !f.aiReviewedAt : (!!f.aiReview && f.aiReviewedAt === '2026-12-26')), true);
  for (const sub of ['物理', '电路', '数字电子技术']) assert.equal(SEED_FORMULAS.filter(f => f.subject === sub && f.aiReview).length, SEED_FORMULAS.filter(f => f.subject === sub).length - (sub === '物理' ? 1 : sub === '电路' ? 6 : 0));
  // 2026-12-25 第二轮排版：度数反斜杠、二阶导显式写法、F9-20 讲解中的上下分式
  for (const f of SEED_FORMULAS) {
    for (const k of ['symbols','conditions','intuition','equivNotes','derivation','commonMistakes','example','memoryTip']) {
      const v = String(f[k] || '');
      assert.equal(v.includes('^{circ}'), false, f.id + ' ' + k + ' 度数缺少反斜杠');
      assert.equal(v.includes('\\ddot'), false, f.id + ' ' + k + ' 仍在用 \\ddot');
    }
  }
  const sp = byId('F9-20');
  assert.ok(sp.commonMistakes.includes('5^{\\circ}'));
  assert.ok(sp.equivNotes.includes('\\dfrac{g}{l}'));
  assert.ok(sp.derivation.includes('\\dfrac{\\mathrm{d}^{2}\\theta}{\\mathrm{d}t^{2}}'));
  assert.ok(sp.intuition.includes('\\sqrt{\\dfrac{l}{g}}'));
  assert.equal(sp.derivation.includes('\\mathrm{d}^{2}\\theta/\\mathrm{d}t^{2}'), false);
});

test('种子内容更新：仅替换未被用户改过的内置条目，保留用户自建/已改与状态', () => {
  const fresh = SEED_FORMULAS.slice();
  const old = fresh.map(f => ({ ...f, title: f.id === 'F9-42' ? '旧标题含 $LC$' : f.title }));
  old[0] = { ...old[0], title: '我改过的标题', isSeed: false };
  const { additions, updates } = planSeedContentUpdate(fresh, old);
  assert.equal(additions.length, 0);
  assert.equal(updates.length, 1);
  assert.equal(updates.some(f => f.id === old[0].id), false);
  assert.equal(updates.find(f => f.id === 'F9-42').title, '无阻尼 LC 电磁振荡的电荷振荡方程');
});

test('增量种子迁移：只返回本地缺失的 id，不覆盖同 id 的已有公式', () => {
  const existing = ['F9-01', 'CUSTOM-1', 'DE-01', 'EC16-12'];
  const missing = missingSeedIds(SEED_FORMULAS, existing);
  assert.equal(missing.length, 206);
  const ids = new Set(missing.map(f => f.id));
  for (const id of existing) assert.equal(ids.has(id), false, id + ' 不应被覆盖');
  assert.ok(ids.has('DE-02') && ids.has('EC11-01'));
  assert.equal(missing.every(f => f.isSeed === true), true);
});

test('增量种子迁移：旧库已含全部 121 条物理时只补 88 条；无需补种时为空', () => {
  const physicsIds = SEED_FORMULAS.filter(f => f.subject === '物理').map(f => f.id);
  const added = missingSeedIds(SEED_FORMULAS, physicsIds);
  assert.equal(added.length, 88);
  assert.equal(added.filter(f => f.subject === '电路').length, 63);
  assert.equal(added.filter(f => f.subject === '数字电子技术').length, 25);
  assert.equal(missingSeedIds(SEED_FORMULAS, SEED_FORMULAS.map(f => f.id)).length, 0);
  assert.equal(missingSeedIds([...SEED_FORMULAS, SEED_FORMULAS[0]], physicsIds).length, 88);
});
