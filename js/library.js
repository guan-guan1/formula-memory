// 公式库：搜索、筛选、元数据完整度。
export const COMPLETENESS_FIELDS = [
  ['title', '公式名称'], ['subject', '学科'], ['chapter', '章节'], ['tags', '标签'], ['latex', 'LaTeX 公式'],
  ['symbols', '符号与单位'], ['conditions', '适用条件'], ['source', '来源']
];

export function completeness(formula) {
  const missing = [];
  for (const [key, label] of COMPLETENESS_FIELDS) {
    const v = formula ? formula[key] : null;
    if (v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length) || (key === 'subject' && v === '未分类')) missing.push(label);
  }
  const total = COMPLETENESS_FIELDS.length;
  return { missing, complete: missing.length === 0, pct: Math.round((total - missing.length) / total * 100) };
}

export function searchFormulas(formulas, query = '', filters = {}) {
  const q = String(query || '').trim().toLowerCase();
  const terms = q.split(/\s+/).filter(Boolean);
  const out = [];
  for (const f of formulas || []) {
    if (filters.subject && f.subject !== filters.subject) continue;
    if (filters.chapter && f.chapter !== filters.chapter) continue;
    if (filters.tag && !(f.tags || []).includes(filters.tag)) continue;
    if (filters.auditStatus && f.auditStatus !== filters.auditStatus) continue;
    const title = String(f.title || '').toLowerCase();
    const aliases = (f.aliases || []).join(' ').toLowerCase();
    const tags = (f.tags || []).join(' ').toLowerCase();
    const latex = [f.latex, ...(f.acceptedLatex || [])].join(' \n ').toLowerCase();
    const body = [f.symbols, f.conditions, f.derivation, f.commonMistakes, f.example, f.section, f.course, f.source, f.id].join(' \n ').toLowerCase();
    const hay = [title, aliases, tags, f.subject || '', f.chapter || '', latex, body].join(' \n ');
    if (!terms.every(t => hay.includes(t))) continue;
    let score = 0;
    for (const t of terms) {
      if (title === t) score += 120;
      if (aliases.split(/\s+/).includes(t)) score += 90;
      if (f.id.toLowerCase() === t) score += 110;
      if (title.includes(t)) score += 45;
      if (aliases.includes(t)) score += 30;
      if (tags.includes(t)) score += 22;
      if (latex.includes(t)) score += 18;
      if (body.includes(t)) score += 10;
    }
    out.push({ formula: f, score });
  }
  out.sort((a, b) => b.score - a.score || (Number(a.formula.order) || 0) - (Number(b.formula.order) || 0));
  return out.map(x => x.formula);
}

export function countsBy(formulas, key) {
  const m = new Map();
  for (const f of formulas || []) { const v = f[key] || '未分类'; m.set(v, (m.get(v) || 0) + 1); }
  return Array.from(m.entries()).map(([name, count]) => ({ name, count }));
}
