// 学情统计（纯函数）。只统计新版 engineVersion===2 的日志；旧版日志仍保留在备份中但不混入正确率。
import { studyDayKey, addDayKey, daysBetweenKeys, dueReviewSummary, normalizeSettings } from './srs.js';

export function pct(n, d) { return d > 0 ? Math.round((n / d) * 100) : null; }

function aggregate(logs) {
  const out = { choice: { attempts: 0, correct: 0, remembered: 0, fuzzy: 0, unknown: 0 }, choiceReveals: 0, selfRatings: { remembered: 0, fuzzy: 0, unknown: 0 }, dictation: { attempts: 0, correct: 0, wrong: 0 }, review: { total: 0, good: 0, hard: 0, again: 0 }, retry: { total: 0, correct: 0 }, minutes: 0, count: logs.length };
  for (const l of logs) {
    if (l.elapsedMs > 0) out.minutes += l.elapsedMs / 60000;
    if (l.kind === 'choice') {
      out.choice.attempts++; if (l.correct) out.choice.correct++;
      if (['remembered', 'fuzzy', 'unknown'].includes(l.rating)) { out.selfRatings[l.rating]++; if (l.rating === 'remembered' && l.correct) out.choice.remembered++; else if (l.rating === 'fuzzy') out.choice.fuzzy++; else if (l.rating === 'unknown' || !l.correct) out.choice.unknown++; }
    }
    else if (l.kind === 'choice_reveal') { out.choiceReveals++; if (['remembered', 'fuzzy', 'unknown'].includes(l.rating)) out.selfRatings[l.rating]++; }
    else if (l.kind === 'dictation') { out.dictation.attempts++; if (l.correct) out.dictation.correct++; else out.dictation.wrong++; }
    else if (l.kind === 'review') { out.review.total++; if (['good', 'hard', 'again'].includes(l.grade)) out.review[l.grade]++; }
    else if (l.kind === 'retry') { out.retry.total++; if (l.correct) out.retry.correct++; }
  }
  return out;
}

export function daysWindow(logs, todayKey, n) {
  return (logs || []).filter(l => { const k = studyDayKey(l.at || 0); const diff = daysBetweenKeys(k, todayKey); return diff != null && diff >= 0 && diff < n; });
}

// 某个学科作用域的今日已学 / 已复习数量；subject 为空表示『全部学科』汇总。
// 新学按 learnedDayKey 的状态计数；复习按当日 review 日志的 formulaId 去重计数（不含错题重默 retry）。
export function subjectDailyCounts(data, now = Date.now(), subject = '') {
  const today = studyDayKey(now); const sub = String(subject || '');
  const fmap = new Map((data.formulas || []).map(f => [f.id, f]));
  const states = Object.values(data.states || {}).filter(p => p && p.engineVersion === 2);
  const learnedToday = states.filter(p => p.dictationPassed && p.learnedDayKey === today && (!sub || (fmap.get(p.id) && fmap.get(p.id).subject) === sub)).length;
  const reviewedToday = new Set((data.logs || []).filter(l => l && l.engineVersion === 2 && l.kind === 'review' && l.retry !== true && studyDayKey(l.at || 0) === today && (!sub || (fmap.get(l.formulaId) && fmap.get(l.formulaId).subject) === sub)).map(l => l.formulaId)).size;
  return { learnedToday, reviewedToday };
}

