// 核心间隔复习算法（纯函数、无 DOM/存储依赖，可在 Node 中直接单测）。
// 设计假设（见 README）：借「主动回忆 → 自评/核对 → 按表现调度」的机制，
// 不复制任何第三方 App 的未公开算法或参数。

export const APP_ID = 'formula-memory';
export const SCHEMA_VERSION = 1;

export const DEFAULT_SETTINGS = Object.freeze({
  dailyNewLimit: 15,          // 每日新学「变体」上限
  dailyReviewLimit: 60,       // 每日复习「变体」上限
  dailyMinutes: 20,           // 建议每日时长，用于进度提示
  shortDelayMin: 10,          // 学完后首次短测延迟（分钟）
  intervals: [1, 2, 4, 7, 15, 30, 60], // 短测通过后的天间隔
  stableMinDays: 60,          // 已稳定后的抽检下限（天）
  stableMaxDays: 90,          // 已稳定后的抽检上限（天）
  stableMinIntervalDays: 7,   // 「维度已稳定」认可的最小间隔
  comprehensiveCandidateDays: 30, // 默写达到该间隔仍独立正确 → 综合稳定候选
  requeueDelayMin: 0,         // 失败后当日队尾重现的延迟（毫秒级设为 0 即时入队）
  pauseNewWhenBacklog: true,  // 到期量超过每日复习上限时暂停新学
  reminderEnabled: false,
  reminderTime: '20:00',
  lastReminderDate: ''
});

export const GRADES = Object.freeze(['again', 'hard', 'good', 'easy', 'skip']);
export const GRADE_LABEL = Object.freeze({
  again: '没想起来', hard: '提示后想起', good: '独立想起', easy: '脱口而出', skip: '先跳过'
});
export const STATUS_LABEL = Object.freeze({
  new: '未学', learning: '学习中', relearning: '重学中', review: '复习中',
  stable: '已稳定', suspended: '已暂停', mastered: '已标熟'
});
export const TYPE_LABEL = Object.freeze({ recognize: '识别', write: '默写', condition: '条件判断' });
export const TYPE_DESCRIPTION = Object.freeze({
  recognize: '看公式，回忆它的名称与含义',
  write: '不看书，把公式完整写出来',
  condition: '说出公式成立的前提与符号约定'
});

export function clampInt(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

// 将用户设置与默认值合并并做范围校验，导入旧备份时也用它兜底。
export function normalizeSettings(input) {
  const s = input && typeof input === 'object' ? input : {};
  let intervals = Array.isArray(s.intervals) ? s.intervals.map(Number).filter(n => Number.isFinite(n) && n >= 1 && n <= 365).map(n => Math.round(n)) : [];
  if (intervals.length < 2) intervals = [...DEFAULT_SETTINGS.intervals];
  intervals = Array.from(new Set(intervals)).sort((a, b) => a - b).slice(0, 12);
  const stableMinDays = clampInt(s.stableMinDays, Math.max(30, intervals[intervals.length - 1]), 365, DEFAULT_SETTINGS.stableMinDays);
  const stableMaxDays = clampInt(s.stableMaxDays, stableMinDays, 365, Math.max(stableMinDays, DEFAULT_SETTINGS.stableMaxDays));
  return {
    dailyNewLimit: clampInt(s.dailyNewLimit, 0, 200, DEFAULT_SETTINGS.dailyNewLimit),
    dailyReviewLimit: clampInt(s.dailyReviewLimit, 0, 500, DEFAULT_SETTINGS.dailyReviewLimit),
    dailyMinutes: clampInt(s.dailyMinutes, 5, 240, DEFAULT_SETTINGS.dailyMinutes),
    shortDelayMin: clampInt(s.shortDelayMin, 1, 240, DEFAULT_SETTINGS.shortDelayMin),
    intervals,
    stableMinDays, stableMaxDays,
    stableMinIntervalDays: clampInt(s.stableMinIntervalDays, 1, 60, DEFAULT_SETTINGS.stableMinIntervalDays),
    comprehensiveCandidateDays: clampInt(s.comprehensiveCandidateDays, 1, 180, DEFAULT_SETTINGS.comprehensiveCandidateDays),
    requeueDelayMin: clampInt(s.requeueDelayMin, 0, 60, DEFAULT_SETTINGS.requeueDelayMin),
    pauseNewWhenBacklog: s.pauseNewWhenBacklog !== false,
    reminderEnabled: s.reminderEnabled === true,
    reminderTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.reminderTime || '')) ? String(s.reminderTime) : DEFAULT_SETTINGS.reminderTime,
    lastReminderDate: typeof s.lastReminderDate === 'string' ? s.lastReminderDate : ''
  };
}

