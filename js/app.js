// 拾式 · 公式记忆（v2 UI / 原生 ESM，无构建依赖）
import { esc, katexHtml, renderMath, renderRich, validateLatex, downloadText, uid, fmtDate, fmtDateTime, fmtShort, greeting, icon } from './utils.js';
import {
  APP_ID, SCHEMA_VERSION, ENGINE_VERSION, DEFAULT_SETTINGS, GRADES, GRADE_LABEL, STATUS_LABEL, QUESTION_LABEL, ERROR_TYPES, SELF_RATINGS, SELF_RATING_LABEL, normalizeSettings,
  addDayKey, dateKeyOf, studyDayKey, daysBetweenKeys, dueLabel, startBatch, newLearningProgress, selectNewCandidates, activeBatchFrom, batchCounts,
  recordChoiceOutcome, recordDictationWrong, recordDictationCorrect, nextQuestionKind, buildChoiceQuestion, buildReviewQueue, dueReviewSummary,
  reviewGrade, markAccelerate, clearRetry, suspendProgress, markMastered, resumeProgress, rawDueCount
} from './srs.js';
import { AUDIT_LABEL, ENRICH_LABEL, normalizeFormula, parseJsonImport, parseMarkdownImport, formulasToMarkdown, mergeFormulaLists } from './importer.js';
import * as db from './db.js';
import { SEED_FORMULAS, SEED_META } from '../src/data/seed.js';
import { computeStats, pct, subjectDailyCounts } from './stats.js';

const app = document.getElementById('app');
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const APP_VERSION = '2027-01-02.1';
const FEEDBACK_CATEGORIES = ['名称与公式不匹配', '等价位说明不清', '解释不够深入', '公式或符号有误', '界面与交互', '其他'];
let data = { formulas: [], states: {}, logs: [], mistakes: [], notes: {}, feedback: [], settings: normalizeSettings({}), seeded: null, activeBatch: null, activeBatches: {} };
let route = parseRoute();
let session = null;
let settingsDraft = null;
let importPreview = null;
let pendingReset = false;
let feedbackContext = null;
let toastTimer = null;
let refreshTimer = null;
let ui = { lib: { q: '', subject: '', chapter: '', tag: '', audit: '' }, mist: { status: 'open', subject: '' }, timer: null, timers: new Map(), swipe: null, updateAvailable: false, updateDismissed: false, sessionSearch: { open: false, q: '' } };
let swRegistration = null; let hadSWController = false; let manualUpdateRequested = false; let updateReloadTimer = null;
const SESSION_STORE_KEY = 'shiyi.active-session.v3';

function q(sel, root = document) { return root.querySelector(sel); }
function qa(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }
function fmtHM(ts) { const d = new Date(ts); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
function fmtSec(ms) { const s = Math.max(0, Math.round((ms || 0) / 1000)); if (s < 60) return s + ' 秒'; const m = Math.floor(s / 60); return m + ' 分 ' + (s % 60) + ' 秒'; }
function weekName(ts) { return WEEKDAYS[new Date(ts).getDay()]; }
function safeParseRoute() { try { return parseRoute(); } catch (e) { return { name: 'today', id: '', query: new URLSearchParams() }; } }
function parseRoute() {
  const raw = String(location.hash || '').replace(/^#\/?/, '');
  const parts = raw.split('?'); const segs = parts[0].split('/').filter(Boolean).map(decodeURIComponent);
  return { name: segs[0] || 'today', id: segs[1] || '', query: new URLSearchParams(parts[1] || '') };
}
function navigate(hash, opts = {}) {
  if (opts.replace) location.replace(hash); else location.hash = hash;
  if (location.hash === hash) { route = safeParseRoute(); render(); }
}
function findFormula(id) { return data.formulas.find(f => f.id === id) || null; }
function allSubjects() { return Array.from(new Set(data.formulas.map(f => f.subject).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'zh')); }
function chaptersOf(subject) { return Array.from(new Set(data.formulas.filter(f => !subject || f.subject === subject).map(f => f.chapter).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'zh', { numeric: true })); }
function tagsOf() { return Array.from(new Set(data.formulas.flatMap(f => f.tags || []).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'zh')); }
function progressOf(id) { const p = data.states[id]; return p && p.engineVersion === ENGINE_VERSION ? p : null; }
function scopeText(s) { const sub = s.planSubject || '全部学科'; const ch = s.planChapter || '全部章节'; return sub + ' · ' + ch; }
// 学科作用域：具体学科名；空串 '' 表示“全部学科”兼容汇总范围。
function planScopeKey(settings = data.settings) { return String((settings && settings.planSubject) || ''); }
function planPrefKey(subject) { return String(subject || '') || '__all__'; }
function currentBatch() { return activeBatchFrom((data.activeBatches || {})[planScopeKey()], data.states); }
function storedPlanPrefs(subject) { const s = data.settings, p = s && s.subjectPlans ? s.subjectPlans[planPrefKey(subject)] : null; return p || { planChapter: '', planOrder: 'sequential' }; }
function toast(msg, ms = 2400) { const el = q('#toast'); if (!el) return; el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), ms); }

// ================= 数据持久化 =================
async function persistState(p) { data.states[p.id] = p; await db.putOne('states', p); }
async function persistLog(entry) { data.logs.push(entry); await db.putOne('logs', entry); }
async function persistSettings(s) { data.settings = s; await db.setMeta('settings', s); }
function newLog(kind, formula, extra = {}) {
  const base = { id: uid('log'), at: Date.now(), engineVersion: ENGINE_VERSION, kind, formulaId: formula ? formula.id : null, formulaTitle: formula ? formula.title : '', subject: formula ? formula.subject : '', chapter: formula ? formula.chapter : '', elapsedMs: 0 };
  return Object.assign(base, extra);
}
function findMistakeForFormula(fid) { return data.mistakes.find(m => m.id === fid) || data.mistakes.find(m => m.formulaId === fid || String(m.id).indexOf(fid + '::') === 0) || null; }
async function upsertMistake(formula, context, details = {}) {
  if (!formula) return null; const now = Date.now(); let m = findMistakeForFormula(formula.id);
  if (m) {
    m.formulaId = formula.id; m.formulaTitle = formula.title; m.subject = formula.subject; m.chapter = formula.chapter;
    m.count = (m.count || 1) + 1; m.lastAt = now; m.resolved = false; m.resolvedAt = null;
    m.errorTypes = Array.isArray(m.errorTypes) ? m.errorTypes : [];
    m.contexts = Array.isArray(m.contexts) ? m.contexts : [];
  } else {
    m = { id: formula.id, formulaId: formula.id, formulaTitle: formula.title, subject: formula.subject, chapter: formula.chapter, errorTypes: [], note: '', count: 1, createdAt: now, lastAt: now, resolved: false, resolvedAt: null, contexts: [] };
    data.mistakes.unshift(m);
  }
  const tag = context + (details.questionKind ? ':' + details.questionKind : '') + (details.grade ? ':' + details.grade : '');
  if (!m.contexts.includes(tag)) m.contexts.unshift(tag);
  if (details.errorTypes && Array.isArray(details.errorTypes)) for (const t of details.errorTypes) if (!m.errorTypes.includes(t)) m.errorTypes.push(t);
  await db.putOne('mistakes', m);
  return m;
}

