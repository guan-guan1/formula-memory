// 每日队列与上限（纯函数）。日期按浏览器本地时区计算。
import { normalizeSettings, normalizeSettings as _ns, variantsForFormula, isDue, startOfDay, endOfDay, dateKey, isScheduled } from './srs.js';

export function stateMap(states) {
  if (!states) return {};
  if (Array.isArray(states)) { const o = {}; for (const s of states) if (s && s.id) o[s.id] = s; return o; }
  return states;
}

export function buildCards(formulas) {
  const cards = [];
  for (const f of formulas || []) for (const c of variantsForFormula(f)) cards.push(c);
  return cards;
}

export function logIsGraded(l) {
  return !!l && l.grade && l.grade !== 'skip' && l.counted !== false && l.practice !== true;
}

export function dayCounts(logs, now) {
  const key = dateKey(now);
  const newIds = new Set(); const reviewIds = new Set(); let seconds = 0, graded = 0, correct = 0;
  for (const l of logs || []) {
    if (!l || l.at == null || dateKey(l.at) !== key) continue;
    seconds += Math.max(0, Number(l.elapsedMs) || 0) / 1000;
    if (!logIsGraded(l)) continue;
    graded++;
    if (l.grade === 'good' || l.grade === 'easy') correct++;
    if (l.wasNew) newIds.add(l.variantId); else reviewIds.add(l.variantId + '#' + l.at + '#' + Math.random());
  }
  // 复习次数按尝试计（短测失败后的重学也计入复习工作量）；新学数量按变体去重。
  let reviewAttempts = 0;
  for (const l of logs || []) if (l && l.at != null && dateKey(l.at) === key && logIsGraded(l) && !l.wasNew) reviewAttempts++;
  return { key, newDone: newIds.size, reviewDone: reviewAttempts, seconds: Math.round(seconds), graded, correct };
}

const typeOrder = { recognize: 0, write: 1, condition: 2 };

export function buildDueQueue(states, now, limit = Infinity) {
  const arr = Object.values(stateMap(states)).filter(s => isDue(s, now));
  arr.sort((a, b) => (a.due - b.due) || ((typeOrder[a.type] ?? 9) - (typeOrder[b.type] ?? 9)) || String(a.id).localeCompare(String(b.id)));
  return arr.slice(0, Math.max(0, limit));
}

/**
 * 生成今日计划：
 * - 逾期优先，按 due 升序；
 * - 到期总量 > 每日复习上限（积压）时暂停新学；
 * - 复习上限只限制进入今日队列的数量，不改变任何间隔参数。
 */
export function buildDailyPlan({ formulas = [], states = null, logs = [], now = Date.now(), settings: settingsIn = {} } = {}) {
  const settings = normalizeSettings(settingsIn);
  const map = stateMap(states);
  const cards = buildCards(formulas);
  const counts = dayCounts(logs, now);
  const cardById = new Map(cards.map(c => [c.variantId, c]));
  const dueStates = buildDueQueue(map, now);
  const overdueCount = dueStates.filter(s => s.due < startOfDay(now)).length;
  const reviewRemaining = Math.max(0, settings.dailyReviewLimit - counts.reviewDone);
  const dueSlice = dueStates.slice(0, reviewRemaining);
  const dueQueue = dueSlice.map(s => ({ variantId: s.id, formulaId: s.formulaId, type: s.type, state: s, order: cardById.get(s.id)?.order }));
  const backlog = dueStates.length > settings.dailyReviewLimit || counts.reviewDone >= settings.dailyReviewLimit && dueStates.length > 0;
  const newRemainingRaw = Math.max(0, settings.dailyNewLimit - counts.newDone);
  const newRemaining = (settings.pauseNewWhenBacklog && backlog) ? 0 : newRemainingRaw;
  const unseen = cards.filter(c => { const s = map[c.variantId]; return !s || s.status === 'new' || !s.status; });
  unseen.sort((a, b) => (a.order - b.order) || ((typeOrder[a.type] ?? 9) - (typeOrder[b.type] ?? 9)));
  const newQueue = unseen.slice(0, newRemaining).map(c => ({ variantId: c.variantId, formulaId: c.formulaId, type: c.type, order: c.order }));
  const todayEnd = endOfDay(now);
  const pendingShort = Object.values(map).filter(s => isScheduled(s) && (s.status === 'learning' || s.status === 'relearning') && s.step === 0 && s.due > now && s.due <= todayEnd);
  const estimateMinutes = Math.ceil((dueQueue.length * 45 + newQueue.length * 75 + pendingShort.length * 30) / 60);
  return {
    todayKey: counts.key, counts,
    dueTotal: dueStates.length, dueQueue, overdueCount, reviewLimit: settings.dailyReviewLimit, reviewRemaining,
    newQueue, newRemainingRaw, newRemaining, newAvailableTotal: unseen.length,
    backlog, dailyNewLimit: settings.dailyNewLimit,
    pendingShortCount: pendingShort.length, nextShortDue: pendingShort.length ? Math.min(...pendingShort.map(s => s.due)) : null,
    plannedCount: dueQueue.length + newQueue.length, estimateMinutes
  };
}

// 错题强化队列：按未解决错题的最新时间倒序，去重变体；不受每日复习上限约束（用户主动加练）。
export function buildMistakeQueue(mistakes) {
  const seen = new Set(); const list = [];
  const sorted = (mistakes || []).filter(m => m && !m.resolved).sort((a, b) => (b.lastAt || b.createdAt || 0) - (a.lastAt || a.createdAt || 0));
  for (const m of sorted) {
    if (!m.variantId || seen.has(m.variantId)) continue;
    seen.add(m.variantId); list.push(m.variantId);
  }
  return list;
}