export function computeStats(data, now = Date.now()) {
  const today = studyDayKey(now);
  const settings = normalizeSettings(data.settings || {});
  const allLogs = (data.logs || []).filter(l => l && l.engineVersion === 2);
  const todayLogs = allLogs.filter(l => studyDayKey(l.at || 0) === today);
  const logs7 = daysWindow(allLogs, today, 7);
  const logs30 = daysWindow(allLogs, today, 30);
  const aggToday = aggregate(todayLogs), agg7 = aggregate(logs7), agg30 = aggregate(logs30), aggAll = aggregate(allLogs);

  const states = Object.values(data.states || {}).filter(p => p && p.engineVersion === 2);
  const status = { learning: 0, review: 0, stable: 0, suspended: 0, mastered: 0 };
  let started = 0, learned = 0, learnedToday = 0;
  for (const p of states) {
    if (status[p.status] != null) status[p.status]++;
    if (p.status !== 'learning' || p.choiceAttempts > 0 || p.dictationAttempts > 0) started++;
    if (p.dictationPassed) learned++;
    if (p.dictationPassed && p.learnedDayKey === today) learnedToday++;
  }
  const totalFormulas = (data.formulas || []).length;
  const summary = dueReviewSummary(data.states || {}, data.formulas || [], now, settings);
  const reviewedToday = new Set(todayLogs.filter(l => l.kind === 'review' && l.retry !== true).map(l => l.formulaId)).size;
  const retriesDone = todayLogs.filter(l => l.kind === 'retry' && l.correct).length;
  const duePool = reviewedToday + summary.total;
  const dueCompletion = duePool > 0 ? Math.round((reviewedToday / duePool) * 100) : null;

  // 连续学习天数：只要有作答日志就算当天学习；今天还没学时不立即打断昨天以前的连续记录。
  const daySet = new Set(allLogs.map(l => studyDayKey(l.at || 0)));
  let cursor = daySet.has(today) ? today : addDayKey(today, -1); let streakDays = 0;
  while (daySet.has(cursor)) { streakDays++; cursor = addDayKey(cursor, -1); }

  const activity = [];
  for (let i = 13; i >= 0; i--) {
    const k = addDayKey(today, -i); const items = allLogs.filter(l => studyDayKey(l.at || 0) === k);
    activity.push({ key: k, label: k.slice(5), count: items.length, minutes: items.reduce((s, l) => s + (l.elapsedMs || 0), 0) / 60000 });
  }

  const weakMap = new Map();
  for (const l of allLogs) {
    if (!['choice', 'dictation', 'review'].includes(l.kind)) continue;
    const key = (l.subject || '未分类') + ' · ' + (l.chapter || '未分章节');
    let row = weakMap.get(key); if (!row) { row = { key, attempts: 0, errors: 0 }; weakMap.set(key, row); }
    row.attempts++;
    if ((l.kind === 'choice' && !l.correct) || (l.kind === 'dictation' && !l.correct) || (l.kind === 'review' && l.grade === 'again')) row.errors++;
  }
  const weakChapters = [...weakMap.values()].filter(r => r.attempts > 0).map(r => ({ ...r, rate: pct(r.errors, r.attempts) })).sort((a, b) => b.errors - a.errors || b.rate - a.rate || b.attempts - a.attempts).slice(0, 6);

  return {
    dayKey: today, settings,
    today: { count: aggToday.count, minutes: aggToday.minutes, choice: aggToday.choice, choiceReveals: aggToday.choiceReveals, selfRatings: aggToday.selfRatings, choiceAccuracy: pct(aggToday.choice.correct, aggToday.choice.attempts), dictation: aggToday.dictation, dictationWrongRate: pct(aggToday.dictation.wrong, aggToday.dictation.attempts), review: aggToday.review, reviewPassRate: pct(aggToday.review.good, aggToday.review.total), newLearned: learnedToday },
    d7: { ...agg7, choiceAccuracy: pct(agg7.choice.correct, agg7.choice.attempts), dictationWrongRate: pct(agg7.dictation.wrong, agg7.dictation.attempts), reviewPassRate: pct(agg7.review.good, agg7.review.total) },
    d30: { ...agg30, choiceAccuracy: pct(agg30.choice.correct, agg30.choice.attempts), dictationWrongRate: pct(agg30.dictation.wrong, agg30.dictation.attempts), reviewPassRate: pct(agg30.review.good, agg30.review.total) },
    all: { ...aggAll, choiceAccuracy: pct(aggAll.choice.correct, aggAll.choice.attempts), dictationWrongRate: pct(aggAll.dictation.wrong, aggAll.dictation.attempts), reviewPassRate: pct(aggAll.review.good, aggAll.review.total) },
    totals: { formulas: totalFormulas, started, learned, stable: status.stable, mastered: status.mastered, notes: Object.keys(data.notes || {}).length, mistakes: (data.mistakes || []).length, feedback: (data.feedback || []).length },
    status, summary, reviewedToday, retriesDone, duePool, dueCompletion, streakDays, activity, weakChapters,
    learningDays: daySet.size
  };
}
