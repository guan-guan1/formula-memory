// 掌握度、错因与时间段统计（纯函数）。
import { variantsForFormula, isDimensionStable, isComprehensiveCandidate, dateKey, addLocalDays } from './srs.js';
import { stateMap, logIsGraded } from './scheduler.js';

export const ERROR_TYPES = ['符号', '系数', '指数', '条件', '单位', '概念', '计算', '其他'];

export function dimensionStats(formulas, states, settingsIn) {
  const map = stateMap(states);
  const types = ['recognize', 'write', 'condition'];
  const dims = {};
  for (const t of types) dims[t] = { type: t, total: 0, unseen: 0, learning: 0, review: 0, stable: 0, mastered: 0, introduced: 0 };
  let candidates = 0;
  for (const f of formulas || []) {
    for (const c of variantsForFormula(f)) {
      const d = dims[c.type]; const s = map[c.variantId];
      d.total++;
      if (!s || s.status === 'new') { d.unseen++; continue; }
      d.introduced++;
      if (s.status === 'learning' || s.status === 'relearning' || s.status === 'suspended') d.learning++;
      else if (s.status === 'review') d.review++;
      else if (s.status === 'stable') d.stable++;
      else if (s.status === 'mastered') d.mastered++;
      if (s.type === 'write' && isComprehensiveCandidate(s, settingsIn)) candidates++;
    }
  }
  for (const t of types) {
    const d = dims[t];
    d.stableDimension = Object.values(map).filter(s => s && s.type === t && isDimensionStable(s, settingsIn)).length;
    d.learnedPct = d.total ? Math.round(d.introduced / d.total * 100) : 0;
    d.stablePct = d.total ? Math.round(d.stableDimension / d.total * 100) : 0;
    d.introduced -= 0;
  }
  return { dims, comprehensiveCandidates: candidates };
}

export function dayStats(logs, now) {
  const k = dateKey(now); const out = { key: k, newDone: 0, reviewAttempts: 0, attempts: 0, correct: 0, seconds: 0 };
  const newIds = new Set();
  for (const l of logs || []) {
    if (!l || l.at == null || dateKey(l.at) !== k) continue;
    out.seconds += Math.max(0, Number(l.elapsedMs) || 0) / 1000;
    if (!logIsGraded(l)) continue;
    out.attempts++; if (l.grade === 'good' || l.grade === 'easy') out.correct++;
    if (l.wasNew) newIds.add(l.variantId); else out.reviewAttempts++;
  }
  out.newDone = newIds.size; out.minutes = Math.round(out.seconds / 60 * 10) / 10;
  out.accuracy = out.attempts ? Math.round(out.correct / out.attempts * 100) : 0;
  return out;
}

// 返回从 days-1 天前到今天的逐日序列；今天之外的日子也统计「到期复习」之外的完成量。
export function dailySeries(logs, days, now) {
  const arr = []; const today = new Date(now); today.setHours(12, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today); d.setDate(d.getDate() - i);
    const key = dateKey(d.getTime());
    const s = { key, label: (d.getMonth() + 1) + '/' + d.getDate(), newDone: 0, reviewAttempts: 0, attempts: 0, correct: 0, seconds: 0, minutes: 0, accuracy: 0 };
    const newIds = new Set();
    for (const l of logs || []) {
      if (!l || l.at == null || dateKey(l.at) !== key) continue;
      s.seconds += Math.max(0, Number(l.elapsedMs) || 0) / 1000;
      if (!logIsGraded(l)) continue;
      s.attempts++; if (l.grade === 'good' || l.grade === 'easy') s.correct++;
      if (l.wasNew) newIds.add(l.variantId); else s.reviewAttempts++;
    }
    s.newDone = newIds.size; s.minutes = Math.round(s.seconds / 60 * 10) / 10;
    s.accuracy = s.attempts ? Math.round(s.correct / s.attempts * 100) : 0;
    arr.push(s);
  }
  return arr;
}

function keysWithActivity(logs) {
  const set = new Set();
  for (const l of logs || []) if (l && l.at != null && logIsGraded(l) && !l.practice) set.add(dateKey(l.at));
  return set;
}

export function computeStreak(logs, now) {
  const set = keysWithActivity(logs); let current = 0; let longest = 0;
  // 最长连续天数
  const sorted = Array.from(set).sort(); let prev = null; let run = 0;
  for (const k of sorted) {
    const t = new Date(k + 'T12:00:00').getTime();
    if (prev != null && dateKey(addLocalDays(prev, 1)) === k) run++; else run = 1;
    if (run > longest) longest = run; prev = t;
  }
  // 当前连续天数（今天没学则从昨天开始算，不算断签）
  let cursor = new Date(now); cursor.setHours(12, 0, 0, 0);
  if (!set.has(dateKey(cursor.getTime()))) cursor = new Date(addLocalDays(cursor.getTime(), -1));
  while (set.has(dateKey(cursor.getTime()))) { current++; cursor = new Date(addLocalDays(cursor.getTime(), -1)); }
  return { current, longest };
}

export function errorDistribution(mistakes) {
  const counts = Object.fromEntries(ERROR_TYPES.map(t => [t, 0]));
  let active = 0, total = 0; const untagged = { count: 0 }; let tagUntagged = 0;
  for (const m of mistakes || []) {
    if (!m) continue; total++; if (!m.resolved) active++;
    const tags = Array.isArray(m.errorTypes) ? m.errorTypes.filter(t => ERROR_TYPES.includes(t)) : [];
    if (!tags.length) { if (!m.resolved) tagUntagged++; continue; }
    for (const t of tags) counts[t]++;
  }
  return { counts, active, total, untaggedActive: tagUntagged };
}

// 错题按变体计数与按公式聚合（同一公式多个变体的未解决错题合并显示计数）。
export function mistakeStats(mistakes) {
  const m = mistakes || [];
  return { active: m.filter(x => !x.resolved).length, resolved: m.filter(x => x.resolved).length, total: m.length };
}