function persistSessionSnapshot() {
  try {
    if (session && !session.completed) sessionStorage.setItem(SESSION_STORE_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(SESSION_STORE_KEY);
  } catch (e) { /* 私密模式或存储受限时仅保留内存态 */ }
}
function restoreSessionSnapshot() {
  try {
    const raw = sessionStorage.getItem(SESSION_STORE_KEY); if (!raw) return;
    const s = JSON.parse(raw); if (!s || !['learn', 'review'].includes(s.kind) || !Array.isArray(s.queue)) return;
    if (s.kind === 'learn') {
      if (s.scope != null && s.scope !== planScopeKey()) return;
      const batch = activeBatchFrom((data.activeBatches || {})[planScopeKey()], data.states); if (!batch || batch.id !== s.batchId) return;
      if (s.queue.some(x => !findFormula(x))) return;
      session = s;
      if (session.mode === 'choice' && session.queue.length && !session.pending && !session.question) prepareChoiceQuestion();
      if (!Array.isArray(session.undoStack)) session.undoStack = [];
    } else {
      if (s.scope != null && s.scope !== planScopeKey()) return;
      if (!['review-choice', 'review-dictation'].includes(s.mode)) return;
      if (s.queue.some(x => typeof x !== 'string' || !findFormula(x))) return;
      if (!Array.isArray(s.roundFormulaIds) || s.roundFormulaIds.some(x => !findFormula(x))) return;
      session = s;
      if (!session.reviewMistakes || typeof session.reviewMistakes !== 'object') session.reviewMistakes = {};
      if (session.mode === 'review-choice' && session.queue.length && !session.pending && !session.question) prepareReviewChoiceQuestion();
    }
    if (typeof session.stats !== 'object' || !session.stats) session.stats = newSessionStats();
    if (session.stats.choiceReveals == null) session.stats.choiceReveals = 0;
    if (session.stats.choiceRemembered == null) session.stats.choiceRemembered = 0;
    if (session.stats.reviewChoiceCorrect == null) session.stats.reviewChoiceCorrect = 0;
    if (session.stats.reviewDictationWrong == null) session.stats.reviewDictationWrong = 0;
    if (!ui.sessionSearch) ui.sessionSearch = { open: false, q: '' };
  } catch (e) { session = null; }
}

async function reloadAll() {
  data = await db.loadAll();
  data.settings = normalizeSettings(data.settings);
  data.notes = data.notes || {}; data.feedback = data.feedback || []; data.mistakes = data.mistakes || [];
  // v1 变体状态迁移（保留旧状态、旧日志、旧错题、设置）。
  const migrated = db.legacyStatesToV2(data.states, data.formulas, Date.now());
  const fresh = migrated.filter(p => !progressOf(p.id));
  if (fresh.length) { await db.putMany('states', fresh); for (const p of fresh) data.states[p.id] = p; }
  // 按学科整理未完成的新学轮次；旧版单份 activeBatch 已由 db.loadAll 迁移进 activeBatches。
  data.activeBatches = data.activeBatches && typeof data.activeBatches === 'object' && !Array.isArray(data.activeBatches) ? data.activeBatches : {};
  const hadLegacy = !!data.activeBatch; let pruned = false; const cleanBatches = {};
  for (const [key, batch] of Object.entries(data.activeBatches)) { const active = activeBatchFrom(batch, data.states); if (active) cleanBatches[key] = active; else pruned = true; }
  if (hadLegacy || pruned) { await db.saveActiveBatches(cleanBatches); if (hadLegacy) await db.saveActiveBatch(null); }
  data.activeBatches = cleanBatches; data.activeBatch = null;
}

async function init() {
  try {
    await db.ensureSeed(SEED_FORMULAS, SEED_META, normalizeSettings({}));
    await reloadAll();
    restoreSessionSnapshot();
    bindGlobalEvents();
    window.addEventListener('hashchange', () => { route = safeParseRoute(); render(); window.scrollTo(0, 0); });
    render();
    // 每分钟刷新一次「今日计划/提醒横幅」；学习进行中不打断。
    refreshTimer = setInterval(() => {
      if (route.name === 'today' && !session && !document.hidden) render();
      checkReminder().catch(() => {});
    }, 60000);
    await checkReminder().catch(() => {});
  } catch (e) {
    console.error(e);
    app.innerHTML = '<div class="fatal"><h2>无法打开本地数据</h2><p>' + esc(String(e && e.message || e)) + '</p><p>请确认浏览器允许本地存储（IndexedDB），并关闭其他占用中的标签页后重试。</p></div>';
  }
}

// ================= 通用 UI =================
function statusBadge(f) {
  const cls = f.auditStatus === 'checked' ? 'ok' : f.auditStatus === 'draft' ? 'muted' : 'warn';
  return '<span class="badge ' + cls + '">' + esc(AUDIT_LABEL[f.auditStatus] || '待复核') + '</span>';
}
function enrichBadge(f) { const lvl = f.enrichmentLevel || 'pending'; return '<span class="badge ghost">' + esc(ENRICH_LABEL[lvl] || '基础条目') + '</span>'; }
function subjectBadge(f) { return '<span class="badge violet">' + esc(f.subject || '未分类') + '</span>'; }
function brandTopbar() {
  return '<header class="topbar">' +
    '<div class="topbar-left brand"><div class="brand-mark" aria-hidden="true">∫</div><div><div class="brand-name">拾式</div><div class="brand-sub">公式记忆 · 自用版</div></div></div>' +
    '<button class="icon-btn" data-action="nav" data-route="library" data-focus-search="1" aria-label="搜索公式">' + icon('search', 21) + '</button>' +
    '</header>';
}
function subTopbar(title, eyebrow, backAction = 'go-back') {
  return '<header class="topbar">' +
    '<button class="icon-btn" data-action="' + backAction + '" aria-label="返回">' + icon('left', 22) + '</button>' +
    '<div class="topbar-title"><span class="eyebrow">' + esc(eyebrow || '拾式') + '</span><h1>' + esc(title) + '</h1></div>' +
    '<span class="topbar-spacer"></span></header>';
}
function bottomNav(active) {
  const items = [['today', '今日', 'today'], ['content', '内容', 'book'], ['me', '我的', 'stats']];
  return '<nav class="bottom-nav" aria-label="主导航">' + items.map(it => '<button class="nav-btn ' + (active === it[0] ? 'active' : '') + '" data-action="nav" data-route="' + it[0] + '">' + icon(it[2], 22) + '<span>' + it[1] + '</span></button>').join('') + '</nav>';
}
function pageFrame(inner, opt = {}) {
  const hasNav = !!opt.nav;
  const top = opt.topbar || subTopbar(opt.title || '', opt.eyebrow || '', opt.backAction || 'go-back');
  return '<div class="shell ' + (hasNav ? 'has-bottom-nav' : '') + '">' + top + '<main id="main" class="page ' + (opt.pageClass || '') + '">' + inner + '</main>' + (hasNav ? bottomNav(opt.nav) : '') + '</div>';
}
function emptyState(title, desc, actionHtml = '') {
  return '<div class="empty"><div class="empty-mark">∅</div><h3>' + esc(title) + '</h3><p>' + esc(desc) + '</p>' + (actionHtml || '') + '</div>';
}
function btnHtml(text, action, cls = '', attrs = '') { return '<button class="btn ' + cls + '" data-action="' + action + '" ' + attrs + '>' + text + '</button>'; }
function noteTextFor(id) { return data.notes[id] && data.notes[id].content ? data.notes[id].content : ''; }
function notePreviewHtml(text) {
  const raw = String(text || '').trim();
  if (!raw) return '<p class="note-preview-empty">写下笔记后，这里会用公式排版显示预览。</p>';
  return renderRich(raw);
}
function refreshNotePreviews(id, text) {
  qa('[data-note-preview]').forEach(el => { if (el.dataset.notePreview === id) el.innerHTML = notePreviewHtml(text); });
}
function progressSummary(p) {
  if (!p) return '<span class="muted">尚未开始</span>';
  if (p.status === 'learning') return p.choicePassed ? '<span class="mini-dot amber"></span>等待默写' : '<span class="mini-dot"></span>四选一 ' + (p.streak || 0) + '/4 连对';
  if (p.status === 'stable') return '<span class="mini-dot green"></span>已稳定';
  if (p.status === 'mastered') return '<span class="mini-dot green"></span>已标熟';
  if (p.status === 'suspended') return '<span class="mini-dot gray"></span>已暂停';
  return '<span class="mini-dot blue"></span>' + esc(dueLabel(p.dueDayKey, Date.now()));
}

// ================= 路由渲染 =================
function render() {
  route = safeParseRoute();
  document.body.classList.remove('in-session', 'detail-open');
  if (route.name !== 'settings') { settingsDraft = null; importPreview = null; pendingReset = false; }
  let html = '';
  if (route.name === 'today' && session) { html = renderSession(); document.body.classList.add('in-session'); if (isSessionDetailOpen(session)) document.body.classList.add('detail-open'); }
  else if (route.name === 'today') html = renderToday();
  else if (route.name === 'content') html = renderContent();
  else if (route.name === 'me') html = renderMe();
  else if (route.name === 'library') html = renderLibrary();
  else if (route.name === 'formula') html = renderFormula(route.id);
  else if (route.name === 'editor') html = renderEditor(route.id);
  else if (route.name === 'note') html = renderNote(route.id);
  else if (route.name === 'notes') html = renderNotes();
  else if (route.name === 'mistakes') html = renderMistakes();
  else if (route.name === 'stats') html = renderStats();
  else if (route.name === 'feedback') html = renderFeedback();
  else if (route.name === 'settings') html = renderSettings();
  else html = pageFrame(emptyState('找不到这个页面', '返回今日学习继续。', btnHtml('回到今日', 'nav', 'primary', 'data-route="today"')), { title: '拾式', eyebrow: 'NOT FOUND', nav: 'today' });
  app.innerHTML = html + updateBannerHtml();
  // 宽公式容器：不把居中溢出推到负坐标；提示可横向滑动，并让键盘焦点可滚动。
  qa('.prompt-math,.q-option-math,.math-hero,.equiv-math,.fc-math,.mc-math,.latex-preview').forEach(el => {
    if (el.scrollWidth > el.clientWidth + 2) {
      el.classList.add('is-scrollable'); el.setAttribute('tabindex', '0');
      el.setAttribute('aria-label', '公式较宽，可左右滑动查看完整内容');
    }
  });
  if (route.name === 'library' && route.query.get('focus') === '1') { const input = q('#libSearch'); if (input) { input.focus(); } }
  persistSessionSnapshot();
}

// ================= 今日 =================
function reminderBanner(now, remaining) {
  const s = data.settings; if (!s.reminderEnabled || remaining <= 0) return '';
  if (fmtHM(now) < s.reminderTime) return '';
  return '<div class="reminder-banner" role="status">' + icon('bell', 18) + '<div><strong>学习提醒</strong><span>已到 ' + esc(s.reminderTime) + '，今天还有任务没完成。</span></div></div>';
}
function subjectSwitchHtml(scoped) {
  const s = data.settings; const current = s.planSubject || '';
  const items = [{ value: '', label: '全部学科' }].concat(allSubjects().map(x => ({ value: x, label: x })));
  const note = current || '全部学科';
  return '<section class="subject-switch" aria-label="切换学科">' +
    '<div class="subject-switch-head"><span class="eyebrow">SUBJECT</span><span class="subject-switch-hint">各科新学轮次与每日额度独立保存，切换不会清空进度</span></div>' +
    '<div class="subject-chips">' + items.map(o => '<button type="button" class="subject-chip' + (o.value === current ? ' active' : '') + '" data-action="switch-subject" data-subject="' + esc(o.value) + '" aria-pressed="' + (o.value === current ? 'true' : 'false') + '">' + esc(o.label) + '</button>').join('') + '</div>' +
    '<div class="subject-switch-note">当前：' + esc(note) + ' · 今日新学 ' + scoped.learnedToday + ' / ' + (s.dailyNewLimit > 0 ? s.dailyNewLimit : '不限') + ' · 已复习 ' + scoped.reviewedToday + ' / ' + (s.dailyReviewLimit > 0 ? s.dailyReviewLimit : '不限') + '</div></section>';
}
async function switchSubject(subject) {
  if (session) { toast('请先退出本轮学习，再切换学科'); return; }
  const nextSubject = String(subject || ''); const cur = data.settings;
  if ((cur.planSubject || '') === nextSubject) return;
  const prefs = { ...(cur.subjectPlans || {}) };
  prefs[planPrefKey(cur.planSubject)] = { planChapter: cur.planChapter, planOrder: cur.planOrder };
  const stored = prefs[planPrefKey(nextSubject)] || { planChapter: '', planOrder: 'sequential' };
  const validChapter = chaptersOf(nextSubject).includes(stored.planChapter) ? stored.planChapter : '';
  const next = normalizeSettings({ ...cur, planSubject: nextSubject, planChapter: validChapter, planOrder: stored.planOrder === 'random' ? 'random' : 'sequential', subjectPlans: prefs });
  await persistSettings(next);
  ui.sessionSearch = { open: false, q: '' };
  if (route.name === 'today') render();
  toast('已切换到 ' + (nextSubject || '全部学科') + '，各科进度分别保留');
}
function renderToday() {
  const now = Date.now(); const s = data.settings;
  const stats = computeStats(data, now);
  const scoped = subjectDailyCounts(data, now, s.planSubject);
  const batch = currentBatch();
  const counts = batch ? batchCounts(batch, data.states) : null;
  const batchRemaining = counts ? counts.choicePending.length + counts.dictationPending.length : 0;
  const selection = batch ? { candidates: [], paused: false, reason: '' } : selectNewCandidates(data.formulas, data.states, now, s);
  const newRemaining = batch ? batchRemaining : selection.candidates.length;
  const reviewQueueAll = buildReviewQueue(data.formulas, data.states, now, s);
  const allowance = s.dailyReviewLimit > 0 ? Math.max(0, s.dailyReviewLimit - scoped.reviewedToday) : Infinity;
  const reviewQueue = allowance === Infinity ? reviewQueueAll : reviewQueueAll.slice(0, allowance);
  const reviewRemaining = reviewQueue.length;
  const summary = dueReviewSummary(data.states, data.formulas, now, s);
  const totalRemaining = newRemaining + reviewRemaining;
  let learnHint = '';
  if (batch) learnHint = counts.dictationPending.length > 0 && counts.choicePending.length === 0 ? '四选一已通过，本轮默写待完成' : '继续本轮：四选一 ' + counts.choicePending.length + ' 条待过';
  else if (selection.paused) learnHint = selection.reason;
  else if (newRemaining > 0) learnHint = '四选一 4 连对，再进入手写默写';
  else learnHint = selection.reason || '今日新学已完成';
  let reviewHint = '';
  if (reviewRemaining > 0) reviewHint = summary.retry > 0 ? '含 ' + summary.retry + ' 条错题再默' : '看名称 / 用途回忆，再核对';
  else if (allowance === 0 && summary.total > 0) reviewHint = '该学科今日复习额度已用完，剩余到期顺延';
  else if (summary.due + summary.retry > 0) reviewHint = '已超过每日复习上限，先完成今天这批';
  else reviewHint = '今天没有到期复习';
  const heroLine = totalRemaining > 0 ? '把记住的留下，把没记住的交给间隔。' : '今天的任务已经清空。';
  const newFoot = batch ? '本轮 ' + counts.choicePending.length + ' 条待四选一 / ' + counts.dictationPending.length + ' 条待默写' : '今日已学 ' + scoped.learnedToday + ' / ' + s.dailyNewLimit + ' 条';
  const inner = '<div class="home">' +
    '<section class="hero">' +
      '<div class="hero-date">' + fmtDate(now) + ' · ' + weekName(now) + '</div>' +
      '<h1 class="hero-greeting">' + greeting(new Date(now)) + '。<br>今天也记住几条公式。</h1>' +
      '<p class="hero-sub">' + heroLine + '</p>' +
      '<div class="hero-chips"><span class="hero-chip">' + icon('today', 15) + '连续 ' + stats.streakDays + ' 天</span><span class="hero-chip">' + icon('clock', 15) + '今日 ' + Math.round(stats.today.minutes) + ' 分钟</span><span class="hero-chip">' + icon('check', 15) + '已答 ' + stats.today.count + ' 次</span></div>' +
    '</section>' +
    subjectSwitchHtml(scoped) +
    reminderBanner(now, totalRemaining) +
    '<section class="daily-cards" aria-label="今日任务">' +
      '<button class="daily-card learn" data-action="start-learn" ' + (newRemaining === 0 ? 'disabled' : '') + '>' +
        '<div class="dc-top"><span class="dc-en">Learn</span><span class="dc-label">' + (batch ? '继续新学' : (newRemaining === 0 ? '已完成' : '开始新学')) + '</span></div>' +
        '<div class="dc-count">' + newRemaining + '</div>' +
        '<div class="dc-hint">' + esc(learnHint) + '</div>' +
        '<div class="dc-foot"><span>' + esc(newFoot) + '</span><span class="dc-arrow">' + icon('arrowRight', 18) + '</span></div>' +
      '</button>' +
      '<button class="daily-card review" data-action="start-review" ' + (reviewRemaining === 0 ? 'disabled' : '') + '>' +
        '<div class="dc-top"><span class="dc-en">Review</span><span class="dc-label">' + (reviewRemaining === 0 ? '暂无到期' : '开始复习') + '</span></div>' +
        '<div class="dc-count">' + reviewRemaining + '</div>' +
        '<div class="dc-hint">' + esc(reviewHint) + '</div>' +
        '<div class="dc-foot"><span>已复习 ' + scoped.reviewedToday + ' 条 · 每日上限 ' + s.dailyReviewLimit + ' 条</span><span class="dc-arrow">' + icon('arrowRight', 18) + '</span></div>' +
      '</button>' +
    '</section>' +
    '<div class="home-plan"><div class="home-plan-text"><span class="eyebrow">MY PLAN</span><span>' + esc(scopeText(s)) + ' · ' + (s.planOrder === 'random' ? '随机顺序' : '按章节顺序') + '</span></div><button class="link-btn" data-action="nav" data-route="settings">调整计划</button></div>' +
    '<div class="home-foot-note">所有记录只保存在这台设备上。手机用浏览器「安装应用」后可离线学习。</div>' +
    '<div class="home-version"><span>拾式版本 ' + esc(APP_VERSION) + '</span><span>题库 ' + esc(SEED_META.seedVersion || '—') + '</span><button type="button" class="link-btn" data-action="check-update">检查更新</button></div>' +
  '</div>';
  return pageFrame(inner, { topbar: brandTopbar(), nav: 'today', pageClass: 'page-home' });
}
// ================= 内容 =================
function rowLink(action, routeName, id, iconName, label, meta, tone = '') {
  return '<button class="row-link" data-action="' + action + '" data-route="' + routeName + '" data-id="' + esc(id || '') + '">' +
    '<span class="row-icon ' + tone + '">' + icon(iconName, 19) + '</span><span class="row-main"><span class="row-label">' + esc(label) + '</span><span class="row-meta">' + esc(meta || '') + '</span></span><span class="row-chev">' + icon('right', 18) + '</span></button>';
}
function renderContent() {
  const stats = computeStats(data, Date.now());
  const pending = data.formulas.filter(f => f.auditStatus !== 'checked').length;
  const openMistakes = data.mistakes.filter(m => !m.resolved).length;
  const noteCount = Object.values(data.notes).filter(n => n && n.content && n.content.trim()).length;
  const inner = '<div class="page-head"><span class="eyebrow">MY CONTENT</span><h2>我的内容</h2><p class="muted">公式库、错题、笔记和反馈，都收在这里。</p></div>' +
    '<div class="quick-grid">' +
      '<button class="quick-card" data-action="nav" data-route="library"><span class="qc-icon green">' + icon('book', 22) + '</span><span class="qc-label">公式库</span><span class="qc-count">' + data.formulas.length + '<small> 条</small></span><span class="qc-sub">' + (pending > 0 ? pending + ' 条待复核' : '全部已核对资料') + '</span></button>' +
      '<button class="quick-card" data-action="nav" data-route="mistakes"><span class="qc-icon amber">' + icon('flag', 22) + '</span><span class="qc-label">错题本</span><span class="qc-count">' + openMistakes + '<small> 条待巩固</small></span><span class="qc-sub">共记录 ' + data.mistakes.length + ' 条</span></button>' +
    '</div>' +
    '<div class="group-card"><div class="group-title">学习内容</div>' +
      rowLink('nav', 'library', '', 'layers', '在学与已学公式', '已开始 ' + stats.totals.started + ' / ' + stats.totals.formulas + ' · 已稳定 ' + stats.totals.stable + ' · 已标熟 ' + stats.totals.mastered, 'green') +
      rowLink('nav', 'notes', '', 'edit', '我的笔记', noteCount > 0 ? noteCount + ' 条笔记 · 学习中可随时记录' : '还没有笔记，在公式详情或学习时添加', 'blue') +
      rowLink('nav', 'feedback', '', 'message', '反馈与报错记录', data.feedback.length > 0 ? data.feedback.length + ' 条已保存' : '发现名称不符、解释不清，随时告诉我', 'amber') +
    '</div>' +
    '<div class="group-card"><div class="group-title">整理与补充</div>' +
      rowLink('open-library-pending', 'library', '', 'target', '待复核公式', pending > 0 ? pending + ' 条需要逐条对照教材或讲义' : '没有待复核公式', 'violet') +
      rowLink('open-editor', 'editor', '', 'plus', '新增公式', '自己录入或批量导入 JSON / Markdown', 'green') +
      rowLink('nav', 'settings', '', 'upload', '导入导出与备份', '只导出公式可安全更新手机内容', 'gray') +
    '</div>' +
    '<div class="note-line">' + icon('lock', 15) + '内容与记录只保存在本机。换设备前请在「我的 → 数据与备份」导出完整备份。</div>';
  return pageFrame(inner, { topbar: brandTopbar(), nav: 'content', pageClass: 'page-content' });
}

// ================= 我的 =================
function renderMe() {
  const now = Date.now(); const s = data.settings; const stats = computeStats(data, now); const scoped = subjectDailyCounts(data, now, s.planSubject);
  const inner = '<div class="page-head"><span class="eyebrow">MY SPACE</span><h2>我的</h2><p class="muted">看计划、看学情，也管理这台设备上的数据。</p></div>' +
    '<div class="group-card plan-card"><div class="group-title">我的计划 <button class="link-btn" data-action="nav" data-route="settings">调整计划</button></div>' +
      '<div class="plan-scope">' + esc(scopeText(s)) + '</div>' +
      '<div class="plan-pills"><span>每日新学 <b>' + s.dailyNewLimit + '</b> 条</span><span>每日复习 <b>' + s.dailyReviewLimit + '</b> 条</span><span>' + (s.planOrder === 'random' ? '随机顺序' : '按章节顺序') + '</span></div>' +
      '<div class="bar"><i style="width:' + Math.min(100, s.dailyNewLimit > 0 ? Math.round((scoped.learnedToday / s.dailyNewLimit) * 100) : 100) + '%"></i></div>' +
      '<div class="plan-progress">当前学科今日已学 ' + scoped.learnedToday + ' / ' + s.dailyNewLimit + ' 条 · 已复习 ' + scoped.reviewedToday + ' 条</div>' +
    '</div>' +
    '<div class="mini-stat-grid">' +
      '<button class="mini-stat" data-action="nav" data-route="stats"><span class="ms-label">今日作答</span><span class="ms-num">' + stats.today.count + '<small> 次</small></span><span class="ms-sub">' + Math.round(stats.today.minutes) + ' 分钟</span></button>' +
      '<button class="mini-stat" data-action="nav" data-route="stats"><span class="ms-label">连续学习</span><span class="ms-num">' + stats.streakDays + '<small> 天</small></span><span class="ms-sub">累计 ' + stats.learningDays + ' 天</span></button>' +
      '<button class="mini-stat" data-action="nav" data-route="stats"><span class="ms-label">已稳定</span><span class="ms-num">' + stats.totals.stable + '<small> 条</small></span><span class="ms-sub">标熟 ' + stats.totals.mastered + ' 条</span></button>' +
      '<button class="mini-stat" data-action="nav" data-route="stats"><span class="ms-label">近 7 天默写错误率</span><span class="ms-num">' + (stats.d7.dictationWrongRate == null ? '—' : stats.d7.dictationWrongRate + '<small>%</small>') + '</span><span class="ms-sub">作答 ' + stats.d7.dictation.attempts + ' 次</span></button>' +
    '</div>' +
    '<div class="group-card">' +
      rowLink('nav', 'stats', '', 'stats', '学情统计', '四选一正确率 · 默写错误率 · 到期完成率 · 薄弱章节', 'green') +
      rowLink('nav', 'settings', '', 'bell', '提醒与复习计划', s.reminderEnabled ? '每日 ' + s.reminderTime + ' 站内提醒' : '提醒未开启', 'amber') +
      rowLink('nav', 'settings', '', 'database', '数据与备份', '完整备份、只导出公式、恢复与重置', 'gray') +
      rowLink('nav', 'feedback', '', 'message', '反馈与报错', data.feedback.length > 0 ? data.feedback.length + ' 条记录' : '帮助改进公式与解释', 'violet') +
    '</div>' +
    '<div class="note-line">' + icon('info', 15) + '拾式为个人自用学习工具，不替代教材、老师或考试的标准答案。</div>';
  return pageFrame(inner, { topbar: brandTopbar(), nav: 'me', pageClass: 'page-me' });
}

// ================= 公式库与搜索 =================
function matchesQuery(f, query) {
  const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  const hay = [f.title, f.subject, f.course, f.chapter, f.section, (f.tags || []).join(' '), (f.aliases || []).join(' '), f.latex, (f.acceptedLatex || []).join(' '), f.symbols, f.conditions, f.intuition, f.memoryTip].join(' ').toLowerCase();
  return tokens.every(t => hay.includes(t));
}
function filteredLibrary() {
  const lib = ui.lib; const subject = lib.subject;
  const chap = lib.chapter; const tag = lib.tag; const audit = lib.audit;
  return data.formulas.filter(f => matchesQuery(f, lib.q) && (!subject || f.subject === subject) && (!chap || f.chapter === chap) && (!tag || (f.tags || []).includes(tag)) && (!audit || (audit === 'pending' ? f.auditStatus !== 'checked' : f.auditStatus === audit)));
}
function libraryResultHtml() {
  const list = filteredLibrary();
  let html = '<div class="result-head"><span>找到 <b>' + list.length + '</b> 条公式</span>' + (ui.lib.q ? '<button class="link-btn" data-action="clear-search">清空搜索</button>' : '') + '</div>';
  if (!list.length) return html + emptyState('没有找到匹配的公式', '试试更短的关键词，或放宽学科、章节和状态筛选。', btnHtml('清除全部筛选', 'clear-lib-filters', 'ghost'));
  html += '<div class="formula-list">' + list.map(f => {
    const p = progressOf(f.id);
    return '<button class="formula-card" data-action="open-formula" data-id="' + esc(f.id) + '">' +
      '<div class="fc-head"><span class="fc-meta">' + esc(f.subject) + (f.chapter ? ' · ' + esc(f.chapter) : '') + '</span>' + statusBadge(f) + aiReviewBadge(f) + '</div>' +
      '<div class="fc-title">' + renderRich(f.title) + '</div>' +
      '<div class="fc-math">' + renderMath(f.latex) + '</div>' +
      '<div class="fc-bottom"><span class="fc-progress">' + progressSummary(p) + '</span><span class="fc-open">' + (p && p.engineVersion === ENGINE_VERSION && p.status !== 'learning' ? '查看 · 可复习' : '查看详情') + ' ' + icon('right', 15) + '</span></div>' +
    '</button>';
  }).join('') + '</div>';
  return html;
}
function updateLibraryResults() { const box = q('#libResults'); if (box) box.innerHTML = libraryResultHtml(); else { const box2 = q('#libSearch'); if (box2) render(); } }
function renderLibrary() {
  const lib = ui.lib; const subjects = allSubjects(); const chapters = chaptersOf(lib.subject); const tags = tagsOf();
  const chapterOptions = '<option value="">全部章节</option>' + chapters.map(c => '<option value="' + esc(c) + '" ' + (lib.chapter === c ? 'selected' : '') + '>' + esc(c) + '</option>').join('');
  const subjectOptions = '<option value="">全部学科</option>' + subjects.map(s => '<option value="' + esc(s) + '" ' + (lib.subject === s ? 'selected' : '') + '>' + esc(s) + '</option>').join('');
  const tagOptions = '<option value="">全部标签</option>' + tags.map(t => '<option value="' + esc(t) + '" ' + (lib.tag === t ? 'selected' : '') + '>' + esc(t) + '</option>').join('');
  const auditOptions = [['', '全部状态'], ['checked', '已核对资料'], ['pending', '待复核'], ['draft', '草稿']].map(o => '<option value="' + o[0] + '" ' + (lib.audit === o[0] ? 'selected' : '') + '>' + o[1] + '</option>').join('');
  const inner = '<div class="page-head"><span class="eyebrow">FORMULA LIBRARY</span><h2>公式库</h2><p class="muted">按名称、别名、标签或 LaTeX 片段查找；每条公式都能看到来源与审核状态。</p></div>' +
    '<div class="lib-actions">' + btnHtml(icon('plus', 17) + ' 新增公式', 'open-editor', 'primary small') + btnHtml(icon('download', 17) + ' 导出 Markdown', 'export-formulas-md', 'ghost small') + '</div>' +
    '<div class="panel lib-filter">' +
      '<label class="search-box">' + icon('search', 19) + '<input id="libSearch" type="search" value="' + esc(lib.q) + '" placeholder="搜索名称、别名、LaTeX、符号、标签或情境" autocomplete="off" aria-label="搜索公式"><button type="button" class="search-clear" data-action="clear-search" aria-label="清空搜索">×</button></label>' +
      '<div class="filter-grid">' +
        '<select id="libSubject" aria-label="学科">' + subjectOptions + '</select>' +
        '<select id="libChapter" aria-label="章节">' + chapterOptions + '</select>' +
        '<select id="libTag" aria-label="标签">' + tagOptions + '</select>' +
        '<select id="libAudit" aria-label="审核状态">' + auditOptions + '</select>' +
      '</div>' +
      '<div class="filter-hint">' + icon('lightbulb', 14) + '支持多个关键词（空格分开）；LaTeX 可直接输入 \\omega、\\frac 等片段。搜“简谐”“电容”“德摩根”试试。</div>' +
    '</div>' +
    '<div id="libResults">' + libraryResultHtml() + '</div>';
  return pageFrame(inner, { title: '公式库', eyebrow: 'FORMULA LIBRARY', nav: 'content', pageClass: 'page-library' });
}

// ================= 公式详情 =================
function progressDetailHtml(f, p) {
  if (!p) return '<div class="progress-row"><span class="badge muted">尚未开始</span><span class="muted">学完后会进入次日复习。</span></div>';
  const status = STATUS_LABEL[p.status] || p.status;
  let detail = '';
  if (p.status === 'learning') detail = '四选一 ' + (p.streak || 0) + '/4 连对 · ' + (p.choicePassed ? '等待本轮默写' : '尚未通过四选一') + ' · 四选一已答 ' + (p.choiceAttempts || 0) + ' 次（正确 ' + (p.choiceCorrect || 0) + '）';
  else detail = '阶段 ' + ((p.reviewStage || 0) + 1) + '/' + data.settings.intervals.length + ' · 当前间隔 ' + (p.currentIntervalDays || 0) + ' 天 · ' + (p.retryPending ? '还有一次当轮重默未完成' : dueLabel(p.dueDayKey, Date.now())) + ' · 累计复习 ' + (p.reviewCount || 0) + ' 次' + (p.lapseCount ? ' · 记错 ' + p.lapseCount + ' 次' : '');
  return '<div class="progress-row"><span class="badge ' + (p.status === 'stable' ? 'ok' : p.status === 'suspended' ? 'muted' : 'blue') + '">' + esc(status) + '</span><span class="muted">' + esc(detail) + '</span></div>';
}
function relatedHtml(related) {
  if (!related || !related.length) return '<span class="muted">暂未填写</span>';
  return related.map(r => {
    const target = findFormula(r) || data.formulas.find(f => f.title === r || (f.aliases || []).includes(r));
    return target ? '<button class="chip clickable" data-action="open-formula" data-id="' + esc(target.id) + '">' + renderRich(target.title) + '</button>' : '<span class="chip">' + renderRich(r) + '</span>';
  }).join(' ');
}
function sectionCard(title, bodyHtml, cls = '') { return '<section class="content-card ' + cls + '"><h3 class="cc-title">' + esc(title) + '</h3><div class="cc-body">' + bodyHtml + '</div></section>'; }
function renderFormula(id) {
  const f = findFormula(id);
  if (!f) return pageFrame(emptyState('找不到这条公式', '它可能已被移除，或链接有误。', btnHtml('回公式库', 'nav', 'primary', 'data-route="library"')), { title: '公式详情', eyebrow: 'FORMULA', backAction: 'back-to-library' });
  const others = (f.acceptedLatex || []).filter(x => x && x !== f.latex); const p = progressOf(f.id); const note = noteTextFor(f.id);
  const inner = '<div class="detail-head"><div class="detail-meta">' + subjectBadge(f) + statusBadge(f) + enrichBadge(f) + aiReviewBadge(f) + (f.quizEnabled === false ? '<span class="badge muted">仅阅读 · 不出题</span>' : '') + '<span class="id-tag">' + esc(f.id) + '</span></div>' +
    '<h2 class="detail-title">' + renderRich(f.title) + '</h2>' +
    '<div class="detail-sub">' + esc([f.course, f.chapter, f.section].filter(Boolean).join(' · ') || '未设置课程章节') + '</div>' +
    '<div class="tag-row">' + (f.tags || []).map(t => '<span class="tag">#' + esc(t) + '</span>').join('') + (f.highRisk ? '<span class="tag warn">易混 · 高风险</span>' : '') + '</div>' +
    '<div class="detail-actions">' + btnHtml(icon('edit', 16) + ' 编辑', 'open-editor', 'ghost small', 'data-id="' + esc(f.id) + '"') + btnHtml(icon('message', 16) + ' 报错 / 反馈', 'formula-feedback', 'ghost small', 'data-id="' + esc(f.id) + '"') + btnHtml(icon('book', 16) + ' 公式库', 'back-to-library', 'ghost small') + '</div></div>' +
    '<div class="math-hero">' + renderMath(f.latex) + '</div>' +
    '<section class="content-card"><h3 class="cc-title">等价写法与相关形式' + (others.length ? '（' + others.length + '）' : '') + '</h3>' +
      (others.length ? '<div class="equiv-list">' + others.map((x, i) => '<div class="equiv-item"><div class="equiv-math">' + renderMath(x) + '</div>' + (i === 0 && f.equivNotes ? '<div class="equiv-note">' + renderRich(f.equivNotes) + '</div>' : '') + '</div>').join('') + '</div>' + (!f.equivNotes ? '<p class="hint-text">尚缺逐条等价说明。如其中混入了不同适用对象或条件的形式，请点上方「报错 / 反馈」。</p>' : '<p class="hint-text">互写时请先核对适用条件；不同系统（例如弹簧、单摆、复摆）不能只凭形式相近就互换。</p>') : (f.equivNotes ? '<div class="equiv-note">' + renderRich(f.equivNotes) + '</div><p class="hint-text">以上是同一公式在不同变量或约束下的改写与特例；互写时请先核对适用条件。</p>' : '<p class="muted">暂无其他写法。</p>')) +
    '</section>' +
    sectionCard('直观理解', f.intuition ? '<p>' + renderRich(f.intuition) + '</p>' : '<p class="missing">尚未补全。' + (f.auditStatus === 'pending' ? '待复核条目优先补齐。' : '可点「编辑」补充，或通过学习时的反馈入口建议。') + '</p>', 'highlight') +
    sectionCard('符号与单位', f.symbols ? '<div class="rich">' + renderRich(f.symbols) + '</div>' : '<p class="missing">暂未填写。</p>') +
    sectionCard('适用条件', f.conditions ? '<div class="rich">' + renderRich(f.conditions) + '</div>' : '<p class="missing">暂未填写，使用前请先核对教材。</p>', 'warn-card') +
    sectionCard('推导思路', f.derivation ? '<div class="rich">' + renderRich(f.derivation) + '</div>' : '<p class="missing">尚未补全推导步骤。请以教材推导为准，本工具不生成未经验证的推导。</p>') +
    sectionCard('常见错误与易混点', f.commonMistakes ? '<div class="rich">' + renderRich(f.commonMistakes) + '</div>' : '<p class="missing">暂未记录常见错误；你可以在学习中把自己的错因记到错题本。</p>') +
    sectionCard('典型例题 / 情境', f.example ? '<div class="rich">' + renderRich(f.example) + '</div>' : '<p class="missing">尚未补全典型例题，本工具不会自动编造题目。</p>') +
    sectionCard('记忆线索', f.memoryTip ? '<p>' + renderRich(f.memoryTip) + '</p>' : '<p class="missing">尚未填写记忆线索。</p>') +
    sectionCard('关联公式', '<div class="chip-row">' + relatedHtml(f.related) + '</div>') +
    '<section class="content-card"><h3 class="cc-title">我的掌握状态</h3>' + progressDetailHtml(f, p) + '</section>' +
    '<section class="content-card note-card"><div class="cc-head"><h3 class="cc-title">我的笔记</h3><span class="save-status" data-note-status="' + esc(f.id) + '">' + (note ? '已保存在本机' : '自动保存到本机') + '</span></div>' +
      '<textarea class="note-input" rows="4" data-note-input data-id="' + esc(f.id) + '" placeholder="用自己的话写下记忆线索、适用条件提醒、老师补充的推导……">' + esc(note) + '</textarea>' +
      '<div class="note-preview-label">渲染预览</div><div class="note-preview rich" data-note-preview="' + esc(f.id) + '">' + notePreviewHtml(note) + '</div>' +
      '<p class="hint-text">学习页顶部的笔记图标可以直接打开这份笔记；笔记会随完整备份导出，但不会随「只导出公式」导出。</p></section>' +
    '<section class="content-card source-card"><h3 class="cc-title">资料与审核</h3>' +
      '<div class="kv"><span>审核状态</span><b>' + statusBadge(f) + ' · ' + esc(ENRICH_LABEL[f.enrichmentLevel || 'pending'] || '基础条目') + '</b></div>' +
      '<div class="kv"><span>来源</span><div>' + (f.source ? renderRich(f.source) : '<span class="missing">未填写来源</span>') + '</div></div>' +
      '<div class="kv"><span>版本 / 更新</span><span>v' + (f.version || 1) + ' · ' + fmtDate(f.updatedAt ? Date.parse(f.updatedAt) : null) + '</span></div>' +
      '<p class="hint-text">内置条目整理自课程资料与整理稿；物理已对照课程资料，电路/数电仍待教材逐条核对。标为「AI复核·已修订/通过」表示外部模型复核结果已应用，不代表教材或教师已核验；标为「待复核」仍需人工对照教材。</p></section>';
  const fromSession = route.query.get('from') === 'session' && session;
  return pageFrame(inner, { title: '公式详情', eyebrow: 'FORMULA · ' + f.id, backAction: fromSession ? 'go-back' : 'back-to-library', pageClass: 'page-detail' });
}

// ================= 笔记 =================
function renderNote(id) {
  const f = findFormula(id); if (!f) return pageFrame(emptyState('找不到对应公式', '无法为不存在的公式编辑笔记。', btnHtml('回我的笔记', 'nav', 'primary', 'data-route="notes"')), { title: '笔记', eyebrow: 'NOTE', nav: 'content' });
  const note = noteTextFor(f.id);
  const inner = '<div class="note-head"><div class="detail-meta">' + subjectBadge(f) + '<span class="chapter-text">' + esc(f.chapter || f.course || '') + '</span></div><h2 class="detail-title">' + renderRich(f.title) + '</h2><div class="math-hero compact">' + renderMath(f.latex) + '</div></div>' +
    '<div class="note-editor-card"><div class="cc-head"><h3>我的笔记</h3><span class="save-status" data-note-status="' + esc(f.id) + '">' + (note ? '已保存在本机' : '自动保存到本机') + '</span></div>' +
    '<textarea id="noteEditor" class="note-input large" rows="12" data-note-input data-id="' + esc(f.id) + '" placeholder="记下你自己的理解、类比、推导卡点或老师强调的条件……">' + esc(note) + '</textarea>' +
    '<div class="note-preview-label">渲染预览</div><div class="note-preview rich" data-note-preview="' + esc(f.id) + '">' + notePreviewHtml(note) + '</div>' +
    '<p class="hint-text">笔记只保存在这台设备，会进入完整备份；空笔记不会进入「我的笔记」列表。</p></div>' +
    '<div class="inline-actions">' + btnHtml('查看公式详情', 'open-formula', 'ghost', 'data-id="' + esc(f.id) + '"') + '</div>';
  return pageFrame(inner, { title: '笔记', eyebrow: 'NOTE · ' + f.id, pageClass: 'page-note' });
}
function renderNotes() {
  const list = Object.values(data.notes).filter(n => n && n.content && n.content.trim()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const inner = '<div class="page-head"><span class="eyebrow">NOTES</span><h2>我的笔记</h2><p class="muted">只属于你的记忆线索。看到公式想不起来时，先回来读一眼自己的话。</p></div>';
  if (!list.length) return pageFrame(inner + emptyState('还没有笔记', '在公式详情页，或学习页顶部的笔记图标里写下第一条。', btnHtml('去公式库', 'nav', 'primary', 'data-route="library"')), { title: '我的笔记', eyebrow: 'NOTES', pageClass: 'page-notes' });
  return pageFrame(inner + '<div class="note-list">' + list.map(n => {
    const f = findFormula(n.id); const excerpt = n.content.replace(/\s+/g, ' ').trim().slice(0, 110);
    return '<button class="note-list-item" data-action="open-note" data-id="' + esc(n.id) + '"><div class="nli-head"><span class="nli-title">' + esc(f ? f.title : n.id) + '</span><span class="nli-time">' + fmtShort(n.updatedAt) + '</span></div><div class="nli-excerpt">' + esc(excerpt) + (n.content.length > 110 ? '…' : '') + '</div><div class="nli-meta">' + (f ? esc(f.subject + ' · ' + (f.chapter || '未分章节')) : '') + '</div></button>';
  }).join('') + '</div>', { title: '我的笔记', eyebrow: 'NOTES', pageClass: 'page-notes' });
}
// ================= 错题本 =================
function mistakeFormula(m) { return findFormula(m.formulaId || String(m.id).split('::')[0]); }
function renderMistakes() {
  const f = ui.mist.status; const subj = ui.mist.subject;
  const subjects = Array.from(new Set(data.mistakes.map(m => { const t = mistakeFormula(m); return t ? t.subject : ''; }).filter(Boolean))).sort();
  const list = data.mistakes.filter(m => {
    const t = mistakeFormula(m);
    if (f === 'open' && m.resolved) return false; if (f === 'resolved' && !m.resolved) return false;
    if (subj && (!t || t.subject !== subj)) return false;
    return true;
  });
  const filterBar = '<div class="mist-filter"><select id="mistStatus" aria-label="错题状态"><option value="open" ' + (f === 'open' ? 'selected' : '') + '>待巩固</option><option value="resolved" ' + (f === 'resolved' ? 'selected' : '') + '>已掌握</option><option value="all" ' + (f === 'all' ? 'selected' : '') + '>全部</option></select><select id="mistSubject" aria-label="错题学科"><option value="">全部学科</option>' + subjects.map(s => '<option value="' + esc(s) + '" ' + (subj === s ? 'selected' : '') + '>' + esc(s) + '</option>').join('') + '</select></div>';
  let cards = '';
  if (!list.length) cards = emptyState(f === 'open' ? '没有待巩固的错题' : '这里还没有记录', f === 'open' ? '四选一答错、默写判错或复习记错时会自动进入错题本，并保留当时的题型。' : '切换筛选看看全部错题。');
  else cards = list.map(m => {
    const t = mistakeFormula(m); const id = m.id; const title = t ? t.title : (m.formulaTitle || m.id); const types = Array.isArray(m.errorTypes) ? m.errorTypes : [];
    return '<article class="mistake-card ' + (m.resolved ? 'resolved' : '') + '">' +
      '<div class="mc-head"><div class="mc-title-row"><button class="mc-title" data-action="open-formula" data-id="' + esc(t ? t.id : '') + '">' + esc(title) + '</button>' + (m.resolved ? '<span class="badge ok">已掌握</span>' : '<span class="badge warn">待巩固</span>') + '</div>' +
        '<div class="mc-meta">' + esc((t ? t.subject + ' · ' + (t.chapter || '未分章节') : '来源公式不存在')) + ' · 错误 ' + (m.count || 1) + ' 次 · ' + (m.lastAt ? fmtShort(m.lastAt) : '') + '</div></div>' +
      (t ? '<div class="mc-math">' + renderMath(t.latex) + '</div>' : '') +
      '<div class="mc-contexts">' + (m.contexts || []).slice(0, 5).map(c => '<span class="ctx-chip">' + esc(contextLabel(c)) + '</span>').join('') + '</div>' +
      '<div class="mc-block"><div class="mc-label">当时错在哪里？点选错因标签</div><div class="chip-row">' + ERROR_TYPES.map(type => '<button class="chip toggle ' + (types.includes(type) ? 'active' : '') + '" data-action="mistake-type" data-id="' + esc(id) + '" data-type="' + esc(type) + '">' + type + '</button>').join('') + '</div></div>' +
      '<div class="mc-block"><div class="mc-label">补充说明（自动保存）</div><textarea class="note-input mistake-note" rows="2" data-mistake-note data-id="' + esc(id) + '" placeholder="例如：把弹簧振子 ω=√(k/m) 和单摆 ω=√(g/l) 记混了。">' + esc(m.note || '') + '</textarea></div>' +
      '<div class="mc-actions">' + (m.resolved ? btnHtml('重新加入错题', 'mistake-resolve', 'ghost small', 'data-id="' + esc(id) + '" data-resolved="0"') : btnHtml('我已掌握，移出待巩固', 'mistake-resolve', 'primary small', 'data-id="' + esc(id) + '" data-resolved="1"')) + '</div>' +
    '</article>';
  }).join('');
  const inner = '<div class="page-head"><span class="eyebrow">MISTAKE BOOK</span><h2>错题本</h2><p class="muted">这里记录的是“当时没想起来”的具体公式。给错题标错因，比单纯重复抄写更有用。</p></div>' + filterBar + '<div class="mistake-list">' + cards + '</div>';
  return pageFrame(inner, { title: '错题本', eyebrow: 'MISTAKE BOOK', nav: 'content', pageClass: 'page-mistakes' });
}
function contextLabel(c) {
  const parts = String(c || '').split(':'); const kind = parts[0]; let label = kind === 'choice' ? '四选一答错' : kind === 'dictation' ? '默写判错' : kind === 'review' ? '复习记错' : kind;
  if (kind === 'choice' && parts[1]) label += ' · ' + (parts[1] === 'formula2name' ? '看公式选名称' : '看名称选公式');
  if (parts.includes('again')) label += ' · 记错了'; return label;
}

// ================= 学情统计 =================
function activityChartHtml(activity) {
  const max = Math.max(1, ...activity.map(a => a.count));
  return '<div class="activity-chart">' + activity.map(a => '<div class="ac-col" title="' + esc(a.key + ' · ' + a.count + ' 次 · ' + Math.round(a.minutes) + ' 分钟') + '"><div class="ac-bar-wrap"><i class="ac-bar" style="height:' + Math.max(2, Math.round((a.count / max) * 100)) + '%"></i></div><span class="ac-label">' + (a.count > 0 ? a.count : '') + '</span><span class="ac-day">' + a.label.slice(3) + '</span></div>').join('') + '</div><div class="chart-legend"><span>近 14 个学习日 · 每日作答次数</span><span>悬停或长按看日期</span></div>';
}
function rateTable(rows) {
  return '<div class="rate-table">' + rows.map(r => '<div class="rate-row"><span class="rr-label">' + r[0] + '</span><span class="rr-val">' + r[1] + '</span><span class="rr-sub">' + r[2] + '</span></div>').join('') + '</div>';
}
function renderStats() {
  const st = computeStats(data, Date.now()); const s = data.settings; const now = Date.now();
  const dash = '—';
  const acc = v => v == null ? dash : v + '%';
  const choiceRows = [['今日', st.today.choice.attempts, st.today.choice.correct], ['近 7 天', st.d7.choice.attempts, st.d7.choice.correct], ['近 30 天', st.d30.choice.attempts, st.d30.choice.correct], ['累计', st.all.choice.attempts, st.all.choice.correct]].map(r => [r[0], r[1] ? acc(pct(r[2], r[1])) : dash, r[1] ? r[2] + ' / ' + r[1] + ' 次正确' : '暂无作答']);
  const dictRows = [['今日', st.today.dictation], ['近 7 天', st.d7.dictation], ['近 30 天', st.d30.dictation], ['累计', st.all.dictation]].map(r => [r[0], r[1].attempts ? acc(pct(r[1].wrong, r[1].attempts)) : dash, r[1].attempts ? '判错 ' + r[1].wrong + ' / 共 ' + r[1].attempts + ' 次' : '暂无默写']);
  const reviewRows = [['今日', st.today.review], ['近 7 天', st.d7.review], ['近 30 天', st.d30.review], ['累计', st.all.review]].map(r => [r[0], r[1].total ? acc(pct(r[1].good, r[1].total)) + ' <small>独立记住率</small>' : dash, r[1].total ? '记对 ' + r[1].good + ' · 模糊 ' + r[1].hard + ' · 记错 ' + r[1].again : '暂无到期复习']);
  const selfRows = [['今日', st.today], ['近 7 天', st.d7], ['近 30 天', st.d30], ['累计', st.all]].map(r => { const q = r[1].selfRatings || { remembered: 0, fuzzy: 0, unknown: 0 }; const total = q.remembered + q.fuzzy + q.unknown + (r[1].choiceReveals || 0); return [r[0], total ? q.remembered + ' 记住了' : dash, total ? '模糊 ' + q.fuzzy + ' · 不认识 ' + q.unknown + ' · 看答案 ' + (r[1].choiceReveals || 0) + '（共 ' + total + ' 次自评）' : '暂无自评']; });
  const weak = st.weakChapters.length ? st.weakChapters.map(w => '<div class="weak-row"><div class="weak-main"><span class="weak-name">' + esc(w.key) + '</span><span class="weak-num">错误 ' + w.errors + ' / ' + w.attempts + ' 次 · ' + w.rate + '%</span></div><div class="bar warnbar"><i style="width:' + w.rate + '%"></i></div></div>').join('') : '<p class="muted">还没有学习记录，完成一轮后这里会出现薄弱章节。</p>';
  const statusTotal = Math.max(1, st.totals.started);
  const oldCount = data.logs.filter(l => !l || l.engineVersion !== ENGINE_VERSION).length;
  const inner = '<div class="page-head"><span class="eyebrow">INSIGHTS</span><h2>学情统计</h2><p class="muted">这里看的是真实回忆表现，不排名、不给魔法总分。自评是主观的，所以把四选一、手写默写和间隔复习分开看。</p></div>' +
    '<div class="stat-grid">' +
      '<div class="stat-card"><span class="sc-label">连续学习</span><span class="sc-num">' + st.streakDays + '<small> 天</small></span><span class="sc-sub">累计学习 ' + st.learningDays + ' 天</span></div>' +
      '<div class="stat-card"><span class="sc-label">今日作答</span><span class="sc-num">' + st.today.count + '<small> 次</small></span><span class="sc-sub">专注约 ' + fmtSec(st.today.minutes * 60000) + '</span></div>' +
      '<div class="stat-card"><span class="sc-label">今日到期完成率</span><span class="sc-num">' + (st.dueCompletion == null ? dash : st.dueCompletion + '<small>%</small>') + '</span><span class="sc-sub">已复习 ' + st.reviewedToday + ' / 应复习 ' + st.duePool + '（含逾期/待重默）</span></div>' +
      '<div class="stat-card"><span class="sc-label">已稳定公式</span><span class="sc-num">' + st.totals.stable + '<small> 条</small></span><span class="sc-sub">另手动标熟 ' + st.totals.mastered + ' 条</span></div>' +
    '</div>' +
    '<section class="content-card"><h3 class="cc-title">四选一 · 选择题正确率</h3>' + rateTable(choiceRows) + '<p class="hint-text">正确率 = 选对次数 / 作答次数（看答案不计入作答次数）。每条公式两种题型交替出现；现在还要自己选对并自评「记住了」才计一次独立正确。</p></section>' +
    '<section class="content-card"><h3 class="cc-title">新学自评 · 记住了 / 模糊 / 不认识</h3>' + rateTable(selfRows) + '<p class="hint-text">看答案会单独记录，并在本条内提示「这次未独立答出」。自评主观，仅用来调整你的新学节奏，不排名、不扣分。</p></section>' +
    '<section class="content-card"><h3 class="cc-title">手写默写 · 错误率</h3>' + rateTable(dictRows) + '<p class="hint-text">默写由你自己纸上书写后对照自评，本工具不做手写识别。错误率越低越稳；它不等于“认识公式”的正确率。</p></section>' +
    '<section class="content-card"><h3 class="cc-title">间隔复习 · 到期与自评</h3>' +
      '<div class="review-overview"><div><span class="ro-num">' + (st.dueCompletion == null ? dash : st.dueCompletion + '%') + '</span><span class="ro-label">今日到期完成率</span></div><div><span class="ro-num">' + acc(st.d7.reviewPassRate) + '</span><span class="ro-label">近 7 天独立记住率（记对了）</span></div><div><span class="ro-num">' + st.summary.total + '<small> 条</small></span><span class="ro-label">当前待复习（含当日待重默）</span></div></div>' +
      rateTable(reviewRows) + '<p class="hint-text">学成后次日首复，逐次独立答对升档：' + s.intervals.join(' → ') + ' 天；之后进入 ' + s.stableMinDays + '–' + s.stableMaxDays + ' 天抽检。模糊回退一档（最短次日）；记错回最短档、显示答案并当轮重默一次。这是本工具公开的自设假设，不是任何第三方 App 的内部算法。</p></section>' +
    '<section class="content-card"><h3 class="cc-title">掌握状态分布</h3>' +
      '<div class="status-bars">' + [['learning', '新学中'], ['review', '复习中'], ['stable', '已稳定'], ['mastered', '已标熟'], ['suspended', '已暂停']].map(x => '<div class="sb-row"><span class="sb-dot ' + x[0] + '"></span><span class="sb-label">' + x[1] + '</span><div class="bar"><i style="width:' + Math.round((st.status[x[0]] / statusTotal) * 100) + '%"></i></div><span class="sb-num">' + st.status[x[0]] + '</span></div>').join('') + '</div>' +
      '<p class="hint-text">已开始 ' + st.totals.started + ' 条（其中已通过默写 ' + st.totals.learned + ' 条），还有 ' + (st.totals.formulas - st.totals.started) + ' 条未开始。标熟/暂停的公式不进入日常队列，可在公式详情调整。</p></section>' +
    '<section class="content-card"><h3 class="cc-title">近 14 个学习日学习量</h3>' + activityChartHtml(st.activity) + '</section>' +
    '<section class="content-card"><h3 class="cc-title">薄弱章节</h3>' + weak + '<p class="hint-text">按“选择题答错 + 默写判错 + 复习记错”的次数排序，至少作答一次才上榜；样本少时只作线索，不当作结论。建议优先把上榜章节的公式重新手写一遍，并到错题本标记错因。</p></section>' +
    (oldCount ? '<p class="hint-text old-note">旧版学习记录 ' + oldCount + ' 条仍保存在本机与完整备份中，不混入新版正确率；新版记录从升级后开始。</p>' : '');
  return pageFrame(inner, { title: '学情统计', eyebrow: 'INSIGHTS', backAction: 'back-to-me', pageClass: 'page-stats' });
}

// ================= 反馈 =================
function contextSummary(ctx) {
  if (!ctx) return '';
  const bits = [];
  if (ctx.formulaId) bits.push('公式 ID：' + ctx.formulaId);
  if (ctx.mode) bits.push('场景：' + (ctx.mode === 'choice' ? '四选一' : ctx.mode === 'dictation' ? '默写' : ctx.mode === 'review' ? '复习' : ctx.mode));
  if (ctx.questionKind) bits.push('题型：' + (QUESTION_LABEL[ctx.questionKind] || ctx.questionKind));
  if (ctx.selectedId) bits.push('选了：' + ctx.selectedId);
  if (ctx.correctId) bits.push('正确项：' + ctx.correctId);
  if (ctx.grade) bits.push('自评：' + (GRADE_LABEL[ctx.grade] || ctx.grade));
  return bits.join(' · ');
}
function renderFeedback() {
  const fromSession = route.query.get('from') === 'session' && !!session;
  const ctx = feedbackContext; const f = ctx && ctx.formulaId ? findFormula(ctx.formulaId) : null;
  const counts = {}; for (const c of FEEDBACK_CATEGORIES) counts[c] = 0; for (const fb of data.feedback) counts[fb.category] = (counts[fb.category] || 0) + 1;
  const form = '<section class="content-card feedback-form"><h3 class="cc-title">反馈与报错</h3>' +
    (f ? '<div class="fb-context"><span class="badge violet">' + esc(f.subject) + '</span><span class="fb-title">' + renderRich(f.title) + '</span>' + btnHtml('取消关联', 'fb-clear-context', 'ghost small') + '</div>' : '') +
    (ctx ? '<div class="fb-ctx-summary">已自动附上：' + esc(contextSummary(ctx) || '当前学习场景') + '</div>' : '<p class="hint-text">可以反馈任意公式的名称对应、等价位解释、解释深度、公式或符号错误；从学习页或公式详情进入时会自动附上公式 ID 与题型，方便我统一修改。</p>') +
    (fromSession ? '<div class="return-study">' + btnHtml(icon('left', 16) + ' 返回刚才的公式，继续学习', 'return-to-session', 'primary') + '<p class="hint-text">返回后会保留你刚才的题目、选项与详解状态，不会重新开始。</p></div>' : '') +
    '<label class="field"><span>问题类型</span><select id="fbCategory">' + FEEDBACK_CATEGORIES.map(c => '<option value="' + esc(c) + '">' + esc(c) + '</option>').join('') + '</select></label>' +
    '<label class="field"><span>具体描述</span><textarea id="fbText" rows="4" placeholder="请写下：哪一步/哪个等价位不对，或你期望补充什么。例：弹簧振子 ω 的等价位里混入了单摆公式，适用条件对不上。"></textarea></label>' +
    '<div class="form-actions">' + btnHtml(icon('check', 17) + ' 保存到本机反馈记录', 'submit-feedback', 'primary') + '<span class="hint-text inline">只保存在本机，不会自动上传或自动修改公式；可在下方导出后发给维护者。</span></div></section>';
  const list = data.feedback.length ? data.feedback.map(fb => {
    const ff = fb.formulaId ? findFormula(fb.formulaId) : null;
    const cat = fb.category || '其他';
    return '<article class="feedback-item"><div class="fi-head"><span class="badge amber">' + esc(cat) + '</span><span class="fi-time">' + fmtDateTime(fb.at) + '</span></div>' +
      (fb.formulaId || fb.formulaTitle ? '<div class="fi-formula">' + (ff ? '<button class="link-btn" data-action="open-formula" data-id="' + esc(fb.formulaId) + '">' + renderRich(ff.title) + '</button>' : esc(fb.formulaTitle || fb.formulaId)) + '</div>' : '') +
      (fb.context ? '<div class="fi-context">' + esc(contextSummary(fb.context)) + '</div>' : '') +
      '<div class="fi-text">' + renderRich(fb.text || '') + '</div></article>';
  }).join('') : emptyState('还没有反馈记录', '学习时发现公式名称不符、等价位缺解释或解释不够深，点顶部的反馈入口告诉我。');
  const summary = '<div class="fb-summary">' + FEEDBACK_CATEGORIES.map(c => '<span class="fb-count"><b>' + (counts[c] || 0) + '</b>' + esc(c) + '</span>').join('') + '</div>';
  const inner = '<div class="page-head"><span class="eyebrow">FEEDBACK</span><h2>反馈与报错</h2><p class="muted">你的反馈是公式库逐步纠错和加深的依据；所有记录先落在本机。</p></div>' + form + '<div class="section-head"><h3>反馈记录 <small>' + data.feedback.length + ' 条</small></h3>' + (data.feedback.length ? btnHtml(icon('download', 15) + ' 导出记录 JSON', 'export-feedback', 'ghost small') : '') + '</div>' + summary + '<div class="feedback-list">' + list + '</div>';
  return pageFrame(inner, { title: '反馈与报错', eyebrow: 'FEEDBACK', nav: fromSession ? '' : 'content', pageClass: 'page-feedback' });
}
// ================= 公式编辑 =================
function editorPreviewHtml(tex) {
  const t = String(tex || '').trim();
  if (!t) return '<div class="latex-status muted">等待输入 LaTeX</div><div class="latex-preview muted">输入后这里会实时渲染预览</div>';
  const err = validateLatex(t);
  if (err) return '<div class="latex-status bad">解析失败</div><div class="latex-preview error"><code>' + esc(t) + '</code><div class="latex-error">' + esc(err) + '</div></div>';
  return '<div class="latex-status ok">解析通过</div><div class="latex-preview">' + katexHtml(t, { displayMode: true }) + '</div>';
}
function fieldHtml(id, label, value, opts = {}) {
  const ph = opts.ph ? ' placeholder="' + esc(opts.ph) + '"' : '';
  const required = opts.required ? ' <b class="req">*</b>' : '';
  const control = opts.area ? '<textarea id="' + id + '" rows="' + (opts.rows || 3) + '"' + ph + (opts.cls ? ' class="' + opts.cls + '"' : '') + '>' + esc(value ?? '') + '</textarea>' : '<input id="' + id + '" type="text" value="' + esc(value ?? '') + '"' + ph + ' autocomplete="off">';
  return '<label class="field' + (opts.wide ? ' wide' : '') + '"><span class="field-label">' + label + required + '</span>' + control + (opts.hint ? '<small class="field-hint">' + esc(opts.hint) + '</small>' : '') + '</label>';
}
function renderEditor(id) {
  const existing = id ? findFormula(id) : null;
  if (id && !existing) return pageFrame(emptyState('找不到要编辑的公式', '它可能已被移除。', btnHtml('回公式库', 'back-to-library', 'primary')), { title: '编辑公式', eyebrow: 'EDITOR', backAction: 'back-to-library' });
  const f = existing || { title: '', subject: '物理', course: '', chapter: '', section: '', tags: [], aliases: [], highRisk: false, latex: '', acceptedLatex: [], symbols: '', conditions: '', intuition: '', equivNotes: '', derivation: '', commonMistakes: '', example: '', memoryTip: '', related: [], source: '', auditStatus: 'pending' };
  const listText = arr => (arr || []).join('，');
  const others = (f.acceptedLatex || []).filter(x => x && x !== f.latex);
  const datalist = '<datalist id="subjectList">' + allSubjects().map(s => '<option value="' + esc(s) + '"></option>').join('') + '</datalist>';
  const inner = '<div class="page-head"><span class="eyebrow">FORMULA EDITOR</span><h2>' + (existing ? '编辑公式' : '新增公式') + '</h2><p class="muted">' + (existing ? '修改后会影响显示、抽取与后续学习；已排好的复习间隔不会因此改变。' : '标 * 为必填；请如实填写来源与审核状态。') + '</p></div>' +
    '<div class="editor-alert" id="editorErrors" hidden></div>' + datalist +
    '<section class="content-card editor-section"><div class="es-head"><span class="es-no">01</span><div><h3>基本信息</h3><p>名称、学科与分类，用于检索和分组。</p></div></div>' +
      '<div class="field-grid">' +
        fieldHtml('edTitle', '公式名称', f.title, { ph: '例如：平行板电容器电容', required: true }) +
        fieldHtml('edSubject', '学科', f.subject, { ph: '物理 / 数学 / 电路 / …', required: true }) +
        fieldHtml('edCourse', '课程', f.course, { ph: '例如：大学物理（下册）' }) +
        fieldHtml('edChapter', '章节', f.chapter, { ph: '例如：第10章 静电场' }) +
        fieldHtml('edSection', '小节 / 主题', f.section, { ph: '例如：电容' }) +
        fieldHtml('edTags', '标签', listText(f.tags), { ph: '逗号分隔，例如：电容，静电场' }) +
        fieldHtml('edAliases', '别名 / 别称', listText(f.aliases), { ph: '逗号分隔，例如：高斯定律，Gauss law', wide: true }) +
      '</div>' +
      '<label class="check-line"><input id="edHighRisk" type="checkbox" ' + (f.highRisk ? 'checked' : '') + '><span>易混 / 高风险公式<small>启用后详情的条件与易错点更显眼；一次学习只需四选一通过并完成手写默写。</small></span></label>' +
    '</section>' +
    '<section class="content-card editor-section"><div class="es-head"><span class="es-no">02</span><div><h3>公式内容</h3><p>主公式用于展示与默写核对；等价形式只填写同条件、数学等价的写法。</p></div></div>' +
      fieldHtml('edLatex', 'LaTeX 主公式', f.latex, { ph: '例如：C=\\frac{\\varepsilon_0 S}{d}', required: true, area: true, rows: 3, cls: 'mono' }) +
      '<div class="preview-box"><div class="pv-head"><span>实时预览</span><div id="latexPreview">' + editorPreviewHtml(f.latex) + '</div></div></div>' +
      fieldHtml('edAccepted', '等价写法（每行一条）', others.join('\n'), { area: true, rows: 3, cls: 'mono', hint: '不要填写不同系统、不同条件或只是形状相似的公式；每条都应能说明“由什么变换得到、在什么条件下成立”。' }) +
      fieldHtml('edEquivNotes', '等价说明', f.equivNotes, { ph: '逐条说明等价形式怎么来的、成立条件是否相同', area: true, rows: 3, hint: '例如：由牛顿第二定律与 ω=√(k/m) 可得。若等价形式不同源，请改用“关联公式”或“易混点”。' }) +
    '</section>' +
    '<section class="content-card editor-section"><div class="es-head"><span class="es-no">03</span><div><h3>理解与讲解</h3><p>解释越具体，回忆时越有支点。没有把握的内容请留空并标待复核，不要编造。</p></div></div>' +
      fieldHtml('edIntuit', '直观理解', f.intuition, { ph: '它描述什么现象/数量关系？各个量之间此消彼长时怎么变？', area: true, rows: 3 }) +
      fieldHtml('edSymbols', '符号与单位', f.symbols, { ph: '逐个说明符号含义、单位与方向约定', area: true, rows: 3 }) +
      fieldHtml('edConditions', '适用条件', f.conditions, { ph: '在什么模型、取值范围或近似条件下成立？', area: true, rows: 3 }) +
      fieldHtml('edDeriv', '推导思路', f.derivation, { ph: '关键步骤与依据；只写自己有把握或已核对的内容', area: true, rows: 4 }) +
      fieldHtml('edMistakes', '常见错误与易混点', f.commonMistakes, { ph: '最容易漏的符号、系数、条件；容易和哪条公式混淆', area: true, rows: 3 }) +
      fieldHtml('edExample', '典型例题 / 情境', f.example, { ph: '可选：一道典型例题或使用情境', area: true, rows: 3 }) +
      fieldHtml('edTip', '记忆线索', f.memoryTip, { ph: '你自己的记忆锚点：口诀、图案、单位量纲、类比', area: true, rows: 2 }) +
      fieldHtml('edRelated', '关联公式', listText(f.related), { ph: '逗号分隔，可填写已有公式名称或 ID', hint: '相关的公式会在详情页变成可点击的跳转。' }) +
    '</section>' +
    '<section class="content-card editor-section"><div class="es-head"><span class="es-no">04</span><div><h3>审核与来源</h3><p>如实填写。标为「已核对资料」必须写明来源，否则会降级为待复核。</p></div></div>' +
      '<div class="field-grid">' +
        '<label class="field"><span class="field-label">审核状态</span><select id="edAudit">' + [['pending', '待复核'], ['checked', '已核对资料'], ['draft', '草稿']].map(o => '<option value="' + o[0] + '" ' + (f.auditStatus === o[0] ? 'selected' : '') + '>' + o[1] + '</option>').join('') + '</select><small class="field-hint">「已核对资料」表示已逐条对照可靠来源；不是仅凭印象。</small></label>' +
        fieldHtml('edSource', '来源', f.source, { ph: '教材书名、章节、页码、网址或自建说明', hint: '可追溯，方便日后复核。' }) +
      '</div>' +
    '</section>' +
    '<div class="editor-footer">' + btnHtml(icon('check', 17) + ' ' + (existing ? '保存修改' : '保存公式'), 'save-formula', 'primary', 'data-id="' + esc(existing ? existing.id : '') + '"') + btnHtml('取消', 'cancel-editor', 'ghost') + '<span class="hint-text">保存前会用 KaTeX 校验 LaTeX；解析失败不会写入。</span></div>';
  return pageFrame(inner, { title: existing ? '编辑公式' : '新增公式', eyebrow: 'EDITOR', backAction: 'cancel-editor', pageClass: 'page-editor' });
}

// ================= 设置与数据 =================
function renderSettings() {
  const s = data.settings; const subjects = allSubjects();
  const subjectOptions = [['', '全部学科（不限制）']].concat(subjects.map(x => [x, x]));
  const chapters = s.planSubject ? chaptersOf(s.planSubject) : Array.from(new Set(data.formulas.map(f => f.chapter).filter(Boolean)));
  const catCounts = {}; for (const f of data.formulas) catCounts[f.subject] = (catCounts[f.subject] || 0) + 1;
  const intervalText = s.intervals.join(', ');
  const importArea = importPreview ? '<div class="import-preview ' + (importPreview.ok ? 'ok' : 'bad') + '">' +
    '<div class="ip-head">' + (importPreview.ok ? icon('check', 17) : icon('alert', 17)) + ' <b>' + esc(importPreview.label) + '</b></div>' +
    (importPreview.kind === 'backup' && importPreview.ok ? '<p>将恢复完整备份：公式 ' + importPreview.formulas.length + ' 条，学习状态 ' + Object.keys(importPreview.backup.states || {}).length + ' 个，日志 ' + (importPreview.backup.logs || []).length + ' 条，错题 ' + (importPreview.backup.mistakes || []).length + ' 条，笔记 ' + Object.keys(importPreview.backup.notes || {}).length + ' 条，反馈 ' + (importPreview.backup.feedback || []).length + ' 条。本机现有数据会被整库覆盖，请先备份。</p><div class="form-actions">' + btnHtml('确认恢复整库备份', 'confirm-import-backup', 'danger') + btnHtml('取消', 'cancel-import', 'ghost') + '</div>' : '') +
    (importPreview.kind !== 'backup' && importPreview.ok ? '<p>可导入有效公式 ' + importPreview.formulas.length + ' 条。新 ID 会追加，已有 ID 按下方方式处理；只更新公式库，不改你的学习进度、错题、笔记、反馈与设置。</p>' +
      '<label class="field inline-field"><span>已有相同 ID 的公式</span><select id="importMode"><option value="skip">跳过已有，只添加新公式（推荐）</option><option value="overwrite">用导入内容覆盖已有公式</option></select></label><div class="form-actions">' + btnHtml('确认导入公式', 'confirm-import-formulas', 'primary') + btnHtml('取消', 'cancel-import', 'ghost') + '</div>' : '') +
    (importPreview.warnings && importPreview.warnings.length ? '<details class="import-warnings"><summary>提示 ' + importPreview.warnings.length + ' 条</summary><ul>' + importPreview.warnings.slice(0, 40).map(w => '<li>' + esc(w) + '</li>').join('') + '</ul></details>' : '') +
    (importPreview.errors && importPreview.errors.length ? '<details class="import-errors" open><summary>错误 ' + importPreview.errors.length + ' 条（未写入任何数据）</summary><ul>' + importPreview.errors.slice(0, 30).map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></details>' : '') +
    '</div>' : '';
  const resetBox = pendingReset ? '<div class="danger-zone"><div><b>确定清空？</b><p>此操作不可撤销。会删除你新增和修改过的公式、全部学习进度、作答日志、错题、笔记、反馈和自定义设置，然后重新载入内置种子与默认参数。如果还需要当前进度，请先取消并导出完整备份。</p><div class="form-actions">' + btnHtml('确认清空并重置', 'confirm-reset', 'danger') + btnHtml('取消', 'cancel-reset', 'ghost') + '</div></div></div>' : btnHtml(icon('trash', 17) + ' 清空数据并重置', 'ask-reset', 'danger-outline small');
  const inner = '<div class="page-head"><span class="eyebrow">SETTINGS & DATA</span><h2>设置与数据</h2><p class="muted">学习计划、复习参数与全部数据都只保存在这台设备的浏览器（IndexedDB）里，不会上传。请定期导出完整备份，尤其是在更换手机或清理浏览器数据之前。</p></div>' +
    '<section class="content-card settings-section"><div class="ss-head"><span class="ss-no">01</span><div><h3>我的计划</h3><p>选择学什么、怎么排顺序、每天学多少。每个学科独立保存未完成的新学轮次、每日新学/复习额度和章节顺序；切换学科不会清空旧进度。到达上限后新内容自动顺延，已排好的复习间隔不会因此缩短。</p></div></div>' +
      '<div class="field-grid">' +
        '<label class="field"><span class="field-label">学科</span><select id="setSubject">' + subjectOptions.map(o => '<option value="' + esc(o[0]) + '" ' + (s.planSubject === o[0] ? 'selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select><small class="field-hint">' + Object.keys(catCounts).map(k => k + ' ' + catCounts[k] + ' 条').join(' · ') + '；各科进度、未完成新学轮次和每日额度独立保存，切换学科不会清空进度。</small></label>' +
        '<label class="field"><span class="field-label">章节</span><select id="setChapter"><option value="">全部章节</option>' + chapters.map(c => '<option value="' + esc(c) + '" ' + (s.planChapter === c ? 'selected' : '') + '>' + esc(c) + '</option>').join('') + '</select><small class="field-hint">先选学科再选章节；也可只学某个章节。切换学科会记住各科上次的章节与顺序。</small></label>' +
        '<label class="field"><span class="field-label">新学顺序</span><select id="setOrder"><option value="sequential" ' + (s.planOrder === 'sequential' ? 'selected' : '') + '>按公式库顺序（章节→公式）</option><option value="random" ' + (s.planOrder === 'random' ? 'selected' : '') + '>随机抽取</option></select><small class="field-hint">随机只影响下一组抽哪几条，不改变任何公式的内部顺序。</small></label>' +
        '<label class="field"><span class="field-label">每日新学上限（条）</span><input id="setDailyNew" type="number" min="0" max="100" step="1" value="' + s.dailyNewLimit + '"><small class="field-hint">默认 10；每个学科分别按此上限独立计算，例如物理和电路同一天可各学至多 10 条新公式。可调为任意非负整数。</small></label>' +
        '<label class="field"><span class="field-label">每轮新学公式数（条）</span><input id="setRoundSize" type="number" min="1" max="50" step="1" value="' + s.roundSize + '"><small class="field-hint">默认 10。不足时按实际可学数量开始新一轮；中途退出保留进度，完成后才进入默写。</small></label>' +
        '<label class="field"><span class="field-label">每轮复习公式数（条）</span><input id="setReviewRound" type="number" min="1" max="30" step="1" value="' + s.reviewRoundSize + '"><small class="field-hint">默认 10，最多 30。每轮完成页可继续下一组；每个学科各自受每日到期复习上限约束，默认每科每日 60 条。</small></label>' +
        '<label class="field"><span class="field-label">每日到期复习上限（条）</span><input id="setDailyReview" type="number" min="0" max="500" step="1" value="' + s.dailyReviewLimit + '"><small class="field-hint">默认 60；每个学科分别统计，没排进上限的到期公式会留在本科目的积压里，按逾期优先顺延。</small></label>' +
        '<label class="field"><span class="field-label">每日建议时长（分钟）</span><input id="setMinutes" type="number" min="1" max="240" step="1" value="' + s.dailyMinutes + '"><small class="field-hint">仅用于今日计划的时长对照，不做强制锁定。</small></label>' +
      '</div>' +
      '<label class="check-line"><input id="setPauseNew" type="checkbox" ' + (s.pauseNewWhenBacklog ? 'checked' : '') + '><span>积压时暂停新学<small>当前学科的到期复习超过每日上限或当日已完成复习额度仍有到期内容时，该学科新学自动为 0，优先清到期复习。</small></span></label>' +
    '</section>' +
    '<section class="content-card settings-section"><div class="ss-head"><span class="ss-no">02</span><div><h3>复习算法参数</h3><p>这是一套公开的「自建假设」，不是对任何第三方 App 内部算法的复制。修改后只影响之后的新作答，已排好的到期日不会被重算。</p></div></div>' +
      '<div class="field-grid">' +
        '<label class="field wide"><span class="field-label">间隔阶梯（天，逗号分隔）</span><input id="setIntervals" type="text" value="' + esc(intervalText) + '"><small class="field-hint">至少两档、至多 12 档的正整数，会自动去重并升序。默认 1 → 2 → 4 → 7 → 15 → 30 → 60。手写默写整轮通过后首次到期为下一学习日的 04:00；之后记对了升一档，不跳级。</small></label>' +
        '<label class="field"><span class="field-label">进入稳定抽检的最小间隔（天）</span><input id="setStableMin" type="number" min="7" max="365" step="1" value="' + s.stableMinDays + '"><small class="field-hint">默认 60。完成该档后记对了，视为已稳定。</small></label>' +
        '<label class="field"><span class="field-label">稳定抽检最大间隔（天）</span><input id="setStableMax" type="number" min="7" max="365" step="1" value="' + s.stableMaxDays + '"><small class="field-hint">默认 90。稳定后每次记对了，下一次抽检在 60–90 天之间随机。</small></label>' +
      '</div>' +
      '<div class="algo-rules"><b>规则速览</b><ul><li>新学四选一：看公式选名称 / 看名称选公式交替；需要连续 4 次独立想起并自评「记住了」才通过；选错只清零当前这条。新学中自评「不认识」会让这条之后的复习提前安排。</li><li>本轮所有公式通过四选一后进入手写默写；默写自评「写对了 / 写错了」，写错会排到默写队尾重来。</li><li>复习：先四选一（每条只需选对一次，选错或看答案排到队尾），全部选对一次后整轮手写默写；自评「写对了」通过并升一档，「写错了」排到队尾重来。</li><li>新学或复习中的失误（选错、看答案、不认识、默写写错）会让之后安排的复习间隔比常规短一档，优先巩固。</li><li>学完当天不复习，不早于下一学习日 04:00；每日凌晨 04:00 切换学习日（不是自然日零点）。</li></ul></div>' +
    '</section>' +
    '<section class="content-card settings-section"><div class="ss-head"><span class="ss-no">03</span><div><h3>提醒</h3><p>本工具是本地离线 PWA，没有服务器推送，<b>无法在应用完全关闭时像原生 App 一样定时提醒</b>。这里做的是打开页面时检查并显示站内提醒；浏览器允许时，可在页面可见时发系统通知。</p></div></div>' +
      '<div class="field-grid">' +
        '<label class="check-line"><input id="setReminderEnabled" type="checkbox" ' + (s.reminderEnabled ? 'checked' : '') + '><span>开启学习提醒<small>每天到达设定时间且页面打开时提醒一次；不重复打扰。</small></span></label>' +
        '<label class="field"><span class="field-label">提醒时间</span><input id="setReminderTime" type="time" value="' + esc(s.reminderTime) + '"><small class="field-hint">按本机时区显示；默认 20:00。</small></label>' +
      '</div>' +
      '<div class="inline-actions">' + btnHtml(icon('bell', 15) + ' 申请系统通知权限', 'enable-notify', 'ghost small') + '<span class="hint-text" id="notifyStatus"></span></div>' +
    '</section>' +
    '<div class="settings-savebar">' + btnHtml(icon('check', 17) + ' 保存设置', 'save-settings', 'primary') + btnHtml('填入默认参数', 'default-settings', 'ghost') + '<span class="hint-text">保存后立即生效并写入本机。</span></div>' +
    '<section class="content-card settings-section"><div class="ss-head"><span class="ss-no">04</span><div><h3>备份与恢复</h3><p>完整备份包含你的全部公式、学习进度、日志、错题、笔记、反馈和设置；手机上请优先用「只导出公式」更新题库，不要用完整备份去覆盖学习记录。</p></div></div>' +
      '<div class="backup-buttons">' + btnHtml(icon('download', 17) + ' 导出完整备份（JSON）', 'export-backup', 'primary') + btnHtml(icon('download', 17) + ' 只导出公式（JSON）', 'export-formulas-json', 'ghost') + btnHtml(icon('download', 17) + ' 只导出公式（Markdown）', 'export-formulas-md', 'ghost') + '</div>' +
      '<div class="import-row"><label class="file-pick">' + icon('upload', 17) + ' <span>选择文件导入 / 恢复</span><input id="importFile" type="file" accept=".json,.md,.markdown,application/json,text/markdown,text/plain"></label><span class="hint-text">支持 .json 或 .md（本工具导出的 Markdown 格式）。大小不超过 5 MB；导入前先预览，不会直接写入。</span></div>' + importArea +
      '<div class="danger-zone-wrap">' + resetBox + '</div>' +
    '</section>' +
    '<section class="content-card settings-section"><div class="ss-head"><span class="ss-no">05</span><div><h3>内置公式库</h3><p>离线随应用附带的学习内容。内置条目标为“待复核”的仍需要你或老师对照教材确认；自建和导入的公式由你自行负责准确性。</p></div></div>' +
      '<div class="seed-summary"><div><span>当前公式总数</span><b>' + data.formulas.length + '</b></div>' + subjects.map(su => '<div><span>' + esc(su) + '</span><b>' + (catCounts[su] || 0) + ' 条</b></div>').join('') + '<div><span>已核对来源</span><b>' + data.formulas.filter(f => f.auditStatus === 'checked').length + ' 条</b></div><div><span>待复核 / 草稿</span><b>' + data.formulas.filter(f => f.auditStatus !== 'checked').length + ' 条</b></div><div><span>精讲已补</span><b>' + data.formulas.filter(f => f.enrichmentLevel === 'deep').length + ' 条</b></div></div>' +
      '<p class="hint-text">' + esc(SEED_META.name || '内置公式库') + ' · 种子版本 ' + esc(SEED_META.version || '—') + '。物理条目整理自课程资料；电路与数字电子技术条目由整理稿转换，尚未逐条对照教材，请以老师指定教材为准。</p></section>' +
    '<section class="content-card settings-section"><div class="ss-head"><span class="ss-no">06</span><div><h3>手机使用与公式更新</h3><p>手机通过 HTTPS 静态站点使用 PWA；电脑只负责编辑、调试和发布，学习记录只认手机这一台设备。</p></div></div>' +
      '<div class="help-block"><b>1. 在 Android 手机上使用</b><p>用 Chrome 打开 <a href="https://guan-guan1.github.io/formula-memory/" target="_blank" rel="noopener">guan-guan1.github.io/formula-memory/</a>，首次打开等待加载完成后，从浏览器菜单选择「安装应用」或「添加到主屏幕」。装好后可离线打开；首次打开和每次更新都需要联网。</p></div>' +
      '<div class="help-block"><b>2. 电脑新增 / 修改公式后发到手机</b><p>电脑上在「设置与数据」点<b>只导出公式（JSON）</b> → 把这个 JSON 文件发送到手机（微信文件、数据线、云盘均可）→ 手机打开「内容 → 设置与数据 → 选择文件导入 / 恢复」→ 保持<b>「跳过已有，只添加新公式」</b> → 确认导入公式。它只更新公式库，不会改动手机上的学习进度、错题、笔记与设置。</p></div>' +
      '<div class="help-block warn"><b>3. 不要用完整备份更新手机题库</b><p>完整备份恢复会整库覆盖手机上的学习状态和日志，只用于迁移整台设备或灾难恢复。如果手机刚恢复过整库备份导致内置编号被占，再导入会被跳过；这不是丢进度，但需要单独处理公式编号后再导入。</p></div>' +
      '<div class="help-block"><b>4. 提醒的边界</b><p>离线 PWA 不会在完全关闭后被唤醒。建议每天固定时间主动打开「今日」；站内提醒用于打开后的提示，不保证后台准点。</p></div></section>';
  return pageFrame(inner + '<div class="version-strip"><span>应用版本 ' + esc(APP_VERSION) + ' · 题库 ' + esc(SEED_META.seedVersion || '—') + '</span>' + btnHtml('检查更新', 'check-update', 'ghost small') + '</div>', { title: '设置与数据', eyebrow: 'SETTINGS & DATA', nav: 'me', pageClass: 'page-settings' });
}
// ================= 学习 / 复习会话 =================
function newSessionStats() { return { choiceCorrect: 0, choiceWrong: 0, choiceRemembered: 0, choiceReveals: 0, dictationCorrect: 0, dictationWrong: 0, reviewGood: 0, reviewHard: 0, reviewAgain: 0, retryCorrect: 0, retryWrong: 0, reviewChoiceCorrect: 0, reviewDictationWrong: 0 }; }
function currentSessionFormula() { if (!session || !Array.isArray(session.queue) || !session.queue.length) return null; const q0 = session.queue[0]; const id = typeof q0 === 'string' ? q0 : (q0 && q0.formulaId); return id ? findFormula(id) : null; }
function prepareChoiceQuestion() {
  const f = currentSessionFormula(); if (!f) return;
  const p = progressOf(f.id); session.questionKind = nextQuestionKind(p); session.question = buildChoiceQuestion(f, data.formulas, session.questionKind); session.selectedId = null; session.pending = null; session.detailTab = 'detail'; session.itemStartedAt = Date.now();
}
function prepareReviewChoiceQuestion() {
  const f = currentSessionFormula(); if (!f) return;
  const p = progressOf(f.id); session.questionKind = nextQuestionKind(p); session.question = buildChoiceQuestion(f, data.formulas, session.questionKind); session.selectedId = null; session.pending = null; session.detailTab = 'detail'; session.itemStartedAt = Date.now();
}
function beginReviewDictationPhase() {
  session.mode = 'review-dictation'; session.queue = [...session.roundFormulaIds]; session.revealed = false; session.selectedId = null; session.pending = null; session.question = null; session.questionKind = null; session.detailTab = 'detail'; session.itemStartedAt = Date.now();
}
function cloneJson(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
function captureLearnUndo(f) {
  const id = f.id; const m = findMistakeForFormula(id); const p = progressOf(id);
  return { formulaId: id, prevProgress: p ? cloneJson(p) : null, mistakeBefore: m ? cloneJson(m) : null, logId: null,
    session: { mode: session.mode, queue: [...session.queue], pending: cloneJson(session.pending), selectedId: session.selectedId,
      question: cloneJson(session.question), questionKind: session.questionKind, detailTab: session.detailTab,
      itemStartedAt: session.itemStartedAt, stats: cloneJson(session.stats), total: session.total } };
}
async function undoLastLearnChoice() {
  if (!session || session.kind !== 'learn' || session.mode !== 'choice' || !Array.isArray(session.undoStack) || !session.undoStack.length) return false;
  const snap = session.undoStack.pop(); if (!snap || !snap.session || !findFormula(snap.formulaId)) return false;
  const id = snap.formulaId;
  if (snap.prevProgress) { data.states[id] = cloneJson(snap.prevProgress); await db.putOne('states', data.states[id]); }
  else { delete data.states[id]; await db.deleteOne('states', id); }
  if (snap.logId) { data.logs = data.logs.filter(x => x.id !== snap.logId); await db.deleteOne('logs', snap.logId); }
  const curMistake = findMistakeForFormula(id);
  if (snap.mistakeBefore) {
    const restored = cloneJson(snap.mistakeBefore);
    if (curMistake) { const idx = data.mistakes.indexOf(curMistake); if (idx >= 0) data.mistakes[idx] = restored; else data.mistakes.unshift(restored); }
    else data.mistakes.unshift(restored);
    await db.putOne('mistakes', restored);
  } else if (curMistake) { data.mistakes = data.mistakes.filter(x => x !== curMistake); await db.deleteOne('mistakes', curMistake.id); }
  const st = snap.session;
  session.mode = 'choice'; session.queue = [...st.queue]; session.pending = cloneJson(st.pending); session.selectedId = st.selectedId;
  session.question = cloneJson(st.question); session.questionKind = st.questionKind; session.detailTab = st.detailTab || 'detail';
  session.itemStartedAt = st.itemStartedAt || Date.now(); session.stats = cloneJson(st.stats) || newSessionStats(); session.total = st.total || session.total;
  session.completed = false; session.endedAt = null; ui.sessionSearch = { open: false, q: '' };
  return true;
}
function sessionSearchResultsHtml() {
  const cur = currentSessionFormula(); const qv = String(ui.sessionSearch.q || '').trim();
  if (!cur) return '';
  if (!qv) return '<div class="ssr-hint">输入名称、别名、符号、LaTeX、标签或适用条件；找到后点右侧「＋加入笔记」。</div>';
  const list = data.formulas.filter(f => matchesQuery(f, qv)); const shown = list.slice(0, 30); const note = noteTextFor(cur.id);
  let html = '<div class="ssr-count">找到 <b>' + list.length + '</b> 条' + (list.length > shown.length ? '，先显示前 ' + shown.length + ' 条，请输入更具体的关键词' : '') + '</div>';
  if (!shown.length) return html + '<div class="ssr-hint">没有找到匹配的公式，试试更短或更通用的关键词。</div>';
  return html + shown.map(f => {
    const block = '\n\n【相关公式】' + f.title + '\n$' + f.latex + '$\n';
    const added = note.indexOf(block) >= 0; const isCur = f.id === cur.id;
    const action = isCur ? '<span class="ssr-state">当前公式</span>' : (added ? '<span class="ssr-state">已加入</span>' : '<button type="button" class="btn small primary" data-action="append-note-formula" data-id="' + esc(f.id) + '">＋加入笔记</button>');
    return '<div class="ssr-item"><div class="ssr-info"><div class="ssr-title">' + renderRich(f.title) + '</div>' +
      '<div class="ssr-meta">' + esc(f.subject + ' · ' + (f.chapter || '未分章节')) + '</div><div class="ssr-math">' + renderMath(f.latex) + '</div></div>' + action + '</div>';
  }).join('');
}
function sessionSearchHtml() {
  if (!ui.sessionSearch || !ui.sessionSearch.open) return '';
  const cur = currentSessionFormula(); if (!cur) return '';
  return '<div class="session-search-layer" role="dialog" aria-label="搜索公式并加入笔记"><div class="session-search-sheet">' +
    '<div class="session-search-head"><b>搜索公式并加入笔记</b><button type="button" class="study-icon" data-action="session-search-close" aria-label="关闭搜索">' + icon('x', 18) + '</button></div>' +
    '<div class="session-search-target">加入当前笔记：<b>' + renderRich(cur.title) + '</b></div>' +
    '<input id="sessionSearchInput" class="session-search-input" type="search" placeholder="搜索名称、别名、符号、标签……" value="' + esc(ui.sessionSearch.q || '') + '" autocomplete="off">' +
    '<div id="sessionSearchResults" class="session-search-results">' + sessionSearchResultsHtml() + '</div>' +
    '<div class="session-search-foot">点击「＋加入笔记」会把这条公式追加到当前公式笔记，并立即保存。</div></div></div>';
}
async function appendNoteFormula(id) {
  const cur = currentSessionFormula(); const src = findFormula(id); if (!cur || !src || cur.id === src.id) return;
  const block = '\n\n【相关公式】' + src.title + '\n$' + src.latex + '$\n';
  const input = q('#detailNoteInput'); const base = input ? input.value : noteTextFor(cur.id);
  if (base.indexOf(block) >= 0 || base.indexOf(block.trim()) >= 0) return;
  const next = base.replace(/\s+$/, '') + block;
  const key = 'note:' + cur.id; if (ui.timers.has(key)) { clearTimeout(ui.timers.get(key)); ui.timers.delete(key); }
  if (input) input.value = next;
  refreshNotePreviews(cur.id, next);
  await persistNote(cur.id, next);
  const box = q('#sessionSearchResults'); if (box) box.innerHTML = sessionSearchResultsHtml();
}
function beginDictationPhase() {
  const batch = currentBatch(); if (!batch) { session.completed = true; session.endedAt = Date.now(); return; }
  const counts = batchCounts(batch, data.states);
  session.mode = 'dictation'; session.queue = [...counts.dictationPending]; session.revealed = false; session.selectedId = null; session.pending = null; session.question = null; session.detailTab = 'detail'; session.itemStartedAt = Date.now();
  if (!session.queue.length) { session.completed = true; session.endedAt = Date.now(); }
}
async function startLearnSession() {
  const now = Date.now(); const scope = planScopeKey(); let batch = activeBatchFrom((data.activeBatches || {})[scope], data.states);
  if (!batch) {
    const sel = selectNewCandidates(data.formulas, data.states, now, data.settings);
    if (!sel.candidates.length) { toast(sel.reason || '暂时没有可学的新公式'); return; }
    batch = startBatch(sel.candidates.map(f => f.id), now);
    for (const id of batch.formulaIds) await persistState(newLearningProgress(id, now, batch.id));
    data.activeBatches[scope] = batch; await db.saveActiveBatches(data.activeBatches);
  }
  const counts = batchCounts(batch, data.states);
  ui.sessionSearch = { open: false, q: '' };
  session = { kind: 'learn', scope, batchId: batch.id, mode: 'choice', queue: [...counts.choicePending], selectedId: null, pending: null, detailTab: 'detail', revealed: false, question: null, questionKind: null, completed: false, startedAt: now, itemStartedAt: now, endedAt: null, total: batch.formulaIds.length, stats: newSessionStats() };
  if (session.queue.length) prepareChoiceQuestion(); else beginDictationPhase();
  render(); window.scrollTo(0, 0);
}
async function startReviewSession() {
  const now = Date.now(); const scoped = subjectDailyCounts(data, now, data.settings.planSubject);
  const allowance = data.settings.dailyReviewLimit > 0 ? Math.max(0, data.settings.dailyReviewLimit - scoped.reviewedToday) : Infinity;
  const queue = buildReviewQueue(data.formulas, data.states, now, data.settings).slice(0, allowance === Infinity ? undefined : allowance);
  if (!queue.length) { toast(allowance === 0 ? '该学科今天的复习额度已用完，明天再来' : '现在没有到期的复习'); return; }
  const round = queue.slice(0, Math.max(1, Number(data.settings.reviewRoundSize) || 10)).map(x => x.formulaId);
  ui.sessionSearch = { open: false, q: '' };
  session = { kind: 'review', scope: planScopeKey(), mode: 'review-choice', queue: [...round], roundFormulaIds: [...round], selectedId: null, pending: null, detailTab: 'detail', revealed: false, question: null, questionKind: null, completed: false, startedAt: now, itemStartedAt: now, endedAt: null, total: round.length, stats: newSessionStats(), reviewMistakes: {}, undoStack: [] };
  prepareReviewChoiceQuestion();
  render(); window.scrollTo(0, 0);
}
function sessionAnswerHtml(f, opts = {}) {
  const others = (f.acceptedLatex || []).filter(x => x && x !== f.latex);
  const label = opts.label || '核对答案';
  return '<div class="answer-card ' + (opts.cls || '') + '">' +
    (opts.showTitle ? '<div class="answer-title">' + renderRich(f.title) + '</div>' : '') +
    '<div class="answer-label">' + esc(label) + '</div>' +
    '<div class="math-hero compact">' + renderMath(f.latex) + '</div>' +
    (others.length ? '<div class="answer-sub">等价写法</div><div class="answer-equiv">' + others.map((x, i) => '<div class="equiv-mini"><div class="equiv-math">' + renderMath(x) + '</div>' + (i === 0 && f.equivNotes ? '<div class="equiv-note">' + renderRich(f.equivNotes) + '</div>' : '') + '</div>').join('') + '</div>' : '') +
    (f.intuition ? '<div class="answer-block"><b>直观理解</b><div>' + renderRich(f.intuition) + '</div></div>' : '') +
    (f.symbols ? '<div class="answer-block"><b>符号与单位</b><div>' + renderRich(f.symbols) + '</div></div>' : '') +
    (f.conditions ? '<div class="answer-block warn"><b>适用条件</b><div>' + renderRich(f.conditions) + '</div></div>' : '') +
    (f.derivation ? '<div class="answer-block"><b>推导思路</b><div>' + renderRich(f.derivation) + '</div></div>' : '') +
    (f.commonMistakes ? '<div class="answer-block"><b>常见错误与易混点</b><div>' + renderRich(f.commonMistakes) + '</div></div>' : '') +
    (f.example ? '<div class="answer-block"><b>典型例题 / 情境</b><div>' + renderRich(f.example) + '</div></div>' : '') +
    (f.memoryTip ? '<div class="answer-block"><b>记忆线索</b><div>' + renderRich(f.memoryTip) + '</div></div>' : '') +
    (opts.actions === false ? '' : '<div class="answer-actions">' + btnHtml('查看完整讲解 ' + icon('right', 15), 'session-detail', 'link-btn', 'data-id="' + esc(f.id) + '"') + '</div>') +
  '</div>';
}
const DETAIL_TABS = [
  { id: 'notes', label: '笔记' },
  { id: 'detail', label: '详解' },
  { id: 'derive', label: '推导·例题' },
  { id: 'tips', label: '易错·技巧' }
];
const DETAIL_DEFAULT_TAB = 'detail';
function aiReviewBadge(f) {
  if (!f || !f.aiReview) return '';
  const label = f.aiReview === 'pass' ? 'AI复核·通过' : 'AI复核·已修订';
  return '<span class="badge ai-review" title="外部模型复核结果已应用，不等同于教材或教师审阅">' + label + '</span>';
}
function detailTabId() { const id = session && session.detailTab; return DETAIL_TABS.some(t => t.id === id) ? id : DETAIL_DEFAULT_TAB; }
function itemProgressHtml(f) {
  const p = progressOf(f.id); const k = Math.min(4, Number(p && p.streak) || 0);
  const tries = ((p && p.choiceAttempts) || 0) + ((p && p.choiceReveals) || 0);
  return '<div class="item-progress" aria-label="本条连续独立记住 ' + k + ' / 4，已练 ' + tries + ' 遍">' +
    '<span class="ip-label">本条连对</span><span class="ip-dots">' + [0, 1, 2, 3].map(i => '<i class="' + (i < k ? 'on' : '') + '"></i>').join('') + '</span>' +
    '<span class="ip-text"><b>' + k + ' / 4</b><em>已练 ' + tries + ' 遍</em></span></div>';
}
function detailBlock(title, value, cls = '') {
  return value ? '<div class="answer-block ' + cls + '"><b>' + esc(title) + '</b><div>' + renderRich(value) + '</div></div>' : '';
}
function detailPanelHtml(f, tab, opts = {}) {
  const missing = t => '<p class="missing">' + esc(t) + '</p>';
  if (tab === 'notes') {
    return '<div class="detail-note-panel"><label class="detail-note-label" for="detailNoteInput">我的笔记</label>' +
      '<textarea id="detailNoteInput" class="note-input detail-note" rows="10" data-note-input data-id="' + esc(f.id) + '" placeholder="写下自己的理解、记忆线索、适用条件提醒、老师补充的推导……">' + esc(noteTextFor(f.id)) + '</textarea>' +
      '<div class="note-preview-label">渲染预览</div><div class="note-preview rich" data-note-preview="' + esc(f.id) + '">' + notePreviewHtml(noteTextFor(f.id)) + '</div>' +
      '<div class="detail-note-foot"><span data-note-status="' + esc(f.id) + '">自动保存到本机</span><span>右滑回详解 · 输入后自动保存</span></div></div>';
  }
  if (tab === 'detail') {
    return (opts.showTitle !== false ? '<div class="answer-title">' + renderRich(f.title) + '</div>' : '') +
      '<div class="answer-label">公式与理解</div><div class="math-hero compact">' + renderMath(f.latex) + '</div>' +
      detailBlock('直观理解', f.intuition) + detailBlock('符号与单位', f.symbols) +
      detailBlock('适用条件', f.conditions, 'warn') + (f.equivNotes ? detailBlock('等价说明', f.equivNotes) : '');
  }
  if (tab === 'derive') {
    return '<div class="answer-label">推导与例题</div>' +
      (f.derivation ? detailBlock('推导思路', f.derivation) : missing('推导思路尚未补充，请以教材为准。')) +
      (f.example ? detailBlock('典型例题', f.example) : missing('典型例题尚未补充，请以教材或老师讲义为准。'));
  }
  return '<div class="answer-label">易错与记忆技巧</div>' +
    (f.commonMistakes ? detailBlock('常见错误与易混点', f.commonMistakes) : missing('常见错误暂未补充。')) +
    (f.memoryTip ? detailBlock('记忆线索', f.memoryTip) : '') +
    '<div class="answer-actions">' + btnHtml('查看完整资料卡 ' + icon('right', 15), 'session-detail', 'link-btn', 'data-id="' + esc(f.id) + '"') + '</div>';
}
function detailTabsHtml(f, opts = {}) {
  const active = detailTabId();
  const tabs = '<div class="detail-tabs" role="tablist" aria-label="公式详解分栏">' + DETAIL_TABS.map(t =>
    '<button type="button" role="tab" aria-selected="' + (t.id === active ? 'true' : 'false') + '" class="detail-tab' + (t.id === active ? ' active' : '') + '" data-action="detail-tab" data-tab="' + t.id + '">' + esc(t.label) + '</button>'
  ).join('') + '</div>';
  return tabs + '<div class="detail-scroll" tabindex="0" aria-label="公式详解内容，可上下滑动；左右滑动切换分栏"><div class="detail-panel" data-tab-panel="' + active + '">' + detailPanelHtml(f, active, opts) + '</div>' + (opts.footer || '') + '</div>';
}
function isSessionDetailOpen(s = session) {
  if (!s || s.completed) return false;
  if (s.mode === 'choice' || s.mode === 'review-choice') return !!s.pending;
  return !!s.revealed;
}
function flushNoteDraft() {
  const el = q('[data-note-input]'); if (!el) return;
  const id = el.dataset.id; const key = 'note:' + id;
  if (ui.timers.has(key)) {
    clearTimeout(ui.timers.get(key)); ui.timers.delete(key);
    persistNote(id, el.value).catch(err => { console.error(err); toast('笔记保存失败'); });
  }
}
function switchDetailTab(dir) {
  if (!isSessionDetailOpen(session)) return;
  const cur = Math.max(0, DETAIL_TABS.findIndex(t => t.id === detailTabId()));
  const next = cur + dir; if (next < 0 || next >= DETAIL_TABS.length) return;
  flushNoteDraft();
  session.detailTab = DETAIL_TABS[next].id;
  render();
  const sc = q('.detail-scroll'); if (sc) sc.scrollTop = 0;
}
function renderSession() {
  const s = session; if (!s) return renderToday();
  const f = currentSessionFormula();
  let total = s.total, done = 0, progressPercent = 0, progressText = '';
  if (s.kind === 'learn') {
    const batch = currentBatch(); const counts = batch ? batchCounts(batch, data.states) : null;
    if (s.mode === 'choice') {
      const ids = batch && Array.isArray(batch.formulaIds) ? batch.formulaIds : [];
      total = ids.length || s.total;
      let units = 0, passed = 0;
      for (const id of ids) { const p = progressOf(id); if (p) { units += Math.min(4, Number(p.streak) || 0); if (p.choicePassed) passed++; } }
      progressPercent = total ? Math.min(100, Math.round(units / (total * 4) * 100)) : 0;
      const curP = f ? progressOf(f.id) : null; const curStreak = Math.min(4, Number(curP && curP.streak) || 0);
      progressText = '通过 ' + passed + '/' + total + ' · 连对 ' + curStreak + '/4';
    } else {
      total = batch ? batch.formulaIds.length : s.total; done = s.completed ? total : (counts ? counts.done.length : 0);
      progressPercent = total ? Math.min(100, Math.round(done / total * 100)) : 0;
      progressText = '通过 ' + Math.min(done, total) + '/' + total;
    }
  } else {
    total = s.total;
    const dictDone = s.mode === 'review-dictation' ? Math.max(0, total - s.queue.length) : 0;
    const choiceDone = s.mode === 'review-dictation' ? total : Math.max(0, total - s.queue.length);
    progressPercent = total ? Math.min(100, Math.round((choiceDone + dictDone) / (total * 2) * 100)) : 0;
    progressText = '选 ' + choiceDone + '/' + total + ' · 默 ' + dictDone + '/' + total;
  }
  const title = s.kind === 'learn' ? (s.mode === 'choice' ? '新学公式' : '手写默写') : (s.mode === 'review-choice' ? '复习 · 四选一' : '复习 · 手写默写');
  const header = '<header class="study-top"><button class="study-icon" data-action="exit-session" aria-label="退出本轮">' + icon('left', 22) + '</button>' +
    '<div class="study-progress"><div class="sp-text"><b>' + title + '</b><span>' + esc(s.completed ? '已完成' : progressText) + '</span></div><div class="bar"><i style="--target:' + progressPercent + '%;width:' + progressPercent + '%"></i></div></div>' +
    '<div class="study-tools">' + (f && !s.completed ? (isSessionDetailOpen(s) ? '<button class="study-icon" data-action="session-search" aria-label="搜索公式并加入笔记">' + icon('search', 20) + '</button>' : '') + '<button class="study-icon" data-action="session-note" data-id="' + esc(f.id) + '" aria-label="这条公式的笔记">' + icon('note', 20) + '</button><button class="study-icon" data-action="session-feedback" aria-label="报错或反馈">' + icon('message', 20) + '</button>' : '<span class="topbar-spacer"></span>') + '</div></header>';
  if (s.completed) {
    const st = s.stats; const dur = Math.max(0, (s.endedAt || Date.now()) - s.startedAt);
    let statsHtml = '', message = '';
    if (s.kind === 'learn') {
      statsHtml = '<div class="sum-grid"><div><b>' + st.choiceCorrect + '</b><span>四选一答对</span></div><div><b>' + st.choiceWrong + '</b><span>四选一答错</span></div><div><b>' + st.dictationCorrect + '</b><span>默写正确</span></div><div><b>' + st.dictationWrong + '</b><span>默写重来</span></div></div>' + (st.choiceReveals ? '<p class="sum-extra">看答案 ' + st.choiceReveals + ' 次，不计独立正确。</p>' : '');
      message = '每条公式要连续 4 次独立答对并自评「记住了」，再完成整轮默写，才算学会一条。下一次复习将在下一个学习日 04:00 后按 1 → 2 → 4 → 7 → 15 → 30 → 60 天的阶梯出现；今天不安排当天复习。';
    } else {
      statsHtml = '<div class="sum-grid two"><div><b>' + st.reviewGood + '</b><span>写对了（通过）</span></div><div><b>' + (st.reviewDictationWrong || 0) + '</b><span>写错了（重来）</span></div></div>' + ((st.retryWrong || 0) ? '<p class="sum-extra">四选一阶段重做 ' + st.retryWrong + ' 次；选择答错或看答案会排到队尾，直到选对一次。</p>' : '');
      message = '复习不再要求四连对：四选一全部选对一次后进入手写默写，默写写对即通过；写错会排到队尾重来。本轮已通过 ' + st.reviewGood + ' 条。';
    }
    let moreReview = false;
    if (s.kind === 'review') {
      const nowDone = Date.now(); const scopedDone = subjectDailyCounts(data, nowDone, data.settings.planSubject);
      const allow = data.settings.dailyReviewLimit > 0 ? Math.max(0, data.settings.dailyReviewLimit - scopedDone.reviewedToday) : Infinity;
      moreReview = allow > 0 && buildReviewQueue(data.formulas, data.states, nowDone, data.settings).length > 0;
    }
    return '<div class="study-shell"><div class="study-top simple"><div class="study-title">' + (s.kind === 'learn' ? '新学完成' : '复习完成') + '</div></div><main class="study-main"><section class="session-complete"><div class="complete-mark">' + icon('check', 34) + '</div><span class="eyebrow">' + (s.kind === 'learn' ? 'LEARN COMPLETE' : 'REVIEW COMPLETE') + '</span><h1>' + (s.kind === 'learn' ? '这一轮，学会了。' : '这一轮，复习完了。') + '</h1><p class="complete-desc">' + message + '</p>' + statsHtml + '<div class="complete-time">本轮用时 ' + fmtSec(dur) + '</div><div class="complete-actions">' + btnHtml('返回今日', 'exit-session', 'primary') + (s.kind === 'learn' ? btnHtml('再学一组', 'start-learn', 'ghost') : (moreReview ? btnHtml('继续复习下一组', 'start-review', 'ghost') : '')) + '</div></section></main></div>';
  }
  if (!f) return '<div class="study-shell">' + header + '<main class="study-main"><div class="empty"><h3>这一轮的内容暂时不可用</h3><p>公式可能已被移除。退出后可以在今日计划重新开始。</p>' + btnHtml('返回今日', 'exit-session', 'primary') + '</div></main></div>';
  let main = '';
  if (s.mode === 'choice') {
    const qu = s.question;
    if (s.pending) {
      const pend = s.pending; const eligible = !pend.revealed && pend.correct;
      const tone = pend.revealed ? 'neutral' : (pend.correct ? 'ok' : 'warn');
      const rIcon = pend.revealed ? icon('book', 18) : (pend.correct ? icon('check', 18) : icon('x', 18));
      const rTitle = pend.revealed ? '你选择了看答案' : (pend.correct ? '选对了' : '选错了');
      const rDesc = pend.revealed
        ? '这次没有独立回忆出来，不计入连续正确；先看懂公式与讲解，本条稍后会重新出现。'
        : (pend.correct ? '你认出了正确的公式或名称。看完详解后，再诚实地评价这次是否真的想了起来。' : '正确答案已经在下面完整展示。看完后如实自评，本条会归零并排到本轮队尾重新出现。');
      const rateBtns = '<button class="btn good big" data-action="rate-choice" data-rating="remembered"><b>记住了</b><small>' + (eligible ? '独立想起，计一次正确' : '仅记录，不计独立正确') + '</small></button>' +
        '<button class="btn warn big" data-action="rate-choice" data-rating="fuzzy"><b>模糊</b><small>靠猜或提示才想起，稍后重现</small></button>' +
        '<button class="btn danger big" data-action="rate-choice" data-rating="unknown"><b>不认识</b><small>没想起来，稍后重现</small></button>';
      const noteText = eligible
        ? '只有自评「记住了」才计一次独立正确；「模糊」或「不认识」会打断这条的连续计数并排到队尾。'
        : '这次是选错或看了答案：即使看懂了也不计独立答对；本条会归零并在本轮队尾再次出现。';
      const footer = '<p class="sr-note">' + noteText + '</p>';
      main = '<section class="q-card choice-detail-card"><div class="detail-result ' + tone + '" role="status">' + rIcon + '<div><b>' + rTitle + '</b><span>' + rDesc + '</span></div></div>' +
        detailTabsHtml(f, { showTitle: true, footer }) +
        '<div class="self-rate choice-rate"><div class="sr-label">这次回忆得怎么样？</div><div class="sr-buttons three">' + rateBtns + '</div></div></section>';
    } else {
      const prompt = qu.kind === 'formula2name'
        ? '<div class="q-eyebrow">' + icon('search', 15) + ' 看公式，选名称</div><h1 class="q-title">这条公式在说什么？</h1>' + itemProgressHtml(f) + '<p class="q-sub">先在心里回忆，再选出最匹配的名称。</p><div class="prompt-math">' + renderMath(f.latex) + '</div>'
        : '<div class="q-eyebrow">' + icon('edit', 15) + ' 看名称，选公式</div><h1 class="q-title">' + renderRich(f.title) + '</h1>' + itemProgressHtml(f) + '<div class="q-meta">' + esc(f.subject + ' · ' + (f.chapter || '未分章节')) + '</div><p class="q-sub">先在心里回忆，再选出对应的公式。</p>';
      const options = qu.options.map(o => {
        if (qu.kind === 'formula2name') return '<button class="q-option" data-action="answer-choice" data-option="' + esc(o.id) + '"><span class="q-option-label">' + esc(o.text) + '</span></button>';
        return '<button class="q-option math-option" data-action="answer-choice" data-option="' + esc(o.id) + '"><span class="q-option-math">' + renderMath(o.latex) + '</span></button>';
      }).join('');
      const lookAnswer = '<div class="look-answer-row">' + btnHtml(icon('book', 16) + ' 看答案', 'reveal-choice', 'ghost') + '<span class="look-answer-hint">不会时可以直接看公式与详解；本条不计独立答对，稍后重现。</span></div>';
      main = '<section class="q-card choice-card">' + prompt + '<div class="q-options">' + options + '</div>' + lookAnswer + '</section>' +
        '<div class="study-tip">' + icon('lightbulb', 15) + ' <span>每条公式独立计连续正确次数。选对后先看完整详解，再自评「记住了 / 模糊 / 不认识」；只有真正独立想起并自评记住了，才计一次正确，连续 4 次通过后等待整轮默写。</span></div>';
    }
  } else if (s.mode === 'dictation') {
    const p = progressOf(f.id);
    const clue = f.intuition ? '<details class="clue clue-collapsible"><summary>查看含义 / 用途提示</summary><div class="clue-body">' + renderRich(f.intuition) + '</div></details>' : '';
    const promptBase = '<div class="q-eyebrow">' + icon('edit', 15) + ' 手写默写 · 先在纸上写出来再核对</div><h1 class="q-title">' + renderRich(f.title) + '</h1><div class="q-meta">' + esc(f.subject + ' · ' + (f.chapter || '未分章节')) + '</div><p class="q-sub">不看公式，把它完整地默写出来。</p>';
    if (!s.revealed) {
      main = '<section class="q-card dictate-card">' + promptBase + clue +
        '<div class="dictate-zone"><div class="dz-icon">' + icon('edit', 22) + '</div><div><b>在纸上或心里默写</b><span>本工具不做手写识别，请如实对照答案自评。</span></div></div><div class="dictate-actions">' + btnHtml(icon('check', 18) + ' 看答案', 'reveal-answer', 'primary big') + '</div></section>' +
        '<div class="study-tip">' + icon('lightbulb', 15) + ' <span>' + (p && p.dictationMisses ? '这条已经默错 ' + p.dictationMisses + ' 次；慢一点，对照答案找出错在符号、系数还是适用条件。' : '默写通过才算今日学会；如果记错，会排到本轮队尾重来，不会扣掉四选一的成绩。') + '</span></div>';
    } else {
      const btns = '<button class="btn primary big" data-action="dictation-self" data-correct="1"><b>默写正确</b><small>公式与关键符号都写对了</small></button><button class="btn danger big" data-action="dictation-self" data-correct="0"><b>记错了</b><small>写不出、写错符号或条件；排到队尾再默</small></button>';
      main = '<section class="q-card review-reveal-card">' + detailTabsHtml(f, { showTitle: true, footer: '<p class="sr-note">请如实自评：默写判错不会重置四选一已通过的四连对，但会排到默写队尾重来。</p>' }) +
        '<div class="self-rate choice-rate review-rate"><div class="sr-label">对照答案，你刚才默写得怎么样？</div><div class="sr-buttons two">' + btns + '</div></div></section>';
    }
  } else if (s.mode === 'review-choice') {
    const qu = s.question;
    if (s.pending) {
      const pend = s.pending; const tone = pend.revealed ? 'neutral' : (pend.correct ? 'ok' : 'warn');
      const rIcon = pend.revealed ? icon('book', 18) : (pend.correct ? icon('check', 18) : icon('x', 18));
      const rTitle = pend.revealed ? '你选择了看答案' : (pend.correct ? '选对了' : '选错了');
      const rDesc = pend.revealed ? '这次没有独立选出来，本条已排到本轮四选一的队尾，稍后还要再选一次。' : (pend.correct ? '这条已经在本轮四选一里选对一次。看完详解后继续下一条。' : '正确答案已经在下面完整展示；本条会排到本轮四选一的队尾，直到选对一次。');
      const enterDictation = s.queue.length <= 1 && !pend.revealed && pend.correct;
      const footer = '<p class="sr-note">四选一阶段只需选对一次，不要求连续答对。本轮全部公式都选对后，统一进入手写默写。</p>';
      main = '<section class="q-card choice-detail-card"><div class="detail-result ' + tone + '" role="status">' + rIcon + '<div><b>' + rTitle + '</b><span>' + rDesc + '</span></div></div>' +
        detailTabsHtml(f, { showTitle: true, footer }) +
        '<div class="review-next-row">' + btnHtml(icon('right', 17) + (enterDictation ? '开始默写' : '继续下一条'), 'continue-review-choice', 'primary big') + '</div></section>';
    } else {
      const p = progressOf(f.id);
      const stageText = p && p.status === 'stable' ? '稳定抽检' : (p && p.reviewStage >= 0 ? '当前档 ' + (p.reviewStage + 1) + ' / ' + data.settings.intervals.length : '复习');
      const prompt = qu.kind === 'formula2name'
        ? '<div class="q-eyebrow">' + icon('search', 15) + ' 间隔复习 · 看公式，选名称 · ' + esc(stageText) + '</div><h1 class="q-title">这条公式在说什么？</h1><p class="q-sub">先在心里回忆，再选出最匹配的名称；答错或看答案会排到本轮队尾。</p><div class="prompt-math">' + renderMath(f.latex) + '</div>'
        : '<div class="q-eyebrow">' + icon('edit', 15) + ' 间隔复习 · 看名称，选公式 · ' + esc(stageText) + '</div><h1 class="q-title">' + renderRich(f.title) + '</h1><div class="q-meta">' + esc(f.subject + ' · ' + (f.chapter || '未分章节')) + '</div><p class="q-sub">先在心里回忆，再选出对应的公式；答错或看答案会排到本轮队尾。</p>';
      const options = qu.options.map(o => {
        if (qu.kind === 'formula2name') return '<button class="q-option" data-action="answer-choice" data-option="' + esc(o.id) + '"><span class="q-option-label">' + esc(o.text) + '</span></button>';
        return '<button class="q-option math-option" data-action="answer-choice" data-option="' + esc(o.id) + '"><span class="q-option-math">' + renderMath(o.latex) + '</span></button>';
      }).join('');
      const lookAnswer = '<div class="look-answer-row">' + btnHtml(icon('book', 16) + ' 看答案', 'reveal-choice', 'ghost') + '<span class="look-answer-hint">不会时可直接看公式与详解；本条会排到队尾再选。</span></div>';
      main = '<section class="q-card choice-card">' + prompt + '<div class="q-options">' + options + '</div>' + lookAnswer + '</section>' +
        '<div class="study-tip">' + icon('lightbulb', 15) + ' <span>这一轮先四选一，再整轮默写。四选一只需每条选对一次，不要求连对；全部选对一次后进入手写默写，默写写对即通过。</span></div>';
    }
  } else if (s.mode === 'review-dictation') {
    const p = progressOf(f.id);
    const clue = f.intuition ? '<details class="clue clue-collapsible"><summary>查看含义 / 用途提示</summary><div class="clue-body">' + renderRich(f.intuition) + '</div></details>' : '';
    const promptBase = '<div class="q-eyebrow">' + icon('edit', 15) + ' 间隔复习 · 手写默写 · 先在纸上写出来再核对</div><h1 class="q-title">' + renderRich(f.title) + '</h1><div class="q-meta">' + esc(f.subject + ' · ' + (f.chapter || '未分章节')) + '</div><p class="q-sub">不看公式，把它完整地默写出来；写对即通过，写错会排到队尾重来。</p>';
    if (!s.revealed) {
      main = '<section class="q-card dictate-card review-card">' + promptBase + clue +
        '<div class="dictate-zone"><div class="dz-icon">' + icon('edit', 22) + '</div><div><b>在纸上或心里默写</b><span>这里显示的是名称与提示而不是公式；请先完整默写，再核对答案。</span></div></div><div class="dictate-actions">' + btnHtml(icon('check', 18) + ' 看答案', 'reveal-answer', 'primary big') + '</div></section>' +
        '<div class="study-tip">' + icon('lightbulb', 15) + ' <span>' + (p && p.accelerate ? '这条之前有过失误，之后会安排得更早，先把这次写稳。' : '这一轮四选一已经全部选对；默写写对了通过并升一档，写错了排到队尾重来。') + '</span></div>';
    } else {
      const btns = '<button class="btn primary big" data-action="review-dictate" data-correct="1"><b>写对了</b><small>公式与关键符号都写对了，通过</small></button><button class="btn danger big" data-action="review-dictate" data-correct="0"><b>写错了</b><small>写不出、写错符号或条件；排到队尾再默</small></button>';
      main = '<section class="q-card review-reveal-card">' + detailTabsHtml(f, { showTitle: true, footer: '<p class="sr-note">复习只分两档：写对了通过并升一档；写错了排到队尾重来，并让之后的复习提前安排。</p>' }) +
        '<div class="self-rate choice-rate review-rate"><div class="sr-label">对照答案，你刚才默写得怎么样？</div><div class="sr-buttons two">' + btns + '</div></div></section>';
    }
  }
  const locked = isSessionDetailOpen(s);
  const canUndo = s.kind === 'learn' && s.mode === 'choice' && Array.isArray(s.undoStack) && s.undoStack.length > 0;
  const undoHtml = canUndo ? '<div class="study-undo-row"><button type="button" class="btn ghost small" data-action="undo-last">' + icon('left', 15) + ' 撤回上一条</button><span>仅新学四选一可用 · 保留最近 5 步</span></div>' : '';
  return '<div class="study-shell' + (locked ? ' detail-locked' : '') + '">' + header + undoHtml + '<main class="study-main">' + main + '</main>' + sessionSearchHtml() + '</div>';
}
// ================= 笔记 / 错题自动保存 =================
function scheduleSave(key, fn) { clearTimeout(ui.timers.get(key)); ui.timers.set(key, setTimeout(async () => { ui.timers.delete(key); try { await fn(); } catch (e) { console.error(e); toast('保存失败，请重试'); } }, 450)); }
async function persistNote(id, content) {
  const text = String(content ?? '');
  const now = Date.now();
  if (!text.trim()) { delete data.notes[id]; await db.deleteOne('notes', id); }
  else { const note = { id, content: text, updatedAt: now }; data.notes[id] = note; await db.putOne('notes', note); }
  qa('[data-note-status="' + id + '"]').forEach(el => { el.textContent = '已保存 ' + fmtHM(now); });
  refreshNotePreviews(id, text);
}
async function persistMistakeNote(id, note) {
  const m = data.mistakes.find(x => x.id === id); if (!m) return; m.note = String(note ?? ''); m.updatedAt = Date.now(); await db.putOne('mistakes', m);
}
function refreshPlanChapters() {
  const sel = q('#setSubject'); const ch = q('#setChapter'); if (!sel || !ch) return;
  const subject = sel.value; const list = chaptersOf(subject); const pref = storedPlanPrefs(subject);
  const want = list.includes(pref.planChapter) ? pref.planChapter : '';
  ch.innerHTML = '<option value="">全部章节</option>' + list.map(c => '<option value="' + esc(c) + '" ' + (c === want ? 'selected' : '') + '>' + esc(c) + '</option>').join(''); ch.value = want;
  const orderSel = q('#setOrder'); if (orderSel) orderSel.value = pref.planOrder === 'random' ? 'random' : 'sequential';
}

// ================= 提醒 =================
async function checkReminder() {
  const s = data.settings; if (!s.reminderEnabled || !document.visibilityState || document.visibilityState !== 'visible') return;
  const now = Date.now(); if (fmtHM(now) < s.reminderTime) return;
  const todayKey = studyDayKey(now); if (s.lastReminderDate === todayKey) return;
  const batch = currentBatch(); const counts = batch ? batchCounts(batch, data.states) : null;
  const newRemaining = counts ? counts.choicePending.length + counts.dictationPending.length : selectNewCandidates(data.formulas, data.states, now, s).candidates.length;
  const scoped = subjectDailyCounts(data, now, s.planSubject); const allow = s.dailyReviewLimit > 0 ? Math.max(0, s.dailyReviewLimit - scoped.reviewedToday) : Infinity;
  const allReview = buildReviewQueue(data.formulas, data.states, now, s).length; const reviewRemaining = allow === Infinity ? allReview : Math.min(allReview, allow);
  if (newRemaining + reviewRemaining <= 0) return;
  const next = { ...s, lastReminderDate: todayKey }; await persistSettings(next);
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try { new Notification('拾式 · 学习提醒', { body: '今天还有 ' + (newRemaining + reviewRemaining) + ' 条待完成：新学 ' + newRemaining + ' · 复习 ' + reviewRemaining + '。', tag: 'shiyi-reminder' }); } catch (e) { /* 某些浏览器只允许 Service Worker 通知，忽略并保留站内提醒 */ }
  }
  if (route.name === 'today' && !session) render();
}

// ================= 事件与动作 =================
async function onActionClick(e) {
  const btn = e.target.closest('[data-action]'); if (!btn || btn.disabled) return;
  const action = btn.dataset.action; const now = Date.now();
  try {
    if (action === 'check-update') { await checkForUpdates(true); return; }
    if (action === 'apply-update') { await applyAppUpdate(); return; }
    if (action === 'dismiss-update') { ui.updateAvailable = false; ui.updateDismissed = true; const el = q('#updateBanner'); if (el) el.hidden = true; return; }
    if (action === 'nav') { const r = btn.dataset.route || 'today'; session = null; ui.feedbackFromSession = false; navigate('#/' + r + (btn.dataset.focusSearch ? '?focus=1' : '')); return; }
    if (action === 'open-library-pending') { session = null; navigate('#/library'); return; }
    if (action === 'go-back') {
      if (route.query.get('from') === 'session' && session) {
        if (route.name === 'feedback') { if (history.length > 1) history.back(); else navigate('#/today'); return; }
        navigate('#/today'); return;
      }
      if (history.length > 1) history.back(); else navigate('#/today'); return;
    }
    if (action === 'back-to-library') { session = null; navigate('#/library'); return; }
    if (action === 'back-to-me') { navigate('#/me'); return; }
    if (action === 'open-formula') { session = null; if (btn.dataset.id) navigate('#/formula/' + encodeURIComponent(btn.dataset.id)); return; }
    if (action === 'open-note') { if (btn.dataset.id) navigate('#/note/' + encodeURIComponent(btn.dataset.id)); return; }
    if (action === 'open-editor') { navigate('#/editor' + (btn.dataset.id ? '/' + encodeURIComponent(btn.dataset.id) : '')); return; }
    if (action === 'cancel-editor') { const id = route.id; navigate(id ? '#/formula/' + encodeURIComponent(id) : '#/library'); return; }
    if (action === 'open-editor-new') { navigate('#/editor'); return; }
    if (action === 'clear-search') { ui.lib.q = ''; const input = q('#libSearch'); if (input) { input.value = ''; input.focus(); } updateLibraryResults(); return; }
    if (action === 'clear-lib-filters') { ui.lib = { q: '', subject: '', chapter: '', tag: '', audit: '' }; render(); return; }
    if (action === 'formula-feedback') { const f = findFormula(btn.dataset.id); feedbackContext = { formulaId: btn.dataset.id, formulaTitle: f ? f.title : '', mode: 'detail' }; navigate('#/feedback' + (route.query.get('from') === 'session' && session ? '?from=session' : '')); return; }
    if (action === 'fb-clear-context') { feedbackContext = null; render(); return; }
    if (action === 'submit-feedback') {
      const text = (q('#fbText') ? q('#fbText').value : '').trim(); const category = q('#fbCategory') ? q('#fbCategory').value : '其他';
      if (!text) { toast('请先写下具体问题或建议'); if (q('#fbText')) q('#fbText').focus(); return; }
      const ctx = feedbackContext ? { ...feedbackContext } : null; const f = ctx && ctx.formulaId ? findFormula(ctx.formulaId) : null;
      const fb = { id: uid('fb'), at: now, category, text, formulaId: ctx ? (ctx.formulaId || null) : null, formulaTitle: f ? f.title : '', context: ctx, appVersion: 2 };
      await db.putOne('feedback', fb); data.feedback.unshift(fb); feedbackContext = null; toast('反馈已保存在本机，可导出后发给维护者'); render(); return;
    }
    if (action === 'mistake-type') {
      const m = data.mistakes.find(x => String(x.id) === String(btn.dataset.id)); if (!m) return; const type = btn.dataset.type; if (!Array.isArray(m.errorTypes)) m.errorTypes = [];
      if (m.errorTypes.includes(type)) m.errorTypes = m.errorTypes.filter(t => t !== type); else m.errorTypes.push(type);
      await db.putOne('mistakes', m); btn.classList.toggle('active'); return;
    }
    if (action === 'mistake-resolve') {
      const m = data.mistakes.find(x => String(x.id) === String(btn.dataset.id)); if (!m) return; const resolved = btn.dataset.resolved === '1';
      m.resolved = resolved; m.resolvedAt = resolved ? now : null; await db.putOne('mistakes', m); toast(resolved ? '已移出待巩固' : '已重新加入待巩固'); render(); return;
    }
    if (action === 'switch-subject') { await switchSubject(btn.dataset.subject || ''); return; }
    if (action === 'start-learn') { await startLearnSession(); return; }
    if (action === 'start-review') { await startReviewSession(); return; }
    if (action === 'return-to-session') { ui.feedbackFromSession = false; if (session) { if (location.hash === '#/today' || !location.hash || route.name === 'feedback') navigate('#/today'); else render(); } else if (history.length > 1) history.back(); else navigate('#/today'); window.scrollTo(0, 0); return; }
    if (action === 'exit-session') { session = null; ui.feedbackFromSession = false; if (location.hash === '#/today' || !location.hash) render(); else navigate('#/today'); window.scrollTo(0, 0); return; }
    if (action === 'detail-tab') {
      if (!session || !isSessionDetailOpen(session)) return;
      const tab = btn.dataset.tab; if (!DETAIL_TABS.some(t => t.id === tab)) return;
      flushNoteDraft(); session.detailTab = tab; render(); const sc = q('.detail-scroll'); if (sc) sc.scrollTop = 0; return;
    }
    if (action === 'session-note') {
      if (session && isSessionDetailOpen(session)) { flushNoteDraft(); session.detailTab = 'notes'; render(); const sc = q('.detail-scroll'); if (sc) sc.scrollTop = 0; return; }
      const id = btn.dataset.id || (currentSessionFormula() && currentSessionFormula().id); if (id) navigate('#/note/' + encodeURIComponent(id) + '?from=session'); return;
    }
    if (action === 'session-detail') { const id = btn.dataset.id || (currentSessionFormula() && currentSessionFormula().id); if (id) navigate('#/formula/' + encodeURIComponent(id) + '?from=session'); return; }
    if (action === 'session-feedback') {
      const f = currentSessionFormula(); const qkind = session && session.question ? session.question.kind : session ? session.questionKind : null;
      const pend = session && session.pending ? session.pending : null;
      feedbackContext = { formulaId: f ? f.id : null, formulaTitle: f ? f.title : '', mode: session ? session.mode : '', questionKind: qkind || null, selectedId: pend ? pend.selectedId : (session && session.selectedId ? session.selectedId : null), correctId: pend ? pend.correctId : (session && session.question ? session.question.correctId : null), stage: pend ? 'choice-detail' : 'question' };
      navigate('#/feedback?from=session'); return;
    }
    if (action === 'session-search') { if (session && isSessionDetailOpen(session)) { ui.sessionSearch = { open: true, q: '' }; render(); setTimeout(() => { const el = q('#sessionSearchInput'); if (el) el.focus(); }, 0); } return; }
    if (action === 'session-search-close') { ui.sessionSearch = { open: false, q: '' }; render(); return; }
    if (action === 'append-note-formula') { await appendNoteFormula(btn.dataset.id); return; }
    if (action === 'undo-last') {
      if (!session || session.kind !== 'learn' || session.mode !== 'choice') return;
      if (await undoLastLearnChoice()) { render(); window.scrollTo(0, 0); }
      return;
    }
    if (action === 'answer-choice') {
      if (!session || !['choice', 'review-choice'].includes(session.mode) || session.pending || !session.question) return;
      const opt = btn.dataset.option; if (!session.question.options.some(o => o.id === opt)) return;
      const correct = opt === session.question.correctId;
      session.pending = { selectedId: opt, correct, revealed: false, correctId: session.question.correctId, questionKind: session.question.kind };
      session.selectedId = opt; session.detailTab = 'detail';
      render(); window.scrollTo(0, 0); return;
    }
    if (action === 'reveal-choice') {
      if (!session || !['choice', 'review-choice'].includes(session.mode) || session.pending || !session.question) return;
      session.pending = { selectedId: null, correct: false, revealed: true, correctId: session.question.correctId, questionKind: session.question.kind };
      session.selectedId = null; session.detailTab = 'detail';
      render(); window.scrollTo(0, 0); return;
    }
    if (action === 'continue-review-choice') {
      if (!session || session.mode !== 'review-choice' || !session.pending) return;
      const pend = session.pending; const f = currentSessionFormula(); if (!f) return;
      const elapsedMs = Math.max(0, now - (session.itemStartedAt || now));
      await persistLog(newLog(pend.revealed ? 'choice_reveal' : 'choice', f, {
        correct: !pend.revealed && !!pend.correct, selectedId: pend.selectedId || null, correctId: pend.correctId || null,
        questionKind: pend.questionKind || null, revealed: !!pend.revealed, independent: false, sessionMode: 'review', elapsedMs
      }));
      const selectedCorrect = !pend.revealed && !!pend.correct;
      if (selectedCorrect) { session.stats.reviewChoiceCorrect++; }
      else {
        session.stats.retryWrong++;
        const p0 = progressOf(f.id);
        if (p0) { const marked = markAccelerate(p0, now); if (marked !== p0) await persistState(marked); }
        await upsertMistake(f, 'choice', { questionKind: pend.questionKind || null, sessionMode: 'review' });
        session.reviewMistakes[f.id] = (session.reviewMistakes[f.id] || 0) + 1;
      }
      session.queue.shift();
      if (!selectedCorrect) session.queue.push(f.id);
      session.pending = null; session.selectedId = null; session.question = null; session.questionKind = null; session.detailTab = 'detail';
      ui.sessionSearch = { open: false, q: '' };
      if (!session.queue.length) beginReviewDictationPhase(); else prepareReviewChoiceQuestion();
      render(); window.scrollTo(0, 0); return;
    }
    if (action === 'rate-choice') {
      if (!session || session.kind !== 'learn' || session.mode !== 'choice' || !session.pending) return;
      const rating = btn.dataset.rating; if (!SELF_RATINGS.includes(rating)) return;
      const pend = session.pending; const f = currentSessionFormula(); if (!f) return;
      const undo = captureLearnUndo(f);
      const p0 = progressOf(f.id) || newLearningProgress(f.id, now, session.batchId);
      const p1 = recordChoiceOutcome(p0, { correct: !!pend.correct, rating, revealed: !!pend.revealed }, now);
      await persistState(p1);
      const independent = !pend.revealed && pend.correct && rating === 'remembered';
      const entry = newLog(pend.revealed ? 'choice_reveal' : 'choice', f, {
        correct: !pend.revealed && !!pend.correct, selectedId: pend.selectedId || null, correctId: pend.correctId || null,
        questionKind: pend.questionKind || null, rating, revealed: !!pend.revealed, independent,
        streakAfter: p1.streak, choicePassed: p1.choicePassed, elapsedMs: Math.max(0, now - (session.itemStartedAt || now))
      });
      await persistLog(entry); undo.logId = entry.id;
      if (pend.revealed) session.stats.choiceReveals++;
      else if (pend.correct) { session.stats.choiceCorrect++; if (independent) session.stats.choiceRemembered++; }
      else { session.stats.choiceWrong++; await upsertMistake(f, 'choice', { questionKind: pend.questionKind }); }
      session.queue.shift();
      if (!(independent && p1.choicePassed)) session.queue.push(f.id);
      session.pending = null; session.selectedId = null; session.question = null; session.questionKind = null; session.detailTab = 'detail';
      if (!Array.isArray(session.undoStack)) session.undoStack = [];
      session.undoStack.push(undo);
      if (session.undoStack.length > 5) session.undoStack.splice(0, session.undoStack.length - 5);
      ui.sessionSearch = { open: false, q: '' };
      if (!session.queue.length) beginDictationPhase(); else prepareChoiceQuestion();
      render(); window.scrollTo(0, 0); return;
    }
    if (action === 'reveal-answer') {
      if (session && ['dictation', 'review-dictation'].includes(session.mode)) {
        session.revealed = true; session.detailTab = 'detail'; ui.sessionSearch = { open: false, q: '' };
        render(); window.scrollTo(0, 0);
      }
      return;
    }
    if (action === 'dictation-self') {
      if (!session || session.mode !== 'dictation' || !session.revealed) return; const f = currentSessionFormula(); const p0 = progressOf(f.id); if (!p0) return; const correct = btn.dataset.correct === '1'; const elapsedMs = Math.max(0, now - (session.itemStartedAt || now));
      if (correct) {
        const p1 = recordDictationCorrect(p0, now, data.settings); await persistState(p1);
        await persistLog(newLog('dictation', f, { correct: true, elapsedMs, learnedDayKey: p1.learnedDayKey, dueDayKey: p1.dueDayKey }));
        session.stats.dictationCorrect++; session.queue.shift();
      } else {
        const p1 = recordDictationWrong(p0, now); await persistState(p1);
        await persistLog(newLog('dictation', f, { correct: false, elapsedMs, misses: p1.dictationMisses }));
        session.stats.dictationWrong++; await upsertMistake(f, 'dictation'); session.queue.shift(); session.queue.push(f.id);
      }
      session.revealed = false; session.detailTab = 'detail'; session.itemStartedAt = Date.now(); ui.sessionSearch = { open: false, q: '' };
      if (!session.queue.length) { session.completed = true; session.endedAt = Date.now(); const scope = session.scope != null ? session.scope : planScopeKey(); delete data.activeBatches[scope]; await db.saveActiveBatches(data.activeBatches); }
      render(); window.scrollTo(0, 0); return;
    }
    if (action === 'review-dictate') {
      if (!session || session.mode !== 'review-dictation' || !session.revealed) return;
      const f = currentSessionFormula(); const p0 = progressOf(f.id); if (!f || !p0) return;
      const correct = btn.dataset.correct === '1'; const elapsedMs = Math.max(0, now - (session.itemStartedAt || now));
      if (correct) {
        const p1 = reviewGrade(p0, 'good', now, data.settings); await persistState(p1);
        await persistLog(newLog('review', f, { grade: 'good', correct: true, retry: false, elapsedMs, stageBefore: p0.reviewStage, stageAfter: p1.reviewStage, dueDayKey: p1.dueDayKey, statusAfter: p1.status, intervalDays: p1.currentIntervalDays, sessionMode: 'review' }));
        session.stats.reviewGood++; session.queue.shift();
      } else {
        const p1 = markAccelerate(p0, now); if (p1 !== p0) await persistState(p1);
        await persistLog(newLog('dictation', f, { correct: false, elapsedMs, sessionMode: 'review', reviewStage: p0.reviewStage, accelerated: true }));
        session.stats.reviewDictationWrong++; await upsertMistake(f, 'dictation', { sessionMode: 'review' });
        session.queue.shift(); session.queue.push(f.id);
      }
      session.revealed = false; session.detailTab = 'detail'; session.itemStartedAt = Date.now(); ui.sessionSearch = { open: false, q: '' };
      if (!session.queue.length) { session.completed = true; session.endedAt = Date.now(); }
      render(); window.scrollTo(0, 0); return;
    }
    if (action === 'save-formula') {
      const val = id => { const el = q('#' + id); return el ? el.value : ''; };
      const existing = btn.dataset.id ? findFormula(btn.dataset.id) : null; const highRisk = q('#edHighRisk') && q('#edHighRisk').checked;
      const raw = { id: existing ? existing.id : '', title: val('edTitle').trim(), subject: val('edSubject').trim(), course: val('edCourse').trim(), chapter: val('edChapter').trim(), section: val('edSection').trim(), tags: val('edTags'), aliases: val('edAliases'), highRisk, latex: val('edLatex').trim(), acceptedLatex: val('edAccepted'), symbols: val('edSymbols').trim(), conditions: val('edConditions').trim(), intuition: val('edIntuit').trim(), equivNotes: val('edEquivNotes').trim(), derivation: val('edDeriv').trim(), commonMistakes: val('edMistakes').trim(), example: val('edExample').trim(), memoryTip: val('edTip').trim(), related: val('edRelated'), source: val('edSource').trim(), auditStatus: val('edAudit'), isSeed: false, version: existing ? (existing.version || 1) + 1 : 1, updatedAt: new Date(now).toISOString() };
      const maxOrder = data.formulas.reduce((m, f) => Math.max(m, Number(f.order) || 0), 0);
      const res = normalizeFormula(raw, { validateLatex, createId: () => uid('U'), order: existing ? existing.order : maxOrder + 1, nowIso: new Date(now).toISOString() });
      const errBox = q('#editorErrors');
      if (res.errors.length) { if (errBox) { errBox.hidden = false; errBox.innerHTML = '<b>无法保存，请先修正：</b><ul>' + res.errors.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul>'; errBox.scrollIntoView({ block: 'center', behavior: 'smooth' }); } return; }
      const formula = res.formula;
      await db.putOne('formulas', formula);
      const idx = data.formulas.findIndex(f => f.id === formula.id); if (idx >= 0) data.formulas[idx] = formula; else data.formulas.push(formula);
      data.formulas.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
      toast(res.warnings.length ? '已保存（提示：' + res.warnings[0] + '）' : '公式已保存到本机'); navigate('#/formula/' + encodeURIComponent(formula.id)); return;
    }
    if (action === 'save-settings') {
      const val = id => { const el = q('#' + id); return el ? el.value : ''; }; const chk = id => !!(q('#' + id) && q('#' + id).checked);
      const rawInts = val('setIntervals').split(/[,，\s]+/).map(x => Number(x.trim())).filter(x => Number.isFinite(x) && x >= 1 && x <= 365).map(x => Math.round(x));
      const ints = Array.from(new Set(rawInts)).sort((a, b) => a - b);
      if (ints.length < 2) { toast('间隔阶梯至少需要两档有效整数（1–365 天）'); const el = q('#setIntervals'); if (el) el.focus(); return; }
      if (ints.length > 12) { toast('间隔阶梯最多 12 档'); return; }
      const subject = val('setSubject'); let chapter = val('setChapter'); if (!chaptersOf(subject).includes(chapter)) chapter = '';
      const order = val('setOrder') === 'random' ? 'random' : 'sequential';
      const prefs = { ...(data.settings.subjectPlans || {}) }; prefs[planPrefKey(subject)] = { planChapter: chapter, planOrder: order };
      const raw = { ...data.settings, planSubject: subject, planChapter: chapter, planOrder: order, subjectPlans: prefs, dailyNewLimit: val('setDailyNew'), roundSize: val('setRoundSize'), reviewRoundSize: val('setReviewRound'), dailyReviewLimit: val('setDailyReview'), dailyMinutes: val('setMinutes'), pauseNewWhenBacklog: chk('setPauseNew'), intervals: ints, stableMinDays: val('setStableMin'), stableMaxDays: val('setStableMax'), reminderEnabled: chk('setReminderEnabled'), reminderTime: val('setReminderTime') || '20:00' };
      const next = normalizeSettings(raw);
      if (next.stableMaxDays < next.stableMinDays) { toast('稳定抽检最大间隔不能小于最小间隔'); return; }
      if (Number.isFinite(Number(raw.stableMinDays)) && Number(raw.stableMinDays) < ints[ints.length - 1]) { toast('进入稳定抽检的最小间隔不能小于阶梯最后一档（' + ints[ints.length - 1] + ' 天）'); return; }
      await persistSettings(next); toast('设置已保存，各学科进度与未完成轮次均保留'); render(); return;
    }
    if (action === 'default-settings') {
      const set = (id, v) => { const el = q('#' + id); if (el) el.value = v; }; const chk = (id, v) => { const el = q('#' + id); if (el) el.checked = v; };
      const d = DEFAULT_SETTINGS; set('setDailyNew', d.dailyNewLimit); set('setRoundSize', d.roundSize); set('setReviewRound', d.reviewRoundSize); set('setDailyReview', d.dailyReviewLimit); set('setMinutes', d.dailyMinutes); chk('setPauseNew', d.pauseNewWhenBacklog); set('setIntervals', d.intervals.join(', ')); set('setStableMin', d.stableMinDays); set('setStableMax', d.stableMaxDays);
      toast('已填入默认学习量、计划顺序与复习参数，点“保存设置”后生效'); return;
    }
    if (action === 'enable-notify') {
      const status = q('#notifyStatus'); if (!('Notification' in window)) { if (status) status.textContent = '当前浏览器不支持系统通知，将只使用站内提醒。'; toast('当前浏览器不支持系统通知'); return; }
      try { const perm = await Notification.requestPermission(); if (status) status.textContent = perm === 'granted' ? '已允许系统通知；仍需页面打开时才能提醒。' : perm === 'denied' ? '通知权限被拒绝，可在浏览器站点设置中重新开启；站内提醒仍可用。' : '尚未授予通知权限。'; toast(perm === 'granted' ? '已允许通知；记得保存并开启学习提醒' : '未获得通知权限，可继续使用站内提醒'); } catch (e) { toast('无法申请通知权限'); }
      return;
    }
    if (action === 'export-backup') {
      const backup = { kind: 'backup', app: APP_ID, schemaVersion: SCHEMA_VERSION, exportedAt: new Date(now).toISOString(), formulas: data.formulas, settings: data.settings, states: data.states, logs: data.logs, mistakes: data.mistakes, notes: data.notes, feedback: data.feedback, activeBatch: currentBatch() || null, activeBatches: data.activeBatches };
      downloadText('拾式-完整备份-' + fmtDate(now) + '.json', JSON.stringify(backup, null, 2), 'application/json'); toast('已导出完整备份，请妥善保存'); return;
    }
    if (action === 'export-formulas-json') { downloadText('拾式-公式-' + fmtDate(now) + '.json', JSON.stringify(data.formulas, null, 2), 'application/json'); toast('已导出 ' + data.formulas.length + ' 条公式'); return; }
    if (action === 'export-formulas-md') { downloadText('拾式-公式-' + fmtDate(now) + '.md', formulasToMarkdown(data.formulas), 'text/markdown;charset=utf-8'); toast('已导出 Markdown'); return; }
    if (action === 'export-feedback') { downloadText('拾式-反馈记录-' + fmtDate(now) + '.json', JSON.stringify({ kind: 'feedback', app: APP_ID, exportedAt: new Date(now).toISOString(), feedback: data.feedback }, null, 2), 'application/json'); toast('已导出反馈记录'); return; }
    if (action === 'confirm-import-formulas') {
      if (!importPreview || !importPreview.ok || importPreview.kind === 'backup') return; const mode = q('#importMode') ? q('#importMode').value : 'skip'; const merged = mergeFormulaLists(data.formulas, importPreview.formulas, mode);
      await db.putMany('formulas', merged.formulas); data.formulas = merged.formulas; importPreview = null; toast('已导入：新增 ' + merged.added + ' 条，覆盖 ' + merged.updated + ' 条，跳过 ' + merged.skipped + ' 条'); render(); return;
    }
    if (action === 'confirm-import-backup') {
      if (!importPreview || !importPreview.ok || importPreview.kind !== 'backup') return; await db.restoreBackup(importPreview.backup); session = null; importPreview = null; await reloadAll(); toast('整库备份已恢复'); navigate('#/today'); render(); return;
    }
    if (action === 'cancel-import') { importPreview = null; render(); return; }
    if (action === 'ask-reset') { pendingReset = true; render(); return; }
    if (action === 'cancel-reset') { pendingReset = false; render(); return; }
    if (action === 'confirm-reset') { await db.resetToSeed(SEED_FORMULAS, SEED_META, normalizeSettings({})); session = null; pendingReset = false; importPreview = null; await reloadAll(); toast('已清空并恢复内置公式库与默认设置'); navigate('#/today'); render(); return; }
    if (action === 'export-feedback') return;
  } catch (err) {
    console.error(err); toast('操作没有成功：' + String(err && err.message || err).slice(0, 80));
  }
}
async function onGlobalChange(e) {
  const t = e.target; if (!t) return;
  if (t.id === 'setSubject') { refreshPlanChapters(); return; }
  if (t.id === 'libSubject') { ui.lib.subject = t.value; ui.lib.chapter = ''; render(); return; }
  if (t.id === 'libChapter') { ui.lib.chapter = t.value; updateLibraryResults(); return; }
  if (t.id === 'libTag') { ui.lib.tag = t.value; updateLibraryResults(); return; }
  if (t.id === 'libAudit') { ui.lib.audit = t.value; updateLibraryResults(); return; }
  if (t.id === 'mistStatus') { ui.mist.status = t.value; render(); return; }
  if (t.id === 'mistSubject') { ui.mist.subject = t.value; render(); return; }
  if (t.id === 'importFile') {
    const file = t.files && t.files[0]; if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) { importPreview = { ok: false, kind: 'unknown', label: '文件过大', formulas: [], errors: ['文件超过 5 MB 限制，未读取。'], warnings: [] }; render(); return; }
      const text = await file.text(); const isJson = /\.json$/i.test(file.name) || /^\s*[\[{]/.test(text);
      let parsed;
      if (isJson) parsed = parseJsonImport(text, { validateLatex, createId: () => uid('U'), nowIso: new Date().toISOString() });
      else { parsed = parseMarkdownImport(text, { validateLatex, createId: () => uid('U'), nowIso: new Date().toISOString() }); parsed.kind = 'formulas'; }
      const isBackup = parsed.kind === 'backup';
      importPreview = { ok: !!parsed.ok, kind: parsed.kind, label: file.name + ' · ' + (isBackup ? '完整备份' : '公式文件') + (parsed.ok ? '，校验通过' : '，无法导入'), formulas: parsed.formulas || [], backup: parsed.backup, errors: parsed.errors || [], warnings: parsed.warnings || [] };
    } catch (err) { console.error(err); importPreview = { ok: false, kind: 'unknown', label: '读取失败', formulas: [], errors: [String(err && err.message || err)], warnings: [] }; }
    render(); return;
  }
}
function onGlobalInput(e) {
  const t = e.target; if (!t) return;
  if (t.id === 'libSearch') { ui.lib.q = t.value; updateLibraryResults(); return; }
  if (t.id === 'sessionSearchInput') { ui.sessionSearch.q = t.value; const box = q('#sessionSearchResults'); if (box) box.innerHTML = sessionSearchResultsHtml(); return; }
  if (t.id === 'edLatex') { const pv = q('#latexPreview'); if (pv) pv.innerHTML = editorPreviewHtml(t.value); return; }
  if (t.matches && t.matches('[data-note-input]')) { const id = t.dataset.id; const value = t.value; refreshNotePreviews(id, value); scheduleSave('note:' + id, () => persistNote(id, value)); return; }
  if (t.matches && t.matches('[data-mistake-note]')) { const id = t.dataset.id; const value = t.value; scheduleSave('mist:' + id, () => persistMistakeNote(id, value)); return; }
}
function onGlobalFocusOut(e) {
  const t = e.target; if (!t || !t.matches) return;
  if (t.matches('[data-note-input]')) { const key = 'note:' + t.dataset.id; if (ui.timers.has(key)) { clearTimeout(ui.timers.get(key)); ui.timers.delete(key); const id = t.dataset.id; const value = t.value; persistNote(id, value).catch(err => { console.error(err); toast('笔记保存失败'); }); } }
  if (t.matches('[data-mistake-note]')) { const key = 'mist:' + t.dataset.id; if (ui.timers.has(key)) { clearTimeout(ui.timers.get(key)); ui.timers.delete(key); const id = t.dataset.id; const value = t.value; persistMistakeNote(id, value).catch(err => { console.error(err); toast('错题备注保存失败'); }); } }
}
function onPointerDown(e) {
  if (e.pointerType === 'mouse') return;
  if (!isSessionDetailOpen(session)) return;
  const t = e.target; if (!t || !t.closest || t.closest('textarea,input,select,button,a,.is-scrollable,.detail-tabs')) return;
  ui.swipe = { x: e.clientX, y: e.clientY, id: e.pointerId };
}
function onPointerUp(e) {
  if (e.pointerType === 'mouse') return;
  const st = ui.swipe; ui.swipe = null; if (!st || st.id !== e.pointerId) return;
  const dx = e.clientX - st.x, dy = e.clientY - st.y;
  if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.25) return;
  switchDetailTab(dx > 0 ? -1 : 1);
}
function bindGlobalEvents() {
  app.addEventListener('click', onActionClick);
  app.addEventListener('pointerdown', onPointerDown, { passive: true });
  app.addEventListener('pointerup', onPointerUp, { passive: true });
  app.addEventListener('pointercancel', () => { ui.swipe = null; }, { passive: true });
  app.addEventListener('change', onGlobalChange);
  app.addEventListener('input', onGlobalInput);
  app.addEventListener('focusout', onGlobalFocusOut);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (route.name === 'today' && !session) render(); checkReminder().catch(() => {}); } });
}

init();

// ================= 版本、更新提示与离线缓存 =================
function updateBannerHtml() {
  const show = ui.updateAvailable && !ui.updateDismissed;
  return '<div id="updateBanner" class="update-banner" role="status" ' + (show ? '' : 'hidden') + '><span>发现新版本，点击立即更新</span><button type="button" class="btn primary small" data-action="apply-update">立即更新</button><button type="button" class="update-dismiss" data-action="dismiss-update" aria-label="稍后再更新">×</button></div>';
}
function showUpdateAvailable() {
  if (ui.updateDismissed) return;
  ui.updateAvailable = true;
  const el = q('#updateBanner'); if (el) el.hidden = false;
}
function reloadForUpdate() {
  if (updateReloadTimer) return;
  updateReloadTimer = setTimeout(() => { location.reload(); }, 280);
}
async function applyAppUpdate() {
  manualUpdateRequested = true; ui.updateAvailable = false;
  const el = q('#updateBanner'); if (el) el.hidden = true;
  try {
    const reg = swRegistration || (('serviceWorker' in navigator) ? await navigator.serviceWorker.getRegistration() : null);
    const w = reg && (reg.waiting || reg.installing);
    if (w) w.postMessage({ type: 'SKIP_WAITING' });
  } catch (e) { /* 忽略，下面仍会刷新页面 */ }
  if (!updateReloadTimer) updateReloadTimer = setTimeout(() => { location.reload(); }, 1300);
}
async function checkForUpdates(manual = false) {
  if (!('serviceWorker' in navigator)) { if (manual) toast('当前浏览器不支持离线更新检查，请直接刷新页面'); return false; }
  if (manual && !navigator.serviceWorker.controller) { toast('离线缓存正在初始化，请稍候再检查更新'); return false; }
  try {
    const reg = swRegistration || await navigator.serviceWorker.getRegistration();
    if (!reg) { if (manual) toast('尚未注册离线缓存，请联网刷新一次'); return false; }
    if (manual) manualUpdateRequested = true;
    await reg.update();
    const fresh = reg.installing || reg.waiting;
    if (fresh) {
      if (manual) {
        toast('发现新版本，正在更新并刷新…', 1800);
        if (fresh.state === 'installed') fresh.postMessage({ type: 'SKIP_WAITING' });
        if (!updateReloadTimer) updateReloadTimer = setTimeout(() => { location.reload(); }, 1300);
      } else if (hadSWController) {
        showUpdateAvailable();
      }
      return true;
    }
    manualUpdateRequested = false;
    if (manual) toast('已是最新版本（' + APP_VERSION + '）');
    return false;
  } catch (e) {
    manualUpdateRequested = false;
    if (manual) toast('检查更新失败，请确认网络后重试');
    return false;
  }
}
function setupServiceWorkerUpdates() {
  if (!('serviceWorker' in navigator)) return;
  hadSWController = !!navigator.serviceWorker.controller;
  window.addEventListener('load', async () => {
    try {
      swRegistration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
      swRegistration.addEventListener('updatefound', () => {
        const nw = swRegistration.installing; if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state !== 'installed') return;
          if (manualUpdateRequested) nw.postMessage({ type: 'SKIP_WAITING' });
          else if (hadSWController) showUpdateAvailable();
        });
      });
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (manualUpdateRequested) { reloadForUpdate(); hadSWController = true; return; }
        if (hadSWController) showUpdateAvailable();
        hadSWController = true;
      });
      if (hadSWController) checkForUpdates(false);
    } catch (err) {
      console.warn('拾式：Service Worker 注册失败，离线功能可能不可用。', err);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && hadSWController) checkForUpdates(false);
  });
}
setupServiceWorkerUpdates();