export function variantId(formulaId, type) { return formulaId + '::' + type; }

export function makeCard(formula, type) {
  return { variantId: variantId(formula.id, type), formulaId: formula.id, type, order: Number.isFinite(formula.order) ? formula.order : 1e9 };
}

// 每个公式固定有「识别 + 默写」；高风险公式额外有「条件判断」变体。
export function variantsForFormula(formula) {
  const types = ['recognize', 'write'];
  if (formula && formula.highRisk) types.push('condition');
  return types.map(t => makeCard(formula, t));
}

export function isValidGrade(g) { return GRADES.includes(g); }
export function isIndependentGrade(g) { return g === 'good' || g === 'easy'; }

export function addLocalDays(now, days) {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

export function startOfDay(now) {
  const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime();
}
export function endOfDay(now) {
  const d = new Date(now); d.setHours(23, 59, 59, 999); return d.getTime();
}
export function dateKey(now) {
  const d = new Date(now); const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
export function formatInterval(ms) {
  const min = Math.round(ms / 60000);
  if (min < 60) return min + ' 分钟';
  const h = Math.round(min / 60);
  if (h < 24) return h + ' 小时';
  return Math.round(h / 24) + ' 天';
}

function randomInt(min, max, rng) {
  const r = Math.min(0.999999, Math.max(0, Number(rng()) || 0));
  return min + Math.floor(r * (max - min + 1));
}

function newState(card, now) {
  return {
    id: card.variantId, variantId: card.variantId, formulaId: card.formulaId, type: card.type,
    status: 'new', step: -1, due: null, intervalDays: 0,
    introducedAt: null, lastReview: null, lastGrade: null, updatedAt: now,
    reps: 0, lapses: 0, successCount: 0, streak: 0, history: [],
    stableSince: null, stableChecks: 0, pausedFrom: null
  };
}

function cloneState(s) {
  return { ...s, history: Array.isArray(s.history) ? s.history.map(h => ({ ...h })) : [], pausedFrom: s.pausedFrom ? { ...s.pausedFrom } : null };
}

function pushHistory(s, rec) {
  s.history = [...(Array.isArray(s.history) ? s.history : []), rec].slice(-40);
}

/**
 * 根据一次自评/客观核对结果推进某个变体的 SRS 状态。
 * @param {object|null} state 现有状态；null 表示新变体
 * @param {{variantId:string, formulaId:string, type:string}} card 变体卡片
 * @param {'again'|'hard'|'good'|'easy'|'skip'} rawGrade 评分（提示后答对必须传 hard）
 * @param {number} now 毫秒时间戳
 * @param {object} settingsIn 用户设置
 * @param {() => number} rng 随机源（仅用于已稳定后的 60–90 天抽检）
 */
export function gradeReview(state, card, rawGrade, now, settingsIn, rng = Math.random) {
  const settings = normalizeSettings(settingsIn);
  const base = state ? state : newState(card, now);
  if (!isValidGrade(rawGrade)) throw new Error('未知评分: ' + rawGrade);
  const prev = cloneState(base);
  if (rawGrade === 'skip') return prev; // 未作答：不改状态、不记对错
  if (prev.status === 'suspended' || prev.status === 'mastered') return prev; // 已离开日常队列

  const grade = rawGrade;
  const independent = isIndependentGrade(grade);
  const intervals = settings.intervals;
  const lastIdx = intervals.length - 1;
  const fromStatus = prev.status;
  const oldInterval = Number(prev.intervalDays) || 0;
  const oldStep = Number.isInteger(prev.step) ? prev.step : -1;
  const prior = Array.isArray(prev.history) && prev.history.length ? prev.history[prev.history.length - 1] : null;
  const wasNew = fromStatus === 'new';
  let lapsedNow = false;

  prev.lastReview = now;
  prev.updatedAt = now;
  prev.lastGrade = grade;
  prev.reps = (prev.reps || 0) + 1;
  prev.streak = independent ? (prev.streak || 0) + 1 : 0;
  if (independent) prev.successCount = (prev.successCount || 0) + 1;

  if (wasNew) {
    prev.introducedAt = now;
    if (independent) {
      // 第一次就能独立想起：10 分钟后做一次当日短测
      prev.status = 'learning'; prev.step = 0; prev.intervalDays = 0;
      prev.due = now + settings.shortDelayMin * 60000;
    } else {
      // 没想起/看答案/提示后想起：进入学习阶段，当日队尾重现
      prev.status = 'learning'; prev.step = -1; prev.intervalDays = 0;
      prev.due = now + settings.requeueDelayMin * 60000;
      if (grade === 'again') prev.lapses = (prev.lapses || 0) + 1;
    }
  } else if (fromStatus === 'learning' || fromStatus === 'relearning') {
    if (prev.step === 0) {
      // 正在等待/进行「学完当日短测」
      if (independent) {
        // 通过短测：进入 1 天档
        prev.status = 'review'; prev.step = 0;
        prev.intervalDays = intervals[0];
        prev.due = addLocalDays(now, intervals[0]);
      } else {
        // 短测失败：回炉，当日队尾重现，之后重新过短测
        prev.status = 'relearning'; prev.step = -1; prev.intervalDays = 0;
        prev.due = now + settings.requeueDelayMin * 60000;
        if (grade === 'again') prev.lapses = (prev.lapses || 0) + 1;
      }
    } else {
      // step === -1：尚未通过当次「习得」
      if (independent) {
        prev.status = 'learning'; prev.step = 0; prev.intervalDays = 0;
        prev.due = now + settings.shortDelayMin * 60000;
      } else {
        // 不升级；保持当日重学
        prev.status = fromStatus === 'relearning' ? 'relearning' : 'learning';
        prev.step = -1; prev.intervalDays = 0;
        prev.due = now + settings.requeueDelayMin * 60000;
        if (grade === 'again' && fromStatus === 'relearning') prev.lapses = (prev.lapses || 0) + 1;
      }
    }
  } else if (fromStatus === 'review') {
    if (grade === 'again') {
      // 回学习阶段：当日重学 → 短测 → 从 1 天档重新开始
      prev.status = 'relearning'; prev.step = -1; prev.intervalDays = 0;
      prev.due = now + settings.requeueDelayMin * 60000;
      prev.lapses = (prev.lapses || 0) + 1; lapsedNow = true;
    } else if (grade === 'hard') {
      // 不升级、回退一级
      const step = Math.max(0, Math.min(lastIdx, oldStep) - 1);
      prev.status = 'review'; prev.step = step; prev.intervalDays = intervals[step];
      prev.due = addLocalDays(now, intervals[step]);
    } else {
      // 独立正确/熟练：只升一级，不跳级
      const step = Math.min(lastIdx, Math.max(-1, oldStep) + 1);
      const currentOldInterval = Number.isFinite(oldInterval) && oldInterval > 0 ? oldInterval : (oldStep >= 0 ? intervals[oldStep] : 0);
      const twoIndependent = prior && isIndependentGrade(prior.grade)
        && Number(prior.intervalDays) >= settings.stableMinIntervalDays
        && currentOldInterval >= settings.stableMinIntervalDays;
      if (step === lastIdx && twoIndependent) {
        // 到达 60 天档且最近两轮均为至少 7 天间隔的独立正确 → 已稳定；之后 60–90 天抽检
        prev.status = 'stable'; prev.step = lastIdx;
        prev.stableSince = prev.stableSince || now;
        prev.stableChecks = prev.stableChecks || 0;
        prev.intervalDays = randomInt(settings.stableMinDays, settings.stableMaxDays, rng);
        prev.due = addLocalDays(now, prev.intervalDays);
      } else {
        prev.status = 'review'; prev.step = step; prev.intervalDays = intervals[step];
        prev.due = addLocalDays(now, intervals[step]);
      }
    }
  } else if (fromStatus === 'stable') {
    if (grade === 'again') {
      prev.status = 'relearning'; prev.step = -1; prev.intervalDays = 0;
      prev.due = now + settings.requeueDelayMin * 60000;
      prev.lapses = (prev.lapses || 0) + 1; lapsedNow = true;
    } else if (grade === 'hard') {
      const step = Math.max(0, lastIdx - 1);
      prev.status = 'review'; prev.step = step; prev.intervalDays = intervals[step];
      prev.due = addLocalDays(now, intervals[step]);
    } else {
      prev.status = 'stable'; prev.step = lastIdx;
      prev.stableChecks = (prev.stableChecks || 0) + 1;
      prev.intervalDays = randomInt(settings.stableMinDays, settings.stableMaxDays, rng);
      prev.due = addLocalDays(now, prev.intervalDays);
    }
  } else {
    // 未知/未来版本状态：保守地当作新卡重新开始
    prev.status = independent ? 'learning' : 'learning';
    prev.step = independent ? 0 : -1; prev.intervalDays = 0;
    prev.due = independent ? now + settings.shortDelayMin * 60000 : now;
  }

  if (prev.status === 'suspended' || prev.status === 'mastered') {
    prev.status = fromStatus; // 双保险
  }
  void lapsedNow;
  pushHistory(prev, {
    at: now, grade, independent, intervalDays: oldInterval, wasNew,
    fromStatus, toStatus: prev.status, step: prev.step, lapsed: lapsedNow
  });
  return prev;
}

// 仅取「下一次到期时间」的便捷包装，方便调用方和测试。
export function nextDue(state, card, grade, now, settingsIn, rng = Math.random) {
  return gradeReview(state, card, grade, now, settingsIn, rng).due;
}

// 是否处于「已稳定」状态：由算法在到达最高档且最近两轮独立正确后设置。
export function isVariantStable(state) {
  return !!state && (state.status === 'stable' || state.status === 'mastered');
}

// 维度稳定的保守判据：最近两次有评分的复习连续独立正确，且每次复习时面对的间隔都 ≥ 7 天。
export function isDimensionStable(state, settingsIn) {
  if (!state) return false;
  const settings = normalizeSettings(settingsIn);
  if (state.status === 'mastered') return true;
  const graded = (state.history || []).filter(h => h && h.grade !== 'skip');
  if (graded.length < 2) return false;
  const a = graded[graded.length - 2], b = graded[graded.length - 1];
  return isIndependentGrade(a.grade) && isIndependentGrade(b.grade)
    && Number(a.intervalDays) >= settings.stableMinIntervalDays
    && Number(b.intervalDays) >= settings.stableMinIntervalDays
    && Number(state.intervalDays) >= settings.stableMinIntervalDays
    && ['review', 'stable', 'mastered'].includes(state.status);
}

// 「综合稳定候选」：默写维度在 ≥30 天间隔的测验中仍独立正确（不是单一魔法总分）。
export function isComprehensiveCandidate(state, settingsIn) {
  if (!state || state.type !== 'write') return false;
  const settings = normalizeSettings(settingsIn);
  if (state.status === 'mastered') return true;
  const graded = (state.history || []).filter(h => h && h.grade !== 'skip');
  if (!graded.length) return false;
  const last = graded[graded.length - 1];
  return isIndependentGrade(last.grade)
    && Number(last.intervalDays) >= settings.comprehensiveCandidateDays
    && ['review', 'stable'].includes(state.status)
    && Number(state.intervalDays) >= settings.comprehensiveCandidateDays;
}

// 手动暂停：保留原调度位置，不进日常队列。
export function suspendState(state, now) {
  if (!state || state.status === 'suspended' || state.status === 'mastered') return state;
  return {
    ...cloneState(state), status: 'suspended', updatedAt: now,
    pausedFrom: { status: state.status, due: state.due, step: state.step, intervalDays: state.intervalDays, stableSince: state.stableSince ?? null }
  };
}

// 手动标熟：不进日常队列，也不计入算法认定的「已稳定」以外的数据；可在详情页恢复。
export function markMastered(state, now) {
  if (!state) return state;
  return {
    ...cloneState(state), status: 'mastered', updatedAt: now, due: null,
    pausedFrom: { status: state.status, due: state.due, step: state.step, intervalDays: state.intervalDays, stableSince: state.stableSince ?? null }
  };
}

export function resumeState(state, now, settingsIn) {
  if (!state) return state;
  const settings = normalizeSettings(settingsIn);
  const s = cloneState(state);
  if (s.status === 'suspended') {
    const p = s.pausedFrom;
    if (p && ['learning', 'relearning', 'review', 'stable'].includes(p.status)) {
      s.status = p.status; s.due = p.due; s.step = p.step; s.intervalDays = p.intervalDays;
      s.stableSince = p.stableSince ?? null;
    } else { s.status = 'review'; s.step = 0; s.intervalDays = settings.intervals[0]; s.due = addLocalDays(now, settings.intervals[0]); }
    s.pausedFrom = null; s.updatedAt = now; return s;
  }
  if (s.status === 'mastered') {
    const lastIdx = settings.intervals.length - 1;
    s.status = 'review'; s.step = lastIdx; s.intervalDays = settings.intervals[lastIdx];
    s.due = addLocalDays(now, s.intervalDays); s.pausedFrom = null; s.updatedAt = now; return s;
  }
  return s;
}

// 概览状态：是否已到期/正在等短测。
export function isDue(state, now) {
  return !!state && ['learning', 'relearning', 'review', 'stable'].includes(state.status)
    && state.due != null && state.due <= now;
}
export function isScheduled(state) {
  return !!state && ['learning', 'relearning', 'review', 'stable'].includes(state.status) && state.due != null;
}
