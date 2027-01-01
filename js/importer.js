// 公式规范化、JSON/Markdown 导入解析与合并（纯函数；不直接访问 DOM/IndexedDB）。
import { normalizeSettings } from './srs.js';

export const AUDIT_LABEL = Object.freeze({ checked: '已核对资料', pending: '待复核', draft: '草稿' });
export const ENRICH_LABEL = Object.freeze({ deep: '精讲已补', basic: '基础条目', pending: '待补全' });

export function toList(v) {
  if (Array.isArray(v)) return v.map(x => String(x ?? '').trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(/[\n,，、;；]+/).map(x => x.trim()).filter(Boolean);
  return [];
}
export function toBool(v) {
  return v === true || v === 1 || /^(true|1|yes|是|高)$/i.test(String(v ?? '').trim());
}
function safeId(v) { return String(v ?? '').trim().replace(/[^a-zA-Z0-9_\-.]/g, '-').replace(/^-+|-+$/g, '').slice(0, 64); }

export function makeId(prefix = 'U') {
  const rnd = Math.floor(Math.random() * 1679616).toString(36).toUpperCase().padStart(4, '0');
  return prefix + '-' + Date.now().toString(36).toUpperCase() + '-' + rnd;
}

const FIELD_DEFAULTS = {
  aliases: [], subject: '未分类', course: '', chapter: '', section: '', tags: [], acceptedLatex: [],
  symbols: '', conditions: '', derivation: '', commonMistakes: '', example: '', source: '',
  intuition: '', equivNotes: '', memoryTip: '', related: [], enrichmentLevel: 'basic',
  auditStatus: 'pending', highRisk: false, isSeed: false
};

/**
 * 规范化一条公式。validateLatex 由调用方注入（浏览器传 KaTeX，测试可传简单校验或省略）。
 * @returns {{formula?: object, errors: string[], warnings: string[]}}
 */
export function normalizeFormula(input, opts = {}) {
  const raw = input && typeof input === 'object' ? input : {};
  const errors = []; const warnings = [];
  const title = String(raw.title ?? raw.name ?? '').trim();
  const latex = String(raw.latex ?? raw.formula ?? '').trim();
  if (!title) errors.push('缺少公式名称（title）');
  if (!latex) errors.push('缺少 LaTeX 公式（latex）');
  if (latex && typeof opts.validateLatex === 'function') {
    const msg = opts.validateLatex(latex);
    if (msg) errors.push('LaTeX 无法解析：' + msg);
  }
  if (errors.length) return { errors, warnings };

  let id = safeId(raw.id);
  if (!id) id = typeof opts.createId === 'function' ? opts.createId() : makeId();
  if (raw.id && id !== String(raw.id).trim()) warnings.push('ID 含不支持的字符，已规范化为 ' + id);
  for (const f of raw.acceptedLatex ? (Array.isArray(raw.acceptedLatex) ? raw.acceptedLatex : [raw.acceptedLatex]) : []) {
    const t = String(f || '').trim();
    if (t && t !== latex && opts.validateLatex) {
      const msg = opts.validateLatex(t);
      if (msg) warnings.push('等价形式无法解析，已忽略：' + t.slice(0, 40));
    }
  }
  const accepted = Array.from(new Set([latex, ...toList(raw.acceptedLatex)].filter(Boolean))).filter(t => {
    if (!opts.validateLatex || t === latex) return true;
    return !opts.validateLatex(t);
  });
  let auditStatus = ['checked', 'pending', 'draft'].includes(raw.auditStatus) ? raw.auditStatus : 'pending';
  const source = String(raw.source ?? '').trim();
  const conditions = String(raw.conditions ?? '').trim();
  if (auditStatus === 'checked' && !source) {
    warnings.push('标记为已核对但缺少来源，已降级为待复核');
    auditStatus = 'pending';
  }
  const nowIso = opts.nowIso || new Date().toISOString();
  const formula = {
    id, title, aliases: toList(raw.aliases),
    subject: String(raw.subject ?? '').trim() || '未分类',
    course: String(raw.course ?? '').trim(),
    chapter: String(raw.chapter ?? '').trim(),
    section: String(raw.section ?? '').trim(),
    tags: toList(raw.tags), latex, acceptedLatex: accepted,
    symbols: String(raw.symbols ?? '').trim(), conditions,
    derivation: String(raw.derivation ?? '').trim(), commonMistakes: String(raw.commonMistakes ?? '').trim(),
    example: String(raw.example ?? '').trim(), source,
    intuition: String(raw.intuition ?? '').trim(), equivNotes: String(raw.equivNotes ?? '').trim(),
    memoryTip: String(raw.memoryTip ?? '').trim(), related: toList(raw.related),
    enrichmentLevel: ['deep', 'basic', 'pending'].includes(raw.enrichmentLevel) ? raw.enrichmentLevel : ((String(raw.intuition ?? '').trim() || String(raw.memoryTip ?? '').trim()) ? 'basic' : 'pending'),
    quizEnabled: raw.quizEnabled !== false,
    aiReview: ['pass', 'revised'].includes(raw.aiReview) ? raw.aiReview : '', aiReviewedAt: typeof raw.aiReviewedAt === 'string' ? raw.aiReviewedAt : '',
    auditStatus, highRisk: toBool(raw.highRisk),
    version: Math.max(1, Math.round(Number(raw.version) || 1)),
    order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : (Number(opts.order) || 100000),
    isSeed: raw.isSeed === true, updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : nowIso
  };
  return { formula, errors, warnings };
}

export function hasUsableFormulaShape(obj) {
  return !!obj && typeof obj === 'object' && !Array.isArray(obj) && (typeof obj.latex === 'string' || typeof obj.formula === 'string') && (typeof obj.title === 'string' || typeof obj.name === 'string');
}

export function parseJsonImport(text, opts = {}) {
  let raw;
  try { raw = JSON.parse(String(text || '')); }
  catch (e) { return { ok: false, kind: 'unknown', errors: ['JSON 解析失败：' + e.message], warnings: [], formulas: [] }; }
  const errors = []; const warnings = [];
  let kind = 'formulas'; let list; let isBackup = false;
  if (Array.isArray(raw)) list = raw;
  else if (raw && typeof raw === 'object' && raw.kind === 'backup') {
    isBackup = true; kind = 'backup';
    if (raw.app !== 'formula-memory') errors.push('备份来源标识不匹配（app 应为 formula-memory）');
    if (Number(raw.schemaVersion) > 2) errors.push('备份版本高于当前支持版本，无法安全恢复');
    if (!Array.isArray(raw.formulas)) errors.push('备份缺少 formulas 数组');
    if (raw.states && typeof raw.states !== 'object' && !Array.isArray(raw.states)) errors.push('备份的 states 格式无效');
    if (raw.logs && !Array.isArray(raw.logs)) errors.push('备份的 logs 格式无效');
    if (raw.mistakes && !Array.isArray(raw.mistakes)) errors.push('备份的 mistakes 格式无效');
    if (raw.notes && (typeof raw.notes !== 'object' || Array.isArray(raw.notes))) errors.push('备份的 notes 格式无效');
    if (raw.feedback && !Array.isArray(raw.feedback)) errors.push('备份的 feedback 格式无效');
    if (raw.activeBatch != null && (typeof raw.activeBatch !== 'object' || !Array.isArray(raw.activeBatch.formulaIds))) errors.push('备份的 activeBatch 格式无效');
    if (raw.activeBatches != null) {
      if (typeof raw.activeBatches !== 'object' || Array.isArray(raw.activeBatches)) errors.push('备份的 activeBatches 格式无效');
      else for (const b of Object.values(raw.activeBatches)) if (b != null && (typeof b !== 'object' || !Array.isArray(b.formulaIds))) errors.push('备份的 activeBatches 格式无效');
    }
    list = Array.isArray(raw.formulas) ? raw.formulas : [];
  } else if (raw && typeof raw === 'object' && Array.isArray(raw.formulas)) {
    kind = 'formulas'; list = raw.formulas;
  } else if (hasUsableFormulaShape(raw)) list = [raw];
  else { return { ok: false, kind: 'unknown', errors: ['无法识别：需要公式数组、{formulas:[...]} 或本工具导出的备份 JSON'], warnings: [], formulas: [] }; }

  if (isBackup && errors.length) return { ok: false, kind: 'backup', errors, warnings, formulas: [] };
  const formulas = []; const seen = new Set();
  list.forEach((item, i) => {
    const r = normalizeFormula(item, { ...opts, order: item && Number.isFinite(Number(item.order)) ? Number(item.order) : (Array.isArray(raw) ? i : (opts.order || 100000 + i)) });
    if (r.warnings.length) warnings.push('第 ' + (i + 1) + ' 条：' + r.warnings.join('；'));
    if (r.errors.length) { errors.push('第 ' + (i + 1) + ' 条「' + String(item?.title || item?.name || '未命名') + '」：' + r.errors.join('；')); return; }
    if (seen.has(r.formula.id)) { warnings.push('第 ' + (i + 1) + ' 条 ID 重复（' + r.formula.id + '），已跳过'); return; }
    seen.add(r.formula.id); formulas.push(r.formula);
  });
  if (isBackup) {
    if (errors.length) return { ok: false, kind, errors, warnings, formulas: [] };
    const backup = {
      formulas,
      settings: normalizeSettings(raw.settings || {}),
      states: raw.states && typeof raw.states === 'object' ? (Array.isArray(raw.states) ? Object.fromEntries(raw.states.filter(s => s && s.id).map(s => [s.id, s])) : raw.states) : {},
      logs: Array.isArray(raw.logs) ? raw.logs : [],
      mistakes: Array.isArray(raw.mistakes) ? raw.mistakes : [],
      notes: raw.notes && typeof raw.notes === 'object' ? raw.notes : {},
      feedback: Array.isArray(raw.feedback) ? raw.feedback : [],
      activeBatch: raw.activeBatch && typeof raw.activeBatch === 'object' && Array.isArray(raw.activeBatch.formulaIds) ? raw.activeBatch : null,
      activeBatches: raw.activeBatches && typeof raw.activeBatches === 'object' && !Array.isArray(raw.activeBatches) ? Object.fromEntries(Object.entries(raw.activeBatches).filter(([k, b]) => b && typeof b === 'object' && Array.isArray(b.formulaIds))) : {}
    };
    return { ok: true, kind, formulas: backup.formulas, backup, errors, warnings };
  }
  return { ok: formulas.length > 0, kind, formulas, errors, warnings };
}

export function formulasToMarkdown(formulas) {
  const escMeta = s => String(s ?? '').replace(/\r?\n/g, ' ');
  const out = ['# 公式记忆工具 · 公式集', '', '<!-- 由「公式记忆」导出。字段标题与代码围栏请保持原样；可直接编辑后重新导入。 -->', ''];
  for (const f of formulas) {
    out.push('## ' + f.title, '');
    const meta = [
      ['id', f.id], ['subject', f.subject], ['course', f.course], ['chapter', f.chapter], ['section', f.section],
      ['tags', (f.tags || []).join(', ')], ['aliases', (f.aliases || []).join(', ')], ['highRisk', f.highRisk ? 'true' : 'false'],
      ['auditStatus', f.auditStatus || 'pending'], ['version', f.version || 1], ['source', f.source || ''], ['enrichmentLevel', f.enrichmentLevel || 'basic']
    ];
    for (const [k, v] of meta) out.push('- ' + k + ': ' + escMeta(v));
    out.push('', '$$', f.latex, '$$', '');
    const section = (title, value) => { out.push('### ' + title, String(value ?? '').trim(), ''); };
    section('等价形式', (f.acceptedLatex || []).filter(x => x !== f.latex).map(x => '- ' + escMeta(x)).join('\n'));
    section('适用条件', f.conditions); section('符号与单位', f.symbols); section('直观理解', f.intuition); section('等价说明', f.equivNotes);
    section('推导要点', f.derivation); section('常见错误', f.commonMistakes); section('例题', f.example); section('记忆线索', f.memoryTip); section('关联公式', (f.related || []).join(', '));
  }
  return out.join('\n');
}

export function parseMarkdownImport(text, opts = {}) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const errors = []; const warnings = []; const rawList = [];
  let cur = null; let mode = 'title'; let section = null; let sectionLines = []; let inLatex = false; let latexLines = [];
  const commitSection = () => { if (cur && section) cur.sections[section] = sectionLines.join('\n').trim(); section = null; sectionLines = []; };
  const finishCur = () => {
    if (!cur) return;
    if (inLatex) { errors.push('公式「' + cur.title + '」的 $$ 代码围栏未闭合'); cur.latex = latexLines.join('\n').trim(); inLatex = false; }
    commitSection(); rawList.push(cur); cur = null;
  };
  for (const line of lines) {
    const trimmed = line.trim();
    if (inLatex) {
      if (trimmed === '$$') { cur.latex = latexLines.join('\n').trim(); inLatex = false; mode = 'after'; latexLines = []; }
      else latexLines.push(line);
      continue;
    }
    if (trimmed.startsWith('## ')) {
      finishCur();
      cur = { title: trimmed.slice(3).trim(), meta: {}, sections: {}, latex: '' };
      mode = 'meta'; section = null; sectionLines = []; latexLines = []; continue;
    }
    if (!cur) continue;
    if (trimmed === '$$') { commitSection(); inLatex = true; mode = 'latex'; latexLines = []; continue; }
    if (trimmed.startsWith('### ')) { commitSection(); section = trimmed.slice(4).trim(); mode = 'section'; continue; }
    if (section) { sectionLines.push(line); continue; }
    if (mode === 'meta') {
      const m = line.match(/^\s*[-*]\s*([A-Za-z][A-Za-z0-9]*)\s*[:：]\s*(.*)$/);
      if (m) cur.meta[m[1]] = m[2].trim();
    }
  }
  finishCur();
  if (!rawList.length) return { ok: false, formulas: [], errors: ['没有找到以「## 公式名称」开头的公式块'], warnings };
  const formulas = []; const seen = new Set();
  rawList.forEach((r, i) => {
    const s = r.sections; const meta = r.meta;
    const accepted = (s['等价形式'] || s['等价公式'] || '').split('\n').map(x => x.replace(/^\s*[-*]\s*/, '').trim()).filter(Boolean);
    const item = {
      id: meta.id, title: r.title, subject: meta.subject, course: meta.course, chapter: meta.chapter, section: meta.section,
      tags: meta.tags, aliases: meta.aliases, highRisk: meta.highRisk, auditStatus: meta.auditStatus, version: meta.version, source: meta.source,
      latex: r.latex, acceptedLatex: accepted,
      conditions: s['适用条件'] || s['成立条件'] || '', symbols: s['符号与单位'] || s['符号说明'] || s['变量说明'] || '',
      derivation: s['推导要点'] || s['推导'] || '', commonMistakes: s['常见错误'] || '', example: s['例题'] || '',
      intuition: s['直观理解'] || '', equivNotes: s['等价说明'] || '', memoryTip: s['记忆线索'] || '', related: s['关联公式'] || '', enrichmentLevel: meta.enrichmentLevel
    };
    const res = normalizeFormula(item, { ...opts, order: 100000 + i });
    if (res.warnings.length) warnings.push('第 ' + (i + 1) + ' 条：' + res.warnings.join('；'));
    if (res.errors.length) { errors.push('第 ' + (i + 1) + ' 条「' + r.title + '」：' + res.errors.join('；')); return; }
    if (seen.has(res.formula.id)) { warnings.push('「' + r.title + '」ID 重复，已跳过'); return; }
    seen.add(res.formula.id); formulas.push(res.formula);
  });
  return { ok: formulas.length > 0, formulas, errors, warnings };
}

/** 合并导入公式；mode='skip' 保留已有同 ID 公式，mode='overwrite' 用导入版本覆盖。 */
export function mergeFormulaLists(existing, incoming, mode = 'skip') {
  const result = [...(existing || [])]; const index = new Map(result.map((f, i) => [f.id, i]));
  let added = 0, updated = 0, skipped = 0;
  for (const f of incoming || []) {
    if (index.has(f.id)) {
      if (mode === 'overwrite') { result[index.get(f.id)] = { ...f }; updated++; } else skipped++;
    } else { index.set(f.id, result.length); result.push({ ...f }); added++; }
  }
  return { formulas: result, added, updated, skipped };
}