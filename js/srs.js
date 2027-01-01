// 拾式 · 学习引擎 v2（纯函数，无 DOM/存储依赖，可在 Node 中直接单测）。
// 机制假设（不复制任何第三方 App 未公开的算法与参数）：
// 新学：先四选一，每条独立 4 连对（两种题型合计）→ 本轮全部通过 → 手写默写，默错排到本轮队尾。
// 复习：学成次日首复（1 天），之后独立答对依次 2/4/7/15/30/60 天；60 天档通过后进入 60–90 天抽检。
// 学习日以本地时间 04:00 为界；到期用「学习日 key」表示，避免时区与夏令时把夜间复习算错天。

export const APP_ID = 'formula-memory';
export const SCHEMA_VERSION = 2;
export const ENGINE_VERSION = 2;
export const RESET_HOUR = 4;
export const CHOICE_STREAK_GOAL = 4;

export const DEFAULT_SETTINGS = Object.freeze({
  dailyNewLimit: 10,          // 每日新学公式上限
  roundSize: 10,              // 每轮新学公式数；不足按实际
  dailyReviewLimit: 60,       // 每日到期复习上限（公式数）
  reviewRoundSize: 10,        // 每轮复习公式数（十条十条来）
  dailyMinutes: 20,           // 建议每日时长，仅用于进度提示
  intervals: [1, 2, 4, 7, 15, 30, 60], // 学成后首复 1 天，随后逐次升档
  stableMinDays: 60,          // 已稳定后的抽检下限（天）
  stableMaxDays: 90,          // 已稳定后的抽检上限（天）
  pauseNewWhenBacklog: true,  // 到期复习量超过每日上限时暂停新学
  planSubject: '',            // 计划范围：学科（空 = 全部）
  planChapter: '',            // 计划范围：章节（空 = 全部）
  planOrder: 'sequential',    // sequential 按章节/序号；random 随机
  subjectPlans: {},           // 每个学科上次保存的章节与顺序（键为学科名，'' 对应全部学科 '__all__'）
  reminderEnabled: false,
  reminderTime: '20:00',
  lastReminderDate: ''
});

export const GRADES = Object.freeze(['good', 'hard', 'again']);
export const GRADE_LABEL = Object.freeze({ good: '记对了', hard: '模糊', again: '记错了' });
export const STATUS_LABEL = Object.freeze({
  learning: '新学中', review: '复习中', stable: '已稳定', suspended: '已暂停', mastered: '已标熟'
});
export const QUESTION_LABEL = Object.freeze({ formula2name: '看公式，选名称', name2formula: '看名称，选公式' });
export const SELF_RATINGS = Object.freeze(['remembered', 'fuzzy', 'unknown']);
export const SELF_RATING_LABEL = Object.freeze({ remembered: '记住了', fuzzy: '模糊', unknown: '不认识' });
export const ERROR_TYPES = Object.freeze(['符号', '系数', '指数', '条件', '单位', '概念', '计算', '其他']);

export function clampInt(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

export function normalizeSettings(input) {
  const s = input && typeof input === 'object' ? input : {};
  let intervals = Array.isArray(s.intervals) ? s.intervals.map(Number).filter(n => Number.isFinite(n) && n >= 1 && n <= 365).map(n => Math.round(n)) : [];
  if (intervals.length < 2) intervals = [...DEFAULT_SETTINGS.intervals];
  intervals = Array.from(new Set(intervals)).sort((a, b) => a - b).slice(0, 12);
  const stableMinDays = clampInt(s.stableMinDays, Math.max(30, intervals[intervals.length - 1]), 365, Math.max(30, intervals[intervals.length - 1], DEFAULT_SETTINGS.stableMinDays));
  const stableMaxDays = clampInt(s.stableMaxDays, stableMinDays, 365, Math.max(stableMinDays, DEFAULT_SETTINGS.stableMaxDays));
  const nonNeg = s.dailyNewLimit != null ? s.dailyNewLimit : (s.dailyNewCount != null ? s.dailyNewCount : undefined);
  const subjectPlans = {};
  if (s.subjectPlans && typeof s.subjectPlans === 'object' && !Array.isArray(s.subjectPlans)) {
    for (const [k, v] of Object.entries(s.subjectPlans)) {
      if (typeof k !== 'string' || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      subjectPlans[k] = { planChapter: typeof v.planChapter === 'string' ? v.planChapter : '', planOrder: v.planOrder === 'random' ? 'random' : 'sequential' };
    }
  }
  return {
    dailyNewLimit: clampInt(nonNeg, 0, 100, DEFAULT_SETTINGS.dailyNewLimit),
    roundSize: clampInt(s.roundSize, 1, 30, DEFAULT_SETTINGS.roundSize),
    dailyReviewLimit: clampInt(s.dailyReviewLimit, 0, 300, DEFAULT_SETTINGS.dailyReviewLimit),
    reviewRoundSize: clampInt(s.reviewRoundSize, 1, 30, DEFAULT_SETTINGS.reviewRoundSize),
    dailyMinutes: clampInt(s.dailyMinutes, 5, 240, DEFAULT_SETTINGS.dailyMinutes),
    intervals, stableMinDays, stableMaxDays,
    pauseNewWhenBacklog: s.pauseNewWhenBacklog !== false,
    planSubject: typeof s.planSubject === 'string' ? s.planSubject : '',
    planChapter: typeof s.planChapter === 'string' ? s.planChapter : '',
    planOrder: s.planOrder === 'random' ? 'random' : 'sequential',
    subjectPlans,
    reminderEnabled: s.reminderEnabled === true,
    reminderTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.reminderTime || '')) ? String(s.reminderTime) : DEFAULT_SETTINGS.reminderTime,
    lastReminderDate: typeof s.lastReminderDate === 'string' ? s.lastReminderDate : ''
  };
}

// ---------- 学习日（本地时间 04:00 切日） ----------
const pad = n => String(n).padStart(2, '0');
export function dateKeyOf(y, m, d) { return y + '-' + pad(m + 1) + '-' + pad(d); }
export function keyToDate(key) { const [y, m, d] = String(key).split('-').map(Number); return { y, m: m - 1, d }; }
export function addDayKey(key, days = 1) {
  const { y, m, d } = keyToDate(key); const dt = new Date(y, m, d + Number(days || 0), 12, 0, 0, 0); return dateKeyOf(dt.getFullYear(), dt.getMonth(), dt.getDate());
}
export function studyDayKey(ts = Date.now()) {
  const d = new Date(ts); d.setHours(RESET_HOUR, 0, 0, 0); if (ts < d.getTime()) d.setDate(d.getDate() - 1); return dateKeyOf(d.getFullYear(), d.getMonth(), d.getDate());
}
export function studyDayStart(ts = Date.now()) {
  const key = studyDayKey(ts); const { y, m, d } = keyToDate(key); return new Date(y, m, d, RESET_HOUR, 0, 0, 0).getTime();
}
export function dueAtForKey(key) {
  if (!key) return null; const { y, m, d } = keyToDate(key); return new Date(y, m, d, RESET_HOUR, 0, 0, 0).getTime();
}
export function nextStudyDayStart(ts = Date.now()) { return dueAtForKey(addDayKey(studyDayKey(ts), 1)); }
export function daysBetweenKeys(a, b) { if (!a || !b) return null; const A = keyToDate(a), B = keyToDate(b); return Math.round((Date.UTC(B.y, B.m, B.d) - Date.UTC(A.y, A.m, A.d)) / 86400000); }
export function dueLabel(dueDayKey, now = Date.now()) {
  if (!dueDayKey) return '未安排'; const today = studyDayKey(now); const diff = daysBetweenKeys(today, dueDayKey);
  if (diff < 0) return '已逾期 ' + (-diff) + ' 天'; if (diff === 0) return '今天到期'; if (diff === 1) return '明天到期'; return diff + ' 天后到期';
}

// ---------- 新学：四选一 4 连对 → 本轮默写 ----------
export function newLearningProgress(formulaId, now, batchId) {
  return {
    id: formulaId, engineVersion: ENGINE_VERSION, status: 'learning', phase: 'choice',
    batchId: batchId || null, streak: 0, choicePassed: false,
    introducedAt: now, introducedDayKey: studyDayKey(now),
    choiceAttempts: 0, choiceCorrect: 0, choiceReveals: 0, choiceRemembered: 0,
    lastChoiceCorrect: null, lastChoiceRating: null, lastChoiceAt: null, accelerate: false,
    dictationPassed: false, dictationAttempts: 0, dictationMisses: 0,
    learnedDayKey: null, learnedAt: null, dueDayKey: null, reviewStage: -1, currentIntervalDays: 0,
    reviewCount: 0, independentReviews: 0, lapseCount: 0, retryPending: false,
    lastReviewAt: null, lastReviewDayKey: null, lastGrade: null, stableSince: null, stableChecks: 0,
    pausedFrom: null, updatedAt: now
  };
}

// 新学一次「提交 → 详解 → 自评」的完整结算。
// outcome: { correct, rating: remembered|fuzzy|unknown, revealed }
// 只有「自己选对，并且自评记住了」才算独立记住：连续 4 次并通过整轮默写才算学会一条。
// 选错、看答案、模糊或不认识都会打断当前条的连续计数，稍后重新出现。
export function recordChoiceOutcome(progress, outcome, now) {
  if (!progress || progress.engineVersion !== ENGINE_VERSION || progress.status !== 'learning') return progress;
  const p = { ...progress, updatedAt: now };
  const o = outcome && typeof outcome === 'object' ? outcome : {};
  const revealed = !!o.revealed;
  const correct = !revealed && !!o.correct;
  const rating = SELF_RATINGS.includes(o.rating) ? o.rating : 'unknown';
  if (revealed) {
    p.choiceReveals = (p.choiceReveals || 0) + 1;
  } else {
    p.choiceAttempts = (p.choiceAttempts || 0) + 1;
    if (correct) p.choiceCorrect = (p.choiceCorrect || 0) + 1;
  }
  p.lastChoiceCorrect = correct;
  p.lastChoiceRating = rating;
  p.lastChoiceAt = now;
  if (rating === 'unknown') p.accelerate = true;
  const independent = correct && rating === 'remembered';
  if (independent) {
    p.choiceRemembered = (p.choiceRemembered || 0) + 1;
    p.streak = Math.min(CHOICE_STREAK_GOAL, (p.streak || 0) + 1);
    if (p.streak >= CHOICE_STREAK_GOAL) { p.choicePassed = true; p.phase = 'waiting_dictation'; }
  } else {
    p.streak = 0; p.choicePassed = false; p.phase = 'choice';
  }
  return p;
}

// 兼容旧调用：答对且自评记住了才计独立正确；答错等同不认识。
export function recordChoice(progress, correct, now) {
  return recordChoiceOutcome(progress, { correct: !!correct, rating: correct ? 'remembered' : 'unknown', revealed: false }, now);
}

export function recordDictationWrong(progress, now) {
  if (!progress || progress.engineVersion !== ENGINE_VERSION || !progress.choicePassed || progress.dictationPassed) return progress;
  return { ...progress, phase: 'dictation', dictationAttempts: (progress.dictationAttempts || 0) + 1, dictationMisses: (progress.dictationMisses || 0) + 1, updatedAt: now };
}

export function recordDictationCorrect(progress, now, settingsIn) {
  if (!progress || progress.engineVersion !== ENGINE_VERSION || !progress.choicePassed || progress.dictationPassed) return progress;
  const settings = normalizeSettings(settingsIn);
  const today = studyDayKey(now);
  return {
    ...progress, status: 'review', phase: null, dictationPassed: true,
    learnedDayKey: today, learnedAt: now, dictationAttempts: (progress.dictationAttempts || 0) + 1,
    reviewStage: 0, currentIntervalDays: settings.intervals[0], dueDayKey: addDayKey(today, settings.intervals[0]),
    reviewCount: 0, independentReviews: 0, lapseCount: 0, retryPending: false, lastGrade: null, stableSince: null, stableChecks: 0,
    updatedAt: now
  };
}

// ---------- 新学轮次 ----------
export function shuffle(list, rng = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const r = Math.min(0.999999, Math.max(0, Number(rng()) || 0)); const j = Math.floor(r * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export function inPlanScope(formula, settings) {
  if (!formula || formula.quizEnabled === false) return false;
  if (settings.planSubject && formula.subject !== settings.planSubject) return false;
  if (settings.planChapter && formula.chapter !== settings.planChapter) return false;
  return true;
}
export function batchCounts(batch, states) {
  const ids = batch && Array.isArray(batch.formulaIds) ? batch.formulaIds : [];
  const choicePending = [], dictationPending = [], done = [];
  for (const id of ids) {
    const p = states[id];
    if (!p || p.engineVersion !== ENGINE_VERSION || p.batchId !== batch.id) continue;
    if (p.dictationPassed) done.push(id);
    else if (!p.choicePassed) choicePending.push(id);
    else dictationPending.push(id);
  }
  return { choicePending, dictationPending, done, complete: ids.length > 0 && done.length === ids.length };
}
export function activeBatchFrom(activeBatch, states) {
  if (!activeBatch || !Array.isArray(activeBatch.formulaIds)) return null;
  const c = batchCounts(activeBatch, states);
  return c.done.length === activeBatch.formulaIds.length ? null : activeBatch;
}
export function rawDueCount(states, formulas, now, settingsIn) {
  const settings = normalizeSettings(settingsIn); const today = studyDayKey(now); const ids = new Set((formulas || []).filter(f => inPlanScope(f, settings)).map(f => f.id));
  let n = 0;
  for (const p of Object.values(states || {})) {
    if (!p || p.engineVersion !== ENGINE_VERSION || !ids.has(p.id)) continue;
    if (!['review', 'stable'].includes(p.status)) continue;
    if (p.retryPending || (p.dueDayKey && p.dueDayKey <= today)) n++;
  }
  return n;
}
export function selectNewCandidates(formulas, states, now, settingsIn, rng = Math.random) {
  const settings = normalizeSettings(settingsIn); const today = studyDayKey(now);
  // 每日新学额度按当前学科独立计算（planSubject 为空时沿用『全部学科』汇总额度）。
  const subjectOf = new Map((formulas || []).map(f => [f.id, f.subject]));
  const learnedToday = Object.values(states || {}).filter(p => p && p.engineVersion === ENGINE_VERSION && p.dictationPassed && p.learnedDayKey === today && (!settings.planSubject || subjectOf.get(p.id) === settings.planSubject)).length;
  const quota = Math.max(0, settings.dailyNewLimit - learnedToday);
  if (!quota) return { candidates: [], paused: false, reason: '今日新学计划已完成' };
  if (settings.pauseNewWhenBacklog && rawDueCount(states, formulas, now, settings) > settings.dailyReviewLimit) return { candidates: [], paused: true, reason: '到期复习超过每日上限，先清到期' };
  const candidates = (formulas || []).filter(f => inPlanScope(f, settings) && !(states && states[f.id] && states[f.id].engineVersion === ENGINE_VERSION));
  candidates.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  const ordered = settings.planOrder === 'random' ? shuffle(candidates, rng) : candidates;
  const take = Math.min(quota, settings.roundSize, ordered.length);
  return { candidates: ordered.slice(0, take), paused: false, reason: take ? '' : '当前范围内没有可学的新公式' };
}
export function startBatch(formulaIds, now, rng = Math.random) {
  const r = Math.floor(Math.min(0.999999, Math.max(0, Number(rng()) || 0)) * 1679616);
  return { id: 'b' + now.toString(36) + '-' + r.toString(36), createdAt: now, dayKey: studyDayKey(now), formulaIds: [...formulaIds], goal: formulaIds.length };
}

// ---------- 复习：次日首复；答对升档、模糊退一档、记错回最短档并当轮再默 ----------
function randomInt(min, max, rng = Math.random) { const r = Math.min(0.999999, Math.max(0, Number(rng()) || 0)); return min + Math.floor(r * (max - min + 1)); }
export function markAccelerate(progress, now) {
  if (!progress || progress.engineVersion !== ENGINE_VERSION) return progress;
  if (progress.accelerate) return progress;
  return { ...progress, accelerate: true, updatedAt: now };
}
export function reviewGrade(progress, grade, now, settingsIn, rng = Math.random) {
  if (!progress || progress.engineVersion !== ENGINE_VERSION) return progress;
  if (!GRADES.includes(grade)) throw new Error('未知自评: ' + grade);
  if (!['review', 'stable'].includes(progress.status)) return progress;
  const settings = normalizeSettings(settingsIn); const intervals = settings.intervals; const last = intervals.length - 1;
  const today = studyDayKey(now); const stage = Math.max(0, Math.min(last, Number.isInteger(progress.reviewStage) ? progress.reviewStage : 0));
  if (grade === 'again') {
    return { ...progress, status: 'review', reviewStage: 0, currentIntervalDays: intervals[0], dueDayKey: addDayKey(today, intervals[0]), retryPending: true, lapseCount: (progress.lapseCount || 0) + 1, stableSince: null, stableChecks: 0, lastGrade: grade, lastReviewDayKey: today, lastReviewAt: now, updatedAt: now };
  }
  const base = { ...progress, lastGrade: grade, lastReviewDayKey: today, lastReviewAt: now, updatedAt: now, reviewCount: (progress.reviewCount || 0) + 1, retryPending: false };
  if (grade === 'hard') {
    const nextStage = Math.max(0, stage - 1);
    const days = progress.accelerate ? intervals[Math.max(0, nextStage - 1)] : intervals[nextStage];
    return { ...base, status: 'review', reviewStage: nextStage, currentIntervalDays: days, dueDayKey: addDayKey(today, days), stableSince: null, stableChecks: 0 };
  }
  // good：独立答对；已稳定则以 60–90 天抽检，复习最高档通过后稳定，否则升一档（不跳级）
  base.independentReviews = (progress.independentReviews || 0) + 1;
  if (progress.status === 'stable') {
    const interval = randomInt(settings.stableMinDays, settings.stableMaxDays, rng);
    return { ...base, status: 'stable', reviewStage: last, currentIntervalDays: interval, dueDayKey: addDayKey(today, interval), stableChecks: (progress.stableChecks || 0) + 1 };
  }
  if (stage >= last) {
    const interval = randomInt(settings.stableMinDays, settings.stableMaxDays, rng);
    return { ...base, status: 'stable', reviewStage: last, currentIntervalDays: interval, dueDayKey: addDayKey(today, interval), stableSince: progress.stableSince || now, stableChecks: 0 };
  }
  const nextStage = Math.min(last, stage + 1);
  const days = progress.accelerate ? intervals[Math.max(0, nextStage - 1)] : intervals[nextStage];
  return { ...base, status: 'review', reviewStage: nextStage, currentIntervalDays: days, dueDayKey: addDayKey(today, days) };
}

export function clearRetry(progress, now, success = true) {
  if (!progress || progress.engineVersion !== ENGINE_VERSION || !progress.retryPending) return progress;
  return { ...progress, retryPending: !success, updatedAt: now };
}
export function isDue(progress, now = Date.now()) {
  if (!progress || progress.engineVersion !== ENGINE_VERSION || !['review', 'stable'].includes(progress.status)) return false;
  return !!progress.retryPending || (!!progress.dueDayKey && progress.dueDayKey <= studyDayKey(now));
}
export function buildReviewQueue(formulas, states, now, settingsIn) {
  const settings = normalizeSettings(settingsIn); const today = studyDayKey(now); const fmap = new Map((formulas || []).map(f => [f.id, f]));
  const due = [], retry = [];
  for (const f of formulas || []) {
    if (!inPlanScope(f, settings)) continue; const p = states ? states[f.id] : null;
    if (!p || p.engineVersion !== ENGINE_VERSION || !['review', 'stable'].includes(p.status)) continue;
    if (p.retryPending) retry.push({ formulaId: f.id, retry: true, progress: p });
    else if (p.dueDayKey && p.dueDayKey <= today) due.push({ formulaId: f.id, retry: false, progress: p, order: Number(f.order) || 0 });
  }
  due.sort((a, b) => a.progress.dueDayKey.localeCompare(b.progress.dueDayKey) || a.order - b.order);
  const limited = settings.dailyReviewLimit > 0 ? due.slice(0, settings.dailyReviewLimit) : [];
  const ids = new Set(limited.map(x => x.formulaId));
  return limited.concat(retry.filter(x => !ids.has(x.formulaId) && fmap.has(x.formulaId)));
}
export function dueReviewSummary(states, formulas, now, settingsIn) {
  const settings = normalizeSettings(settingsIn); const today = studyDayKey(now); const ids = new Set((formulas || []).filter(f => inPlanScope(f, settings)).map(f => f.id));
  let due = 0, retry = 0;
  for (const p of Object.values(states || {})) {
    if (!p || p.engineVersion !== ENGINE_VERSION || !ids.has(p.id) || !['review', 'stable'].includes(p.status)) continue;
    if (p.retryPending) retry++; else if (p.dueDayKey && p.dueDayKey <= today) due++;
  }
  return { due, retry, total: due + retry };
}

export function suspendProgress(progress, now) {
  if (!progress || progress.engineVersion !== ENGINE_VERSION || ['suspended', 'mastered'].includes(progress.status)) return progress;
  return { ...progress, status: 'suspended', updatedAt: now, pausedFrom: { status: progress.status, dueDayKey: progress.dueDayKey, reviewStage: progress.reviewStage, currentIntervalDays: progress.currentIntervalDays, retryPending: progress.retryPending, stableSince: progress.stableSince, stableChecks: progress.stableChecks, phase: progress.phase, batchId: progress.batchId } };
}
export function markMastered(progress, now) {
  if (!progress || progress.engineVersion !== ENGINE_VERSION) return progress;
  return { ...progress, status: 'mastered', dueDayKey: null, retryPending: false, updatedAt: now, pausedFrom: { status: progress.status, dueDayKey: progress.dueDayKey, reviewStage: progress.reviewStage, currentIntervalDays: progress.currentIntervalDays, retryPending: progress.retryPending, stableSince: progress.stableSince, stableChecks: progress.stableChecks, phase: progress.phase, batchId: progress.batchId } };
}
export function resumeProgress(progress, now, settingsIn) {
  if (!progress || progress.engineVersion !== ENGINE_VERSION) return progress;
  const settings = normalizeSettings(settingsIn); const p = { ...progress, updatedAt: now };
  if (p.status === 'suspended') {
    const from = p.pausedFrom || {};
    if (from.status === 'learning') { p.status = 'learning'; p.phase = from.phase || 'choice'; p.batchId = from.batchId || null; return p; }
    if (['review', 'stable'].includes(from.status)) { p.status = from.status; p.dueDayKey = from.dueDayKey; p.reviewStage = from.reviewStage; p.currentIntervalDays = from.currentIntervalDays; p.retryPending = !!from.retryPending; p.stableSince = from.stableSince ?? null; p.stableChecks = from.stableChecks || 0; return p; }
    p.status = 'review'; p.reviewStage = 0; p.currentIntervalDays = settings.intervals[0]; p.dueDayKey = addDayKey(studyDayKey(now), settings.intervals[0]); return p;
  }
  if (p.status === 'mastered') { p.status = 'review'; p.dueDayKey = addDayKey(studyDayKey(now), settings.intervals[0]); p.reviewStage = 0; p.currentIntervalDays = settings.intervals[0]; return p; }
  return p;
}

// ---------- 四选一题目 ----------
export function nextQuestionKind(progress) { return ((progress && progress.choiceAttempts) || 0) % 2 === 0 ? 'formula2name' : 'name2formula'; }
export function buildChoiceQuestion(target, formulas, kind, rng = Math.random) {
  const all = (formulas || []).filter(f => f && f.id !== target.id && f.latex && f.title && f.quizEnabled !== false);
  const norm = s => String(s || '').replace(/\s+/g, '');
  const seen = new Set(kind === 'formula2name' ? [target.title] : [norm(target.latex)]);
  const pick = (list, n) => { const out = []; for (const f of shuffle(list, rng)) { if (out.length >= n) break; const key = kind === 'formula2name' ? f.title : norm(f.latex); if (!key || seen.has(key)) continue; seen.add(key); out.push(f); } return out; };
  const sameChapter = all.filter(f => f.subject === target.subject && f.chapter === target.chapter);
  const sameSubject = all.filter(f => f.subject === target.subject && f.chapter !== target.chapter);
  let distract = pick(sameChapter, 3);
  if (distract.length < 3) distract = distract.concat(pick(sameSubject, 3 - distract.length));
  if (distract.length < 3) distract = distract.concat(pick(all, 3 - distract.length));
  const items = [{ id: target.id, correct: true, formula: target }, ...distract.map(f => ({ id: f.id, correct: false, formula: f }))];
  const options = shuffle(items, rng).map(o => ({ id: o.id, correct: o.correct, text: kind === 'formula2name' ? o.formula.title : o.formula.latex, latex: kind === 'formula2name' ? null : o.formula.latex }));
  return { kind, targetId: target.id, promptTitle: target.title, promptLatex: target.latex, promptSubject: target.subject, promptChapter: target.chapter, options, correctId: target.id };
}
