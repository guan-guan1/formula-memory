// 拾式 · 公式记忆 —— 自用本地优先 PWA 主程序（零构建、无框架、无后端）。
import { SEED_FORMULAS, SEED_META } from '../src/data/seed.js';
import {
  SCHEMA_VERSION, DEFAULT_SETTINGS, normalizeSettings, variantId, makeCard, variantsForFormula,
  gradeReview, suspendState, markMastered, resumeState, dateKey, addLocalDays,
  GRADES, GRADE_LABEL, STATUS_LABEL, TYPE_LABEL, TYPE_DESCRIPTION
} from './srs.js';
import { buildDailyPlan, buildMistakeQueue, logIsGraded } from './scheduler.js';
import { ERROR_TYPES, dimensionStats, dailySeries, computeStreak, errorDistribution, mistakeStats, dayStats } from './stats.js';
import { AUDIT_LABEL, normalizeFormula, makeId, parseJsonImport, parseMarkdownImport, formulasToMarkdown, mergeFormulaLists } from './importer.js';
import { searchFormulas, countsBy, completeness } from './library.js';
import * as DB from './db.js';
import {
  esc, validateLatex, katexHtml, renderMath, renderRich, downloadText, uid,
  fmtDate, fmtDateTime, fmtShort, fmtRelative, fmtMinutes, fmtDuration, greeting, fileSafeName, icon
} from './utils.js';

const NEW_BATCH = 6; // 每次「开始新学」最多带入的新变体数，避免一次塞太多
const LIB_PAGE = 24;
const MODE_LABEL = { review: '到期复习', new: '新学公式', mistakes: '错题强化', practice: '自由练习' };
const MODE_EYEBROW = { review: 'REVIEW', new: 'LEARN', mistakes: 'MISTAKES', practice: 'PRACTICE' };
const STATUS_TONE = { new: 'neutral', learning: 'blue', relearning: 'amber', review: 'green', stable: 'forest', suspended: 'gray', mastered: 'gold' };
const AUDIT_TONE = { checked: 'green', pending: 'amber', draft: 'neutral' };
const SUBJECT_SUGGESTIONS = ['数学', '物理', '电路', '数字电子技术', '化学', '生物', '工程', '计算机', '经济', '其他'];

const state = {
  route: { name: 'today', id: null },
  data: { formulas: [], states: {}, logs: [], mistakes: [], settings: normalizeSettings(DEFAULT_SETTINGS), seeded: null },
  session: null,
  busy: false,
  libQuery: '', libSubject: '', libChapter: '', libTag: '', libAudit: '', libLimit: LIB_PAGE,
  mistakeTab: 'active', mistakeEditId: null,
  importPreview: null, importError: '',
  confirmReset: false, confirmDeleteId: null,
  reminderBanner: null,
  focusSearchOnRender: false,
  log: []
};

function data() { return state.data; }
function findFormula(id) { return data().formulas.find(f => f.id === id) || null; }
function activeMistakes() { return data().mistakes.filter(m => !m.resolved); }
function planNow(now = Date.now()) {
  return buildDailyPlan({ formulas: data().formulas, states: data().states, logs: data().logs, now, settings: data().settings });
}
function sortFormulas() { data().formulas.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)); }
function sortMistakes() { data().mistakes.sort((a, b) => (b.lastAt || b.createdAt || 0) - (a.lastAt || a.createdAt || 0)); }

function showToast(msg, tone = 'info') {
  const el = document.getElementById('toast'); if (!el) return;
  el.textContent = msg; el.className = 'toast show ' + tone;
  clearTimeout(showToast._t); showToast._t = setTimeout(() => { el.className = 'toast ' + tone; }, 2800);
}

// ---------- 外壳：侧栏、顶栏、提醒条 ----------
const NAV = [
  { key: 'today', label: '今日学习', icon: 'today', href: '#/today' },
  { key: 'library', label: '公式库', icon: 'book', href: '#/library' },
  { key: 'mistakes', label: '错题本', icon: 'flag', href: '#/mistakes' },
  { key: 'stats', label: '学习统计', icon: 'stats', href: '#/stats' },
  { key: 'settings', label: '设置与数据', icon: 'settings', href: '#/settings' }
];
const MOBILE_NAV = [
  { key: 'today', label: '今日', icon: 'today', href: '#/today' },
  { key: 'library', label: '公式库', icon: 'book', href: '#/library' },
  { key: 'mistakes', label: '错题', icon: 'flag', href: '#/mistakes' },
  { key: 'stats', label: '统计', icon: 'stats', href: '#/stats' },
  { key: 'settings', label: '设置', icon: 'settings', href: '#/settings' }
];

function renderShell() {
  const sidebar = document.getElementById('sidebar');
  sidebar.innerHTML = ''
    + '<a class="brand" href="#/today" aria-label="拾式 首页"><span class="brand-mark" aria-hidden="true">∫</span><span class="brand-text"><span class="brand-name">拾式</span><span class="brand-sub">公式记忆 · 自用版</span></span></a>'
    + '<div class="nav-caption">学习空间</div>'
    + '<nav class="nav-list" aria-label="主导航">' + NAV.map(n => '<a class="nav-item" data-nav="' + n.key + '" href="' + n.href + '">' + icon(n.icon, 19) + '<span>' + n.label + '</span>' + (n.key === 'today' ? '<span class="nav-badge" data-badge="due" hidden></span>' : '') + (n.key === 'mistakes' ? '<span class="nav-badge" data-badge="mistakes" hidden></span>' : '') + '</a>').join('') + '</nav>'
    + '<blockquote class="sidebar-quote"><span class="quote-mark">“</span>记住，不是看懂。<br>先回忆，再核对，<br>剩下的交给间隔。</blockquote>'
    + '<div class="sidebar-foot">' + icon('lock', 13) + '<span>数据只保存在此设备</span></div>';
  const mobile = document.getElementById('mobileNav');
  mobile.innerHTML = MOBILE_NAV.map(n => '<a class="mnav-item" data-nav="' + n.key + '" href="' + n.href + '">' + icon(n.icon, 20) + '<span>' + n.label + '</span>' + (n.key === 'today' ? '<span class="mnav-badge" data-badge="due" hidden></span>' : '') + (n.key === 'mistakes' ? '<span class="mnav-badge" data-badge="mistakes" hidden></span>' : '') + '</a>').join('');
}

function routeMeta() {
  const r = state.route; const s = state.session;
  let title = '今日学习', eyebrow = 'TODAY';
  if (r.name === 'library') { title = '公式库'; eyebrow = 'LIBRARY'; }
  else if (r.name === 'formula') { title = '公式详情'; eyebrow = 'FORMULA · ' + (r.id || ''); }
  else if (r.name === 'edit') { title = r.id ? '编辑公式' : '新增公式'; eyebrow = 'EDITOR'; }
  else if (r.name === 'mistakes') { title = '错题本'; eyebrow = 'MISTAKES'; }
  else if (r.name === 'stats') { title = '学习统计'; eyebrow = 'INSIGHTS'; }
  else if (r.name === 'settings') { title = '设置与数据'; eyebrow = 'SETTINGS'; }
  else if (r.name === 'session') { title = s ? MODE_LABEL[s.mode] : '专注学习'; eyebrow = s ? MODE_EYEBROW[s.mode] : 'FOCUS'; }
  return { title, eyebrow };
}

function renderTopbar() {
  const meta = routeMeta();
  const online = navigator.onLine !== false;
  document.getElementById('topbar').innerHTML = ''
    + '<div class="topbar-left"><span class="top-brand-mark" aria-hidden="true">∫</span><div><div class="eyebrow">' + esc(meta.eyebrow) + '</div><h1 id="pageTitle">' + esc(meta.title) + '</h1></div></div>'
    + '<div class="topbar-actions"><button type="button" class="top-search" data-action="focus-search" aria-label="搜索公式">' + icon('search', 16) + '<span>搜索公式</span><kbd>/</kbd></button>'
    + '<span class="offline-chip' + (online ? '' : ' is-off') + '" title="' + (online ? '联网可用；断网也能打开学习' : '当前没有网络，学习记录仍会保存在本机') + '"><span class="status-dot"></span>' + (online ? '离线可用' : '当前离线') + '</span></div>';
  document.title = meta.title + ' · 拾式';
}

function updateShellActive() {
  const r = state.route; const s = state.session;
  let active = r.name;
  if (r.name === 'formula' || r.name === 'edit') active = 'library';
  else if (r.name === 'session' && s) active = s.mode === 'mistakes' ? 'mistakes' : (s.mode === 'practice' ? 'library' : 'today');
  document.querySelectorAll('[data-nav]').forEach(el => {
    const on = el.dataset.nav === active; el.classList.toggle('active', on);
    if (on) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
  });
  let plan = null; try { plan = planNow(); } catch (e) { plan = null; }
  const dueBadge = plan && plan.dueTotal > 0 ? String(plan.dueTotal) : '';
  document.querySelectorAll('[data-badge="due"]').forEach(el => { el.textContent = dueBadge; el.hidden = !dueBadge; });
  const mBadge = activeMistakes().length ? String(activeMistakes().length) : '';
  document.querySelectorAll('[data-badge="mistakes"]').forEach(el => { el.textContent = mBadge; el.hidden = !mBadge; });
}

function renderReminderBanner() {
  const slot = document.getElementById('reminderSlot'); if (!slot) return;
  const b = state.reminderBanner;
  if (!b) { slot.innerHTML = ''; return; }
  slot.innerHTML = '<div class="reminder-banner" role="status"><div class="reminder-inner">' + icon('bell', 20) + '<div class="reminder-text"><strong>' + esc(b.title) + '</strong><span>' + esc(b.body) + '</span></div><button type="button" class="btn btn-sm reminder-dismiss" data-action="dismiss-reminder">知道了</button></div></div>';
}

// ---------- 通用小片段 ----------
function auditBadge(f, extra = '') {
  const k = AUDIT_LABEL[f.auditStatus] ? f.auditStatus : 'pending';
  return '<span class="badge tone-' + (AUDIT_TONE[k] || 'neutral') + ' ' + extra + '">' + esc(AUDIT_LABEL[k]) + '</span>';
}
function statusBadge(status, text, extra = '') {
  return '<span class="badge tone-' + (STATUS_TONE[status] || 'neutral') + ' ' + extra + '">' + esc(text || STATUS_LABEL[status] || status) + '</span>';
}
function gradeLabel(g) { return GRADE_LABEL[g] || g; }
function variantState(vid) { return data().states[vid] || null; }
function variantChips(f) {
  return '<div class="variant-chips">' + variantsForFormula(f).map(c => {
    const st = variantState(c.variantId); const status = st ? st.status : 'new';
    return '<span class="vchip status-' + status + '" title="' + esc(TYPE_DESCRIPTION[c.type] || '') + '"><i class="dot"></i>' + esc(TYPE_LABEL[c.type]) + ' · ' + esc(STATUS_LABEL[status] || '未学') + '</span>';
  }).join('') + '</div>';
}
function emptyState(iconName, title, desc, actionHtml = '') {
  return '<div class="empty-state"><div class="empty-icon">' + icon(iconName, 30) + '</div><h3>' + esc(title) + '</h3><p>' + esc(desc) + '</p>' + actionHtml + '</div>';
}
function plainPreview(text, n = 96) {
  const clean = String(text || '').replace(/\$\$?/g, '').replace(/\\[a-zA-Z]+/g, '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  return clean.length > n ? clean.slice(0, n) + '…' : clean;
}
function pageHead(eyebrow, title, desc, actionsHtml = '') {
  return '<div class="page-head"><div><div class="eyebrow accent">' + esc(eyebrow) + '</div><h2>' + esc(title) + '</h2><p>' + esc(desc) + '</p></div>' + (actionsHtml ? '<div class="page-actions">' + actionsHtml + '</div>' : '') + '</div>';
}

// ---------- 今日 ----------
function upcomingForecast(states, days = 7, now = Date.now()) {
  const cols = [];
  for (let i = 0; i < days; i++) { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + i); cols.push({ start: d.getTime(), end: d.getTime() + 86400000 - 1, count: 0 }); }
  const firstStart = cols[0].start;
  for (const s of Object.values(states || {})) {
    if (!s || !['learning', 'relearning', 'review', 'stable'].includes(s.status) || s.due == null) continue;
    const t = Math.max(s.due, firstStart);
    const idx = cols.findIndex(c => t >= c.start && t <= c.end);
    if (idx >= 0) cols[idx].count++;
  }
  return cols;
}

function ringHtml(pct) {
  const C = 2 * Math.PI * 56; const off = C * (1 - Math.max(0, Math.min(100, pct)) / 100);
  return '<svg class="ring" viewBox="0 0 140 140" aria-hidden="true"><circle cx="70" cy="70" r="56" class="ring-track"/><circle cx="70" cy="70" r="56" class="ring-fill" stroke-dasharray="' + C.toFixed(2) + '" stroke-dashoffset="' + off.toFixed(2) + '"/></svg>';
}

function adviceText(plan, now) {
  const d = data();
  if (d.formulas.length === 0) return '公式库还是空的。先新增一条公式，或导入自己的公式集，再开始学习。';
  if (plan.backlog) return '到期内容超过了今天的复习上限。别急着加新公式：先按顺序清到期，算法不会为了赶进度缩短你的间隔。';
  if (plan.dueQueue.length === 0 && plan.newQueue.length === 0) {
    if (plan.pendingShortCount > 0) return '今天的到期复习已清空。还有短测在等待到点，稍后回来看看；现在可以整理错题或自由练习。';
    return '今天的计划已经清空。可以去公式库自由练习，或者复习错题本里的内容。保持节奏，比一次学很多更重要。';
  }
  if (plan.counts.reviewDone === 0 && plan.newQueue.length > 0) return '先回忆，再看答案。答不出来并不丢人，那正是记忆需要被加固的地方。';
  if (plan.overdueCount > 0) return '有 ' + plan.overdueCount + ' 个变体已经逾期，优先做它们。逾期不会让间隔变短，但会拖慢整体的记忆节奏。';
  return '今天的任务不多。一次只做一张卡：先独立回忆，再诚实地自评，间隔会按你的表现自动安排。';
}

function renderToday() {
  const now = Date.now(); const plan = planNow(now); const d = data(); const st = computeStreak(d.logs, now);
  const todayStats = dayStats(d.logs, now);
  const totalPlanned = plan.dueQueue.length + plan.newQueue.length + plan.pendingShortCount;
  const doneEstimate = Math.max(0, totalPlanned - plan.dueQueue.length - plan.newQueue.length);
  let pct = plan.dueQueue.length + plan.newQueue.length > 0 ? Math.round(plan.counts.newDone + plan.counts.reviewDone > 0 ? 25 : 0) : 100;
  // 今日进度以「今天已完成量 / (已完成量 + 当前还可做的量)」估算
  const doneUnits = plan.counts.newDone + plan.counts.reviewDone;
  pct = doneUnits + plan.dueQueue.length + plan.newQueue.length > 0 ? Math.round(doneUnits / (doneUnits + plan.dueQueue.length + plan.newQueue.length) * 100) : 100;
  if (doneUnits === 0 && plan.dueQueue.length === 0 && plan.newQueue.length === 0) pct = 100;
  const dateStr = fmtDate(now) + ' · 周' + '日一二三四五六'[new Date(now).getDay()];
  const forecast = upcomingForecast(d.states, 7, now);
  const maxF = Math.max(1, ...forecast.map(c => c.count));
  const activeM = activeMistakes();
  const shortInfo = plan.pendingShortCount > 0
    ? '<div class="short-note">' + icon('clock', 18) + '<div><strong>还有 ' + plan.pendingShortCount + ' 个当日短测</strong><span>最早 ' + fmtDateTime(plan.nextShortDue) + ' 到期（' + fmtRelative(plan.nextShortDue, now) + '）。到点后会出现在到期复习里，用来确认刚学的内容真的记住了。</span></div></div>'
    : '';

  const reviewDisabled = plan.dueQueue.length === 0;
  const reviewSub = reviewDisabled
    ? (plan.dueTotal > 0 ? '今日复习上限已用完，剩余 ' + plan.dueTotal + ' 个到期变体将顺延。' : '现在没有到期的变体，下一轮复习会自动排期。')
    : '到期总量 ' + plan.dueTotal + ' 个变体，本次先做 ' + plan.dueQueue.length + ' 个' + (plan.overdueCount ? '（含逾期 ' + plan.overdueCount + ' 个）' : '') + '。';
  const newDisabled = plan.newQueue.length === 0;
  let newSub;
  if (plan.backlog && d.settings.pauseNewWhenBacklog) newSub = '当前到期内容积压，已按设置暂停新学。先完成上面的到期复习。';
  else if (plan.newRemaining <= 0) newSub = '今天的新学额度已用完，完整的公式库仍可随时查看和自由练习。';
  else if (plan.newAvailableTotal === 0) newSub = '所有公式的变体都至少学过一遍了，接下来靠间隔复习巩固。';
  else newSub = '今日还可新学 ' + plan.newRemaining + ' 个变体，本次最多带入 ' + Math.min(NEW_BATCH, plan.newQueue.length) + ' 个。每个新变体先学一次，' + d.settings.shortDelayMin + ' 分钟后回来短测。';
  const batchN = Math.min(NEW_BATCH, plan.newQueue.length);

  return '<div class="view view-today">'
    + '<section class="today-hero">'
    +   '<div class="hero-card"><div class="hero-glow"></div><div class="hero-ornament" aria-hidden="true">' + katexHtml('e^{i\pi}+1=0', { displayMode: true }) + '</div>'
    +     '<div class="eyebrow gold">' + dateStr + '</div>'
    +     '<h2>' + esc(greeting(new Date(now))) + '。<br>今天也把几个公式，<br>变成自己的。</h2>'
    +     '<p class="hero-desc">记住不是看懂。先回忆，再核对，剩下的交给间隔。</p>'
    +     '<div class="hero-pills"><span>' + icon('today', 15) + '连续学习 <b>' + st.current + '</b> 天</span><span>' + icon('clock', 15) + '今日专注 <b>' + todayStats.minutes + '</b> 分钟</span><span>' + icon('check', 15) + '今日已作答 <b>' + plan.counts.graded + '</b> 次</span></div>'
    +   '</div>'
    +   '<div class="card progress-card"><div class="progress-ring-wrap">' + ringHtml(pct) + '<div class="ring-center"><b>' + pct + '<small>%</small></b><span>今日进度</span></div></div>'
    +     '<div class="progress-rows"><div><span>新学</span><b>' + plan.counts.newDone + '<small> / ' + d.settings.dailyNewLimit + '</small></b></div><div><span>复习</span><b>' + plan.counts.reviewDone + '<small> / ' + d.settings.dailyReviewLimit + '</small></b></div><div><span>今日正确率</span><b>' + (plan.counts.graded ? Math.round(plan.counts.correct / plan.counts.graded * 100) + '%' : '—') + '</b></div></div>'
    +     '<p class="progress-hint">' + (plan.dueQueue.length + plan.newQueue.length > 0 ? '剩余任务预计还需约 ' + plan.estimateMinutes + ' 分钟。' : '今日计划已清空，做得稳比做得多重要。') + '</p>'
    +   '</div>'
    + '</section>'
    + (plan.backlog ? '<div class="backlog-note">' + icon('alert', 18) + '<div><strong>到期有点多，先不急着学新的。</strong><span>当前有 ' + plan.dueTotal + ' 个到期变体，超过每日复习上限或今日额度已用完。系统会优先安排逾期最久的，且不会偷偷缩短间隔。</span></div></div>' : '')
    + '<div class="today-grid"><div class="today-main">'
    +   '<div class="section-head"><h2>今日计划</h2><span class="section-sub">' + (plan.dueQueue.length + plan.newQueue.length > 0 ? '共 ' + (plan.dueQueue.length + plan.newQueue.length) + ' 个待做变体 · 预计 ' + plan.estimateMinutes + ' 分钟' : '当前没有待做任务') + '</span></div>'
    +   '<div class="task-list">'
    +     '<article class="card task-card"><div class="task-icon review">' + icon('refresh', 22) + '</div><div class="task-body"><div class="task-title-row"><h3>到期复习</h3>' + (plan.overdueCount ? '<span class="badge tone-red">逾期 ' + plan.overdueCount + ' 个</span>' : '') + '<span class="badge tone-' + (reviewDisabled ? 'neutral' : 'green') + '">' + (reviewDisabled ? '暂无队列' : '待做 ' + plan.dueQueue.length + ' 个') + '</span></div><p>' + esc(reviewSub) + '</p><div class="task-meta"><span>' + icon('clock', 14) + '单张约 45 秒</span><span>' + icon('layers', 14) + '逾期优先 · 到期升序</span><span>' + icon('target', 14) + '每日上限 ' + d.settings.dailyReviewLimit + '</span></div></div><div class="task-cta"><button type="button" class="btn btn-primary btn-lg" data-action="start-review"' + (reviewDisabled ? ' disabled' : '') + '><span>' + (reviewDisabled ? '暂时没有到期' : '开始复习') + '</span>' + (reviewDisabled ? '' : icon('arrowRight', 17)) + '</button></div></article>'
    +     '<article class="card task-card"><div class="task-icon fresh">' + icon('lightbulb', 22) + '</div><div class="task-body"><div class="task-title-row"><h3>新学公式</h3><span class="badge tone-' + (newDisabled ? 'neutral' : 'amber') + '">' + (newDisabled ? (plan.backlog ? '已暂停' : '暂无新学') : '本次 ' + batchN + ' 个') + '</span></div><p>' + esc(newSub) + '</p><div class="task-meta"><span>' + icon('clock', 15) + '单张约 75 秒</span><span>' + icon('refresh', 15) + '学后 ' + d.settings.shortDelayMin + ' 分钟短测</span><span>' + icon('book', 15) + '余量 ' + plan.newRemaining + ' / ' + d.settings.dailyNewLimit + '</span></div></div><div class="task-cta"><button type="button" class="btn btn-warm btn-lg" data-action="start-new"' + (newDisabled ? ' disabled' : '') + '><span>' + (newDisabled ? (plan.backlog ? '先清到期' : '已无新学') : '开始新学') + '</span>' + (newDisabled ? '' : icon('arrowRight', 17)) + '</button></div></article>'
    +   '</div>'
    +   shortInfo
    +   '<div class="card guide-card"><div class="guide-icon">' + icon('lightbulb', 19) + '</div><div><span class="guide-label">今日建议</span><p>' + esc(adviceText(plan, now)) + '</p></div></div>'
    + '</div><aside class="today-side">'
    +   '<div class="card card-pad forecast-card"><div class="card-head-row"><div><h3>未来 7 天到期</h3><p class="muted-small">按当前间隔计划估算</p></div><span class="badge tone-neutral">变体数</span></div><div class="forecast-bars">' + forecast.map((c, i) => { const h = c.count ? Math.max(8, Math.round(c.count / maxF * 100)) : 0; const d0 = new Date(c.start); return '<div class="forecast-col" title="' + fmtDate(c.start) + '：' + c.count + ' 个到期"><span class="forecast-num' + (c.count === 0 ? ' zero' : '') + '">' + c.count + '</span><div class="forecast-track"><div class="forecast-fill' + (i === 0 ? ' today' : '') + '" style="height:' + h + '%"></div></div><span class="forecast-label' + (i === 0 ? ' today' : '') + '">' + (i === 0 ? '今天' : i === 1 ? '明天' : (d0.getMonth() + 1) + '/' + d0.getDate()) + '</span></div>'; }).join('') + '</div><p class="helper-text">包含已排期的复习与短测；新学后产生的短测会在学完后计入。</p></div>'
    +   '<div class="card card-pad side-card"><div class="card-head-row"><h3>错题本</h3>' + icon('flag', 18, 'muted-icon') + '</div>' + (activeM.length ? '<p class="side-big">' + activeM.length + ' <small>个待强化</small></p><p class="helper-text">反复卡住的地方，通常不是「没背熟」，而是符号、条件或某个环节没分清。去错题本看看主要是哪类问题。</p>' : '<p class="side-empty">还没有待强化的错题。<br>复习中「没想起来」会自动收进来。</p>') + '<a class="text-link" href="#/mistakes">打开错题本 ' + icon('arrowRight', 15) + '</a></div>'
    +   '<div class="card card-pad side-card library-mini"><div class="card-head-row"><h3>公式库</h3>' + icon('book', 18, 'muted-icon') + '</div><p class="side-big">' + d.formulas.length + ' <small>条公式</small></p><p class="helper-text">内置 ' + esc(SEED_META.name) + '，可继续新增、导入自己的公式集。</p><a class="text-link" href="#/library">查找公式 ' + icon('arrowRight', 15) + '</a></div>'
    + '</aside></div></div>';
}

// ---------- 学习会话 ----------
function parseVariantId(vid) {
  const str = String(vid || ''); const i = str.lastIndexOf('::'); if (i < 0) return null;
  const formulaId = str.slice(0, i), type = str.slice(i + 2); const f = findFormula(formulaId);
  if (!f) return null; if (!variantsForFormula(f).some(c => c.type === type)) return null;
  return { variantId: str, formulaId, type };
}
function startSession(mode, items) {
  const clean = [];
  for (const it of items || []) { const v = parseVariantId(it.variantId || variantId(it.formulaId, it.type)); if (v && !clean.some(c => c.variantId === v.variantId)) clean.push(v); }
  if (!clean.length) { showToast('当前没有可学习的内容', 'info'); return; }
  state.session = { mode, queue: clean, index: 0, revealed: false, hintUsed: false, shownAt: Date.now(), startedAt: Date.now(), finishedAt: null, done: false, grades: { again: 0, hard: 0, good: 0, easy: 0 }, skipped: 0, requeued: new Set(), tagMistakeId: null, total: clean.length };
  if (location.hash === '#/session') { state.route = parseRoute(); render(); window.scrollTo(0, 0); } else location.hash = '#/session';
}
function startReviewSession() {
  const plan = planNow(); if (!plan.dueQueue.length) { showToast('现在没有到期的复习', 'info'); return; }
  startSession('review', plan.dueQueue);
}
function startNewSession() {
  const plan = planNow(); if (!plan.newQueue.length) { showToast(plan.backlog ? '到期内容积压，先清到期复习' : '今天没有可新学的内容', 'info'); return; }
  startSession('new', plan.newQueue.slice(0, NEW_BATCH));
}
function startMistakeSession(vid) {
  let ids = buildMistakeQueue(data().mistakes);
  if (vid) ids = ids.filter(x => x === vid);
  if (!ids.length) { showToast('没有待强化的错题', 'info'); return; }
  const items = ids.map(parseVariantId).filter(Boolean);
  startSession('mistakes', items);
}
function startPracticeSession(fid) {
  const f = findFormula(fid); if (!f) { showToast('未找到这条公式', 'error'); return; }
  startSession('practice', variantsForFormula(f).map(c => ({ variantId: c.variantId, formulaId: f.id, type: c.type })));
  if (state.session) state.session.practiceFormulaId = f.id;
}
function currentSessionItem() { const s = state.session; return s && !s.done ? s.queue[s.index] || null : null; }
function advanceSession() {
  const s = state.session; if (!s) return;
  s.index++; s.revealed = false; s.hintUsed = false; s.tagMistakeId = null; s.shownAt = Date.now();
  if (s.index >= s.queue.length) { s.done = true; s.finishedAt = Date.now(); }
  render();
}
function revealCard() { const s = state.session; if (!s || s.done || s.revealed || s.tagMistakeId) return; s.revealed = true; render(); }
function hintCard() {
  const s = state.session; if (!s || s.done || s.revealed || s.tagMistakeId || s.hintUsed) return;
  s.hintUsed = true; render(); showToast('已使用提示：本次最高记为「提示后想起」', 'info');
}
function escapeHtmlAttr(s) { return esc(s).replace(/\n/g, '&#10;'); }

async function upsertMistake(item, now) {
  const vid = item.variantId; const arr = data().mistakes; const idx = arr.findIndex(m => m.id === vid);
  let m;
  if (idx >= 0) { m = { ...arr[idx], count: (arr[idx].count || 0) + 1, lastAt: now, resolved: false, resolvedAt: null }; arr[idx] = m; }
  else { m = { id: vid, variantId: vid, formulaId: item.formulaId, type: item.type, errorTypes: [], note: '', count: 1, createdAt: now, lastAt: now, resolved: false, resolvedAt: null }; arr.unshift(m); }
  await DB.putOne('mistakes', m); sortMistakes();
  return m;
}

async function handleGradeClick(grade) {
  const s = state.session; if (!s || s.done || s.tagMistakeId) return;
  if (!GRADES.includes(grade)) return;
  if (grade !== 'skip' && !s.revealed) return;
  const item = currentSessionItem(); if (!item) return;
  if (grade === 'skip') { s.skipped++; advanceSession(); return; }
  if (s.mode === 'practice') { advanceSession(); return; }
  const f = findFormula(item.formulaId); if (!f) { advanceSession(); return; }
  const now = Date.now(); const existing = variantState(item.variantId);
  const wasNew = !existing || existing.status === 'new';
  const effective = (s.hintUsed && (grade === 'good' || grade === 'easy')) ? 'hard' : grade;
  const card = makeCard(f, item.type);
  const next = gradeReview(existing, card, effective, now, data().settings);
  if (!next || next.status === 'suspended' || next.status === 'mastered') { advanceSession(); return; }
  data().states[next.id] = next;
  await DB.putOne('states', next);
  const logEntry = { id: uid('log'), at: now, variantId: item.variantId, formulaId: item.formulaId, type: item.type, grade: effective, requestedGrade: grade, wasNew, sessionMode: s.mode, elapsedMs: Math.max(0, now - s.shownAt), stateBefore: wasNew ? 'new' : existing.status, stateAfter: next.status, intervalDays: next.intervalDays || 0 };
  data().logs.push(logEntry);
  await DB.putOne('logs', logEntry);
  s.grades[effective] = (s.grades[effective] || 0) + 1;
  if (effective === 'again' && !wasNew) {
    const m = await upsertMistake(item, now); s.tagMistakeId = m.id;
  }
  if (next.due != null && next.due <= now + 1000 && !s.requeued.has(item.variantId)) {
    s.requeued.add(item.variantId); s.queue.push({ ...item, requeue: true });
  }
  if (s.tagMistakeId) render(); else advanceSession();
}

async function toggleSessionErrorTag(tag) {
  const s = state.session; if (!s || !s.tagMistakeId || !ERROR_TYPES.includes(tag)) return;
  const m = data().mistakes.find(x => x.id === s.tagMistakeId); if (!m) { s.tagMistakeId = null; advanceSession(); return; }
  m.errorTypes = Array.isArray(m.errorTypes) ? [...m.errorTypes] : [];
  if (m.errorTypes.includes(tag)) m.errorTypes = m.errorTypes.filter(t => t !== tag); else m.errorTypes.push(tag);
  await DB.putOne('mistakes', m); render();
}

function renderHintBlock(s, item, f) {
  if (!s.hintUsed || s.revealed) return '';
  let h = '';
  if (item.type === 'recognize') h = '它属于「' + (f.chapter || '未分章节') + '」' + (f.tags && f.tags.length ? '，关键词：' + f.tags.slice(0, 3).join('、') : '') + '。';
  else if (item.type === 'write') h = f.symbols ? plainPreview(f.symbols, 110) : '这是「' + (f.section || f.chapter || '课程内容') + '」中的公式，试着从条件联想它的形式。';
  else h = '想一想：这个公式依赖哪些理想化假设？适用于什么范围？符号有没有特殊约定？';
  return '<div class="hint-block">' + icon('lightbulb', 17) + '<div><strong>提示</strong><span>' + esc(h) + '</span></div></div>';
}

function renderStudy() {
  const s = state.session;
  if (!s) return '';
  if (s.done) return renderSessionSummary();
  const item = currentSessionItem(); const f = item ? findFormula(item.formulaId) : null;
  if (!f) return emptyState('alert', '公式不存在', '请返回今日计划。', '<a class="btn btn-primary" href="#/today">返回今日</a>');
  const isPractice = s.mode === 'practice';
  const pct = Math.min(100, Math.round(s.index / Math.max(1, s.queue.length) * 100));
  const typeLabel = TYPE_LABEL[item.type] || item.type;
  const promptText = item.type === 'recognize' ? '这条公式在说什么？试着说出它的名称与含义。' : item.type === 'write' ? '不看书，把这条公式完整地写出来。' : '这条公式在什么条件下成立？容易错在哪里？';
  const hiddenTitle = item.type === 'recognize' ? '公式名称与含义' : '公式';

  let promptBlock = '';
  if (item.type === 'recognize') {
    promptBlock = '<div class="study-eyebrow">' + icon('search', 15) + '<span>识别 · 看公式，回忆名称与含义</span></div><h2 class="study-prompt">' + esc(promptText) + '</h2><div class="study-formula">' + renderMath(f.latex) + '</div>';
  } else if (item.type === 'write') {
    promptBlock = '<div class="study-eyebrow">' + icon('edit', 15) + '<span>默写 · 根据名称与线索写出公式</span></div><h2 class="study-title">' + esc(f.title) + '</h2><div class="study-sub">' + esc([f.subject, f.chapter].filter(Boolean).join(' · ')) + '</div><p class="study-prompt">' + esc(promptText) + '</p>' + (s.hintUsed ? '' : '<div class="write-prompt-box">' + icon('edit', 20) + '<span>在纸上或心里默写，然后再核对</span></div>');
  } else {
    promptBlock = '<div class="study-eyebrow">' + icon('alert', 15) + '<span>条件判断 · 回忆适用前提与易错点</span></div><h2 class="study-title">' + esc(f.title) + '</h2><div class="study-formula compact">' + renderMath(f.latex) + '</div><p class="study-prompt">' + esc(promptText) + '</p>';
  }

  let answerBlock = '';
  if (s.revealed) {
    if (item.type === 'recognize') {
      answerBlock = '<div class="answer-block"><div class="answer-label"><span class="check-line"></span>核对答案<span class="check-line"></span></div><h3 class="answer-title">' + esc(f.title) + '</h3>' + (f.aliases && f.aliases.length ? '<div class="answer-aliases">别名：' + f.aliases.map(esc).join('、') + '</div>' : '') + '<div class="answer-section"><h4>含义与符号</h4><div class="rich-text">' + (f.symbols ? renderRich(f.symbols) : '<span class="muted">这条公式还没有填写符号解读。</span>') + '</div></div>' + (f.conditions ? '<div class="answer-section compact"><h4>适用条件</h4><div class="rich-text">' + renderRich(f.conditions) + '</div></div>' : '') + '</div>';
    } else if (item.type === 'write') {
      const alts = (f.acceptedLatex || []).filter(t => t && t !== f.latex);
      answerBlock = '<div class="answer-block"><div class="answer-label"><span class="check-line"></span>核对答案<span class="check-line"></span></div><div class="answer-formula">' + renderMath(f.latex) + '</div>' + (alts.length ? '<div class="answer-section"><h4>等价写法 <span class="muted-small">（写对其一即可）</span></h4><div class="equiv-list">' + alts.map(t => '<div class="equiv-item">' + katexHtml(t, { displayMode: true }) + '</div>').join('') + '</div></div>' : '') + (f.conditions ? '<div class="answer-section compact"><h4>适用条件</h4><div class="rich-text">' + renderRich(f.conditions) + '</div></div>' : '') + '</div>';
    } else {
      answerBlock = '<div class="answer-block"><div class="answer-label"><span class="check-line"></span>核对要点<span class="check-line"></span></div><div class="answer-section"><h4>适用条件</h4><div class="rich-text">' + (f.conditions ? renderRich(f.conditions) : '<span class="muted">暂未填写，可编辑这条公式补充。</span>') + '</div></div>' + (f.commonMistakes ? '<div class="answer-section compact"><h4>常见错误</h4><div class="rich-text">' + renderRich(f.commonMistakes) + '</div></div>' : '') + (f.derivation ? '<details class="answer-details"><summary>需要时展开推导要点</summary><div class="rich-text">' + renderRich(f.derivation) + '</div></details>' : '') + '</div>';
    }
  }

  let actionBlock = '';
  if (s.tagMistakeId) {
    const m = data().mistakes.find(x => x.id === s.tagMistakeId);
    const tags = m && Array.isArray(m.errorTypes) ? m.errorTypes : [];
    actionBlock = '<div class="tag-panel"><div class="tag-panel-head">' + icon('flag', 18) + '<div><strong>已加入错题本</strong><span>这次主要是哪里卡住了？可多选，也可以不归类直接继续。</span></div></div><div class="tag-chips">' + ERROR_TYPES.map(t => '<button type="button" class="tag-chip' + (tags.includes(t) ? ' on' : '') + '" data-action="toggle-session-tag" data-tag="' + esc(t) + '" aria-pressed="' + (tags.includes(t) ? 'true' : 'false') + '">' + esc(t) + '</button>').join('') + '</div><div class="tag-actions"><button type="button" class="btn btn-primary" data-action="finish-tag">保存错因并继续' + icon('arrowRight', 16) + '</button><span class="helper-text">之后也可在错题本里修改</span></div></div>';
  } else if (!s.revealed) {
    actionBlock = '<div class="study-actions"><button type="button" class="btn btn-primary btn-xl" data-action="reveal">' + icon('play', 17) + '<span>查看答案</span><kbd>空格</kbd></button><button type="button" class="btn btn-ghost" data-action="hint">' + icon('lightbulb', 17) + '<span>给点提示</span></button></div>';
  } else if (isPractice) {
    actionBlock = '<div class="study-actions"><button type="button" class="btn btn-primary btn-xl" data-action="practice-next">' + icon('check', 17) + '<span>' + (s.index + 1 >= s.queue.length ? '完成练习' : '下一张') + '</span><kbd>空格</kbd></button></div>';
  } else {
    const opts = s.hintUsed ? ['again', 'hard'] : ['again', 'hard', 'good', 'easy'];
    const desc = { again: '看答案才想起，或还是没想起来', hard: '用了提示，或犹豫很久才想起', good: '独立、正确地想起', easy: '不假思索，脱口而出' };
    const labels = s.hintUsed ? { again: '没想起来', hard: '提示后想起' } : GRADE_LABEL;
    const keyHint = s.hintUsed ? ['1', '2'] : ['1', '2', '3', '4'];
    actionBlock = '<div class="grade-panel"><div class="grade-head"><strong>对照答案，如实自评</strong><span>' + (s.hintUsed ? '已使用提示，本次最高记为「提示后想起」' : '你的自评会直接决定下次什么时候再见到它') + '</span></div><div class="grade-grid grade-count-' + opts.length + '">' + opts.map((g, i) => '<button type="button" class="grade-btn grade-' + g + '" data-action="grade" data-grade="' + g + '"><span class="grade-top"><kbd>' + keyHint[i] + '</kbd><b>' + esc(labels[g]) + '</b></span><small>' + esc(desc[g]) + '</small></button>').join('') + '</div></div><div class="study-actions"><button type="button" class="btn btn-ghost btn-sm" data-action="grade" data-grade="skip">暂时没思路，先跳过这张' + icon('arrowRight', 14) + '</button></div>';
  }

  const topMeta = '<div class="study-top"><div class="study-mode"><span class="mode-pill mode-' + s.mode + '">' + esc(MODE_LABEL[s.mode]) + '</span><span class="study-count">第 ' + (s.index + 1) + ' 张 · 本轮共 ' + s.queue.length + ' 张</span></div><button type="button" class="btn btn-ghost btn-sm" data-action="exit-session">' + icon('x', 16) + '<span>退出学习</span></button></div><div class="study-progress"><div class="study-progress-fill" style="width:' + pct + '%"></div></div>';
  const foot = '<div class="study-foot">' + icon('lock', 13) + '<span>这次是「' + esc(typeLabel) + '」· ' + esc(f.id) + (f.source ? ' · 来源：' + esc(plainPreview(f.source, 36)) : '') + '</span><span class="study-keys">快捷键：空格 查看/继续 · 1–4 自评</span></div>';

  return '<div class="view view-study"><div class="study-shell">' + topMeta
    + '<article class="card study-card mode-' + s.mode + '">' + (s.mode === 'practice' ? '<div class="practice-note">' + icon('lightbulb', 16) + '自由练习不会写入复习记录，也不会改变你的间隔计划。</div>' : '')
    + promptBlock + renderHintBlock(s, item, f) + answerBlock + actionBlock + '</article>'
    + (s.mode === 'new' ? '<div class="study-tip">' + icon('info', 15) + '<span>新学提示：第一次没想起来很正常，会进入今日重学；独立想起后会安排 ' + data().settings.shortDelayMin + ' 分钟后的短测。</span></div>' : '')
    + foot + '</div></div>';
}

function renderSessionSummary() {
  const s = state.session; const plan = planNow(); const d = data();
  const elapsed = Math.max(0, (s.finishedAt || Date.now()) - s.startedAt);
  const independent = (s.grades.good || 0) + (s.grades.easy || 0);
  const effort = (s.grades.again || 0) + (s.grades.hard || 0);
  if (s.mode === 'practice') {
    return '<div class="view view-summary"><div class="card summary-card"><div class="summary-mark">' + icon('check', 34) + '</div><h2>自由练习完成</h2><p class="summary-sub">共看了 ' + s.queue.length + ' 张变体。自由练习不计入复习记录，也不会影响你的间隔安排。</p><div class="summary-actions"><a class="btn btn-primary" href="' + (s.practiceFormulaId ? '#/formula/' + encodeURIComponent(s.practiceFormulaId) : '#/library') + '">' + (s.practiceFormulaId ? '返回公式详情' : '返回公式库') + '</a><a class="btn btn-secondary" href="#/today">返回今日</a></div></div></div>';
  }
  const notes = [];
  if (plan.pendingShortCount > 0) notes.push('<li>' + icon('clock', 17) + '<span><b>还有 ' + plan.pendingShortCount + ' 个当日短测</b>在等待到点，最早 ' + fmtDateTime(plan.nextShortDue) + '（' + fmtRelative(plan.nextShortDue, Date.now()) + '）。到点后回到今日计划即可看到。</span></li>');
  if (plan.dueQueue.length > 0) notes.push('<li>' + icon('refresh', 17) + '<span><b>还有 ' + plan.dueQueue.length + ' 个到期变体</b>可以继续复习。</span></li>');
  else if (plan.dueTotal > 0 && plan.reviewRemaining <= 0) notes.push('<li>' + icon('clock', 17) + '<span>今日复习额度已用完，还有 ' + plan.dueTotal + ' 个到期变体，会在明天优先出现。</span></li>');
  if (s.mode === 'new' && plan.newQueue.length > 0 && !(plan.backlog && d.settings.pauseNewWhenBacklog)) notes.push('<li>' + icon('lightbulb', 17) + '<span><b>今日还可新学 ' + plan.newRemaining + ' 个变体</b>，可以再学一组，也可以先到这里。</span></li>');
  if (s.mode === 'mistakes' && activeMistakes().length > 0) notes.push('<li>' + icon('flag', 17) + '<span>错题本里还有 <b>' + activeMistakes().length + ' 个待强化</b>。掌握后在错题本里手动移出即可。</span></li>');
  if (effort > 0) notes.push('<li>' + icon('lightbulb', 17) + '<span>本轮有 ' + effort + ' 次需要再巩固。这很正常：失败的地方会在今天稍后或明天再见，间隔会重新变短。</span></li>');
  return '<div class="view view-summary"><div class="card summary-card"><div class="summary-mark">' + icon('check', 34) + '</div><div class="eyebrow accent">' + esc(MODE_LABEL[s.mode]) + ' · 完成</div><h2>这一轮，完成了。</h2><p class="summary-sub">已作答 ' + (independent + effort) + ' 次' + (s.skipped ? '，跳过 ' + s.skipped + ' 张（原样保留，不记对错）' : '') + '。每一次如实自评，都会让下一次复习时间更准确。</p>'
    + '<div class="summary-metrics"><div><span>独立想起</span><b class="tone-green">' + independent + '</b><small>想起 / 脱口而出</small></div><div><span>需要巩固</span><b class="tone-amber">' + effort + '</b><small>提示后想起 / 没想起</small></div><div><span>本轮用时</span><b>' + fmtDuration(elapsed / 1000) + '</b><small>含看题与核对</small></div></div>'
    + '<div class="summary-grade-bar"><span class="grade-seg again" style="width:' + ((s.grades.again || 0) / Math.max(1, independent + effort) * 100) + '%" title="没想起来 ' + (s.grades.again || 0) + '"></span><span class="grade-seg hard" style="width:' + ((s.grades.hard || 0) / Math.max(1, independent + effort) * 100) + '%" title="提示后想起 ' + (s.grades.hard || 0) + '"></span><span class="grade-seg good" style="width:' + ((s.grades.good || 0) / Math.max(1, independent + effort) * 100) + '%" title="独立想起 ' + (s.grades.good || 0) + '"></span><span class="grade-seg easy" style="width:' + ((s.grades.easy || 0) / Math.max(1, independent + effort) * 100) + '%" title="脱口而出 ' + (s.grades.easy || 0) + '"></span></div>'
    + '<div class="summary-legend"><span><i class="lg again"></i>没想起来 ' + (s.grades.again || 0) + '</span><span><i class="lg hard"></i>提示后想起 ' + (s.grades.hard || 0) + '</span><span><i class="lg good"></i>独立想起 ' + (s.grades.good || 0) + '</span><span><i class="lg easy"></i>脱口而出 ' + (s.grades.easy || 0) + '</span></div>'
    + (notes.length ? '<ul class="summary-notes">' + notes.join('') + '</ul>' : '')
    + '<div class="summary-actions">' + (plan.dueQueue.length > 0 ? '<button type="button" class="btn btn-primary" data-action="start-review">' + icon('refresh', 16) + '继续到期复习</button>' : '') + ((s.mode === 'new' && plan.newQueue.length > 0 && !(plan.backlog && d.settings.pauseNewWhenBacklog)) ? '<button type="button" class="btn btn-warm" data-action="start-new">再学一组新公式</button>' : '') + '<a class="btn btn-secondary" href="#/today">返回今日计划</a>' + (s.mode === 'mistakes' ? '<a class="btn btn-ghost" href="#/mistakes">打开错题本</a>' : '') + '</div></div></div>';
}

// ---------- 公式库 ----------
function allTags() {
  const m = new Map(); for (const f of data().formulas) for (const t of (f.tags || [])) m.set(t, (m.get(t) || 0) + 1);
  return Array.from(m.entries()).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'));
}
function filteredFormulas() {
  return searchFormulas(data().formulas, state.libQuery, { subject: state.libSubject, chapter: state.libChapter, tag: state.libTag, auditStatus: state.libAudit });
}
function filterSelect(name, label, options, current) {
  return '<label class="filter-field"><span>' + esc(label) + '</span><select data-lib-filter="' + name + '" aria-label="' + esc(label) + '"><option value="">全部' + esc(label) + '</option>' + options.map(o => '<option value="' + esc(o.name) + '"' + (current === o.name ? ' selected' : '') + '>' + esc(o.name) + '（' + o.count + '）</option>').join('') + '</select></label>';
}
function formulaCardHtml(f) {
  const tags = (f.tags || []).slice(0, 2).map(t => '<span class="mini-tag">#' + esc(t) + '</span>').join('') + ((f.tags || []).length > 2 ? '<span class="mini-tag more">+' + ((f.tags || []).length - 2) + '</span>' : '');
  const desc = f.symbols ? plainPreview(f.symbols, 76) : (f.conditions ? plainPreview(f.conditions, 76) : '还没有填写符号解读');
  return '<article class="card formula-card"><div class="formula-card-top"><div class="formula-meta"><span class="meta-subject">' + esc(f.subject || '未分类') + '</span><span class="meta-dot">·</span><span class="meta-chapter">' + esc(f.chapter || '未分章节') + '</span></div><div class="formula-badges">' + (f.highRisk ? '<span class="badge tone-amber" title="带适用条件判断变体">易混</span>' : '') + auditBadge(f) + '</div></div>'
    + '<h3 class="formula-card-title"><a href="#/formula/' + encodeURIComponent(f.id) + '">' + esc(f.title) + '</a></h3>'
    + '<div class="formula-preview">' + katexHtml(f.latex, { displayMode: true }) + '</div>'
    + '<p class="formula-desc">' + esc(desc) + '</p>'
    + variantChips(f)
    + '<div class="formula-card-foot"><div class="formula-tags">' + tags + '</div><div class="formula-card-actions"><button type="button" class="btn btn-ghost btn-sm" data-action="practice-formula" data-id="' + esc(f.id) + '">' + icon('play', 13) + '练习</button><a class="btn btn-secondary btn-sm" href="#/formula/' + encodeURIComponent(f.id) + '">详情' + icon('arrowRight', 14) + '</a></div></div></article>';
}
function libraryResultsHtml(list) {
  if (!data().formulas.length) return emptyState('book', '公式库还是空的', '新增一条公式，或在「设置与数据」中导入自己的公式集。', '<a class="btn btn-primary" href="#/edit">' + icon('plus', 16) + '新增公式</a>');
  if (!list.length) return emptyState('search', '没有找到匹配的公式', '试试减少关键词、换一个说法，或清除筛选条件。', '<button type="button" class="btn btn-secondary" data-action="clear-library-filters">清除搜索与筛选</button>');
  const shown = list.slice(0, state.libLimit);
  return '<div class="formula-grid">' + shown.map(formulaCardHtml).join('') + '</div>' + (list.length > shown.length ? '<div class="load-more"><button type="button" class="btn btn-secondary" data-action="library-more">加载更多（还有 ' + (list.length - shown.length) + ' 条）</button></div>' : '');
}
function renderLibrary() {
  const d = data(); const subjects = countsBy(d.formulas, 'subject'); const chapters = countsBy(d.formulas, 'chapter'); const tags = allTags(); const audits = Object.entries(AUDIT_LABEL).map(([name, label]) => ({ name, label })); const list = filteredFormulas();
  const hasFilter = state.libSubject || state.libChapter || state.libTag || state.libAudit;
  const activePills = [];
  if (state.libSubject) activePills.push('<span class="filter-pill">学科：' + esc(state.libSubject) + '</span>');
  if (state.libChapter) activePills.push('<span class="filter-pill">章节：' + esc(state.libChapter) + '</span>');
  if (state.libTag) activePills.push('<span class="filter-pill">标签：' + esc(state.libTag) + '</span>');
  if (state.libAudit) activePills.push('<span class="filter-pill">审核：' + esc(AUDIT_LABEL[state.libAudit]) + '</span>');
  const auditOptions = audits.map(a => '<option value="' + a.name + '"' + (state.libAudit === a.name ? ' selected' : '') + '>' + esc(a.label) + '</option>').join('');
  return '<div class="view view-library">'
    + pageHead('FORMULA LIBRARY', '公式库', '按名称、别名、符号、标签或 LaTeX 片段查找。每一条公式都能看到适用条件与审核状态。', '<a class="btn btn-primary" href="#/edit">' + icon('plus', 16) + '新增公式</a><button type="button" class="btn btn-secondary" data-action="export-markdown">' + icon('download', 16) + '导出 Markdown</button>')
    + '<div class="card library-toolbar"><div class="search-box">' + icon('search', 19) + '<input id="libSearch" type="search" autocomplete="off" placeholder="搜索名称、别名、符号、标签或 LaTeX 片段，如：简谐、麦克斯韦、\\omega" value="' + esc(state.libQuery) + '" aria-label="搜索公式">' + '<button type="button" class="search-clear" data-action="clear-search" aria-label="清空搜索"' + (state.libQuery ? '' : ' hidden') + '>' + icon('x', 15) + '</button></div>'
    + '<div class="filter-row">' + filterSelect('subject', '学科', subjects, state.libSubject) + filterSelect('chapter', '章节', chapters, state.libChapter) + filterSelect('tag', '标签', tags, state.libTag) + '<label class="filter-field"><span>审核状态</span><select data-lib-filter="audit" aria-label="审核状态"><option value="">全部状态</option>' + auditOptions + '</select></label>' + ((hasFilter || state.libQuery) ? '<button type="button" class="btn btn-ghost btn-sm filter-clear" data-action="clear-library-filters">' + icon('refresh', 14) + '清除全部</button>' : '') + '</div>'
    + (activePills.length ? '<div class="active-filters">' + activePills.join('') + '</div>' : '')
    + '</div>'
    + '<div class="result-bar"><span id="libraryCount">' + (state.libQuery ? '「' + esc(state.libQuery) + '」找到 ' : '共找到 ') + '<b>' + list.length + '</b> 条公式' + (hasFilter ? '（已筛选）' : '') + '</span><span class="result-hint">' + icon('lightbulb', 14) + '支持多关键词，用空格分隔；搜 LaTeX 时可输入 \\omega、\\frac 等片段</span></div>'
    + '<div id="libraryResults">' + libraryResultsHtml(list) + '</div></div>';
}

// ---------- 公式详情 ----------
function renderFormulaDetail() {
  const f = findFormula(state.route.id); const now = Date.now();
  if (!f) return emptyState('search', '没有找到这条公式', '它可能已被删除，或者链接有误。', '<a class="btn btn-primary" href="#/library">返回公式库</a>');
  const cards = variantsForFormula(f); const comp = completeness(f);
  const metaRow = (label, value) => value ? '<div class="meta-row"><dt>' + esc(label) + '</dt><dd>' + value + '</dd></div>' : '';
  const alts = (f.acceptedLatex || []).filter(t => t && t !== f.latex);
  const variantRows = cards.map(c => {
    const st = variantState(c.variantId); const status = st ? st.status : 'new'; const active = st && ['learning', 'relearning', 'review', 'stable'].includes(st.status);
    let dueText = '还没有学习过';
    if (st) {
      if (st.status === 'suspended') dueText = '已暂停 · 原计划 ' + (st.pausedFrom && st.pausedFrom.due ? fmtDate(st.pausedFrom.due) : '未定');
      else if (st.status === 'mastered') dueText = '已标熟 · 不进入日常队列';
      else if (st.status === 'stable') dueText = '稳定抽检 · ' + fmtRelative(st.due, now);
      else if (st.due != null) dueText = (st.due <= now ? '已到期 · ' : '下次 ') + fmtRelative(st.due, now);
    }
    let acts = '';
    if (active) acts += '<button type="button" class="btn btn-ghost btn-xs" data-action="pause-variant" data-id="' + esc(c.variantId) + '" title="暂停后保留进度，不进入日常队列">暂停</button><button type="button" class="btn btn-ghost btn-xs" data-action="master-variant" data-id="' + esc(c.variantId) + '" title="不再安排复习，可随时恢复">标熟</button>';
    if (st && (st.status === 'suspended' || st.status === 'mastered')) acts += '<button type="button" class="btn btn-secondary btn-xs" data-action="resume-variant" data-id="' + esc(c.variantId) + '">恢复学习</button>';
    return '<div class="variant-row"><div class="variant-row-main"><div class="variant-row-title"><span class="variant-type">' + esc(TYPE_LABEL[c.type]) + '</span>' + statusBadge(status) + '</div><div class="variant-row-desc">' + esc(TYPE_DESCRIPTION[c.type] || '') + '</div><div class="variant-row-due">' + icon('clock', 13) + '<span>' + esc(dueText) + '</span>' + (st && st.lapses ? '<span class="lapse-chip">遗忘 ' + st.lapses + ' 次</span>' : '') + '</div></div><div class="variant-row-actions">' + acts + '</div></div>';
  }).join('');
  const deletePanel = state.confirmDeleteId === f.id ? '<div class="confirm-panel"><div><strong>确定删除「' + esc(f.title) + '」？</strong><p>会同时删除它的学习状态与错题记录，历史作答日志保留用于统计。此操作不可撤销。</p></div><div class="confirm-actions"><button type="button" class="btn btn-danger btn-sm" data-action="confirm-delete-formula" data-id="' + esc(f.id) + '">确认删除</button><button type="button" class="btn btn-secondary btn-sm" data-action="cancel-delete-formula">取消</button></div></div>' : '';
  return '<div class="view view-detail"><a class="back-link" href="#/library">' + icon('left', 16) + '返回公式库</a>'
    + '<article class="card detail-card"><header class="detail-head"><div class="detail-head-main"><div class="detail-badges"><span class="badge tone-neutral">' + esc(f.id) + '</span><span class="badge tone-green">' + esc(f.subject || '未分类') + '</span>' + (f.highRisk ? '<span class="badge tone-amber">易混 · 含条件判断</span>' : '') + auditBadge(f) + '</div><h2>' + esc(f.title) + '</h2><div class="detail-subline">' + esc([f.course, f.chapter, f.section].filter(Boolean).join(' · ') || '未设置课程章节') + '</div>' + ((f.aliases || []).length ? '<div class="detail-aliases">别名：' + f.aliases.map(esc).join('、') + '</div>' : '') + '<div class="detail-tags">' + (f.tags || []).map(t => '<a class="tag-link" href="#/library" data-action="search-tag" data-tag="' + esc(t) + '">#' + esc(t) + '</a>').join('') + '</div></div><div class="detail-actions"><button type="button" class="btn btn-primary" data-action="practice-formula" data-id="' + esc(f.id) + '">' + icon('play', 16) + '练习此公式</button><a class="btn btn-secondary" href="#/edit/' + encodeURIComponent(f.id) + '">' + icon('edit', 15) + '编辑</a></div></header>'
    + '<section class="detail-formula"><div class="detail-formula-label">主公式</div>' + renderMath(f.latex) + (alts.length ? '<div class="detail-equiv"><div class="detail-formula-label">等价写法</div><div class="equiv-grid">' + alts.map(t => '<div class="equiv-item">' + katexHtml(t, { displayMode: true }) + '</div>').join('') + '</div></div>' : '') + '</section>'
    + '<div class="detail-grid"><div class="detail-main">'
    + (f.symbols ? '<section class="detail-section"><h3>符号与单位</h3><div class="rich-text">' + renderRich(f.symbols) + '</div></section>' : '')
    + (f.conditions ? '<section class="detail-section"><h3>适用条件</h3><div class="rich-text">' + renderRich(f.conditions) + '</div></section>' : '<section class="detail-section"><h3>适用条件</h3><p class="muted">暂未填写。易混公式建议补全适用条件，之后可开启「条件判断」变体。</p></section>')
    + (f.commonMistakes ? '<section class="detail-section"><h3>常见错误</h3><div class="rich-text">' + renderRich(f.commonMistakes) + '</div></section>' : '')
    + (f.derivation ? '<section class="detail-section"><h3>推导要点</h3><div class="rich-text">' + renderRich(f.derivation) + '</div></section>' : '')
    + (f.example ? '<section class="detail-section"><h3>例题</h3><div class="rich-text">' + renderRich(f.example) + '</div></section>' : '')
    + '</div><aside class="detail-side">'
    + '<section class="card card-pad detail-side-card"><div class="card-head-row"><h3>掌握状态</h3><span class="badge tone-neutral">' + cards.length + ' 个变体</span></div><div class="variant-list">' + variantRows + '</div><p class="helper-text">暂停会保留原到期时间；标熟则不再自动复习，恢复后按当前最大间隔重新安排。</p></section>'
    + '<section class="card card-pad detail-side-card"><div class="card-head-row"><h3>资料与审核</h3><span class="badge tone-' + (comp.complete ? 'green' : 'amber') + '">完整度 ' + comp.pct + '%</span></div><dl class="meta-list">' + metaRow('来源', f.source ? esc(f.source) : '<span class="muted">未填写</span>') + metaRow('审核状态', auditBadge(f)) + metaRow('版本', 'v' + (f.version || 1)) + metaRow('更新时间', esc(fmtDate(Date.parse(f.updatedAt) || now))) + metaRow('归属', f.isSeed ? '内置种子公式' : '自建 / 导入公式') + '</dl>' + (comp.missing.length ? '<p class="helper-text">尚缺：' + esc(comp.missing.join('、')) + '</p>' : '<p class="helper-text">必填元数据齐全。</p>') + '<p class="helper-text">' + (f.isSeed ? esc(SEED_META.auditNote) : '自建 / 导入的公式状态为「待复核」时，请自行核对后再使用。') + '</p></section>'
    + (!f.isSeed ? '<button type="button" class="btn btn-danger btn-sm detail-delete" data-action="ask-delete-formula" data-id="' + esc(f.id) + '">' + icon('trash', 15) + '删除这条公式</button>' : '')
    + deletePanel + '</aside></div></article></div>';
}

// ---------- 新增 / 编辑公式 ----------
function renderEditor() {
  const id = state.route.id; const existing = id ? findFormula(id) : null;
  if (id && !existing) return emptyState('search', '无法编辑：公式不存在', '它可能已被删除。', '<a class="btn btn-primary" href="#/library">返回公式库</a>');
  const f = existing || { id: '', title: '', subject: '物理', course: '', chapter: '', section: '', tags: [], aliases: [], latex: '', acceptedLatex: [], symbols: '', conditions: '', derivation: '', commonMistakes: '', example: '', source: '', auditStatus: 'pending', highRisk: false, version: 1, isSeed: false };
  const alts = (f.acceptedLatex || []).filter(t => t && t !== f.latex).join('\n');
  const auditOpts = Object.entries(AUDIT_LABEL).map(([k, v]) => '<option value="' + k + '"' + (f.auditStatus === k ? ' selected' : '') + '>' + esc(v) + '</option>').join('');
  const field = (label, control, hint = '', cls = '') => '<label class="field ' + cls + '"><span class="field-label">' + label + '</span>' + control + (hint ? '<span class="field-hint">' + hint + '</span>' : '') + '</label>';
  const preview = f.latex ? katexHtml(f.latex, { displayMode: true }) : '<span class="preview-placeholder">在下方输入 LaTeX，实时预览会出现在这里</span>';
  return '<div class="view view-editor"><a class="back-link" href="' + (existing ? '#/formula/' + encodeURIComponent(existing.id) : '#/library') + '">' + icon('left', 16) + (existing ? '返回公式详情' : '返回公式库') + '</a>'
    + pageHead('FORMULA EDITOR', existing ? '编辑公式' : '新增公式', existing ? (existing.isSeed ? '这是内置公式。修改后会更新公式内容，已有学习记录与到期时间保持不变。' : '修改公式内容后保存。LaTeX 主公式变化不会影响已有变体的学习记录。') : '录入一条自己的公式。标有 * 的为必填项；审核状态与来源请如实填写。')
    + '<form id="formulaForm" data-id="' + esc(existing ? existing.id : '') + '" novalidate autocomplete="off"><div class="editor-grid"><div class="editor-main">'
    + '<section class="card card-pad form-section"><div class="form-section-head"><span class="step-num">01</span><h3>基本信息</h3><p>名称、学科与分类，用于检索和分组。</p></div><div class="form-grid">'
    + field('公式名称 <i>*</i>', '<input type="text" name="title" maxlength="120" placeholder="例如：麦克斯韦方程组的积分形式" value="' + esc(f.title) + '" required>', '', 'span-2')
    + field('学科 <i>*</i>', '<input type="text" name="subject" list="subjectList" maxlength="40" placeholder="数学 / 物理 / 化学…" value="' + esc(f.subject) + '"><datalist id="subjectList">' + SUBJECT_SUGGESTIONS.map(s => '<option value="' + esc(s) + '"></option>').join('') + '</datalist>')
    + field('课程', '<input type="text" name="course" maxlength="80" placeholder="例如：大学物理（下册）" value="' + esc(f.course) + '">')
    + field('章节', '<input type="text" name="chapter" maxlength="80" placeholder="例如：第10章 静电场" value="' + esc(f.chapter) + '">')
    + field('小节 / 主题', '<input type="text" name="section" maxlength="80" placeholder="例如：高斯定理" value="' + esc(f.section) + '">')
    + field('标签', '<input type="text" name="tags" maxlength="200" placeholder="逗号分隔，例如：电磁学, 高斯定理" value="' + esc((f.tags || []).join(', ')) + '">', '用于筛选和条件检索。', 'span-2')
    + field('别名 / 别称', '<input type="text" name="aliases" maxlength="200" placeholder="逗号分隔，例如：高斯定律, Gauss law" value="' + esc((f.aliases || []).join(', ')) + '">', '输入曾用名、英文名或口头简称，搜索时也能找到。', 'span-2')
    + '</div></section>'
    + '<section class="card card-pad form-section"><div class="form-section-head"><span class="step-num">02</span><h3>公式内容</h3><p>主公式用于展示与默写核对；等价写法会一起出现在答案中。</p></div><div class="form-grid">'
    + field('LaTeX 主公式 <i>*</i>', '<textarea id="latexInput" name="latex" class="mono" rows="3" spellcheck="false" placeholder="例如：\\oint_{S} \\vec{E}\\cdot d\\vec{S} = \\dfrac{q_{内}}{\\varepsilon_{0}}" required>' + esc(f.latex) + '</textarea>', '不需要写两侧的 $ 符号。使用标准 LaTeX 数学语法。', 'span-2')
    + '<div class="math-preview-wrap span-2"><div class="preview-label">实时预览 <span id="latexStatus" class="preview-status">' + (f.latex ? '已加载 KaTeX 0.16.11' : '等待输入') + '</span></div><div id="latexPreview" class="latex-preview">' + preview + '</div><div id="latexError" class="latex-error" role="alert"></div></div>'
    + field('等价写法', '<textarea name="acceptedLatex" class="mono" rows="3" spellcheck="false" placeholder="每行一条；所有写法都会被核对接受">' + esc(alts) + '</textarea>', '每行一条 LaTeX，主公式会自动包含，不需要重复填写。无法解析的等价写法会被忽略并提示。', 'span-2')
    + field('符号与单位', '<textarea name="symbols" rows="3" placeholder="说明每个符号的物理意义与单位；可用 $...$ 内嵌数学，例如：$F$ 为回复力（N）">' + esc(f.symbols) + '</textarea>', '这段内容会出现在「识别」和「默写」的核对答案中。', 'span-2')
    + field('适用条件', '<textarea name="conditions" rows="3" placeholder="公式在什么模型、范围或假设下成立？有什么符号约定？">' + esc(f.conditions) + '</textarea>', '高风险公式会额外生成「条件判断」变体。', 'span-2')
    + field('推导要点', '<textarea name="derivation" rows="3" placeholder="可选：关键步骤或前提，帮助学生回忆而不是死记。">' + esc(f.derivation) + '</textarea>', '', 'span-2')
    + field('常见错误', '<textarea name="commonMistakes" rows="3" placeholder="可选：易漏的系数、符号、适用边界等。">' + esc(f.commonMistakes) + '</textarea>', '', 'span-2')
    + field('例题', '<textarea name="example" rows="3" placeholder="可选：一个简短的情境或用法说明。">' + esc(f.example) + '</textarea>', '', 'span-2')
    + '</div></section></div>'
    + '<aside class="editor-side"><section class="card card-pad form-section"><div class="form-section-head"><span class="step-num">03</span><h3>审核与来源</h3><p>没有来源的公式不会被标为「已核对」。</p></div>'
    + '<label class="field"><span class="field-label">审核状态</span><select name="auditStatus">' + auditOpts + '</select><span class="field-hint">「已核对资料」必须填写来源，否则保存时会自动降级为「待复核」。</span></label>'
    + '<label class="field"><span class="field-label">来源</span><input type="text" name="source" maxlength="300" placeholder="教材章节 / 课件页码 / 网址或自建说明" value="' + esc(f.source) + '"><span class="field-hint">请写可追溯的出处，方便日后复核。</span></label>'
    + '<label class="check-row"><input type="checkbox" name="highRisk"' + (f.highRisk ? ' checked' : '') + '><span class="check-box"></span><span><b>易混公式</b><small>启用后额外增加「条件判断」变体，复习时要求说出适用前提与易错点。</small></span></label>'
    + '<div id="editorError" class="form-error" role="alert"></div>'
    + '<div class="editor-actions"><button type="button" class="btn btn-primary btn-lg" data-action="save-formula">' + icon('check', 17) + '保存公式</button><a class="btn btn-secondary" href="' + (existing ? '#/formula/' + encodeURIComponent(existing.id) : '#/library') + '">取消</a></div>'
    + '<p class="helper-text">保存后公式的 LaTeX 会用 KaTeX 校验；校验失败时不会写入。</p>'
    + '</section></aside></div></form></div>';
}

function updateLatexPreview() {
  const input = document.getElementById('latexInput'); if (!input) return;
  const preview = document.getElementById('latexPreview'); const errEl = document.getElementById('latexError'); const status = document.getElementById('latexStatus');
  const tex = input.value.trim();
  if (!preview) return;
  if (!tex) { preview.innerHTML = '<span class="preview-placeholder">在下方输入 LaTeX，实时预览会出现在这里</span>'; if (errEl) errEl.textContent = ''; if (status) status.textContent = '等待输入'; return; }
  const err = validateLatex(tex);
  if (err) {
    preview.innerHTML = '<code class="tex-fallback">' + esc(tex) + '</code>';
    if (errEl) errEl.textContent = 'LaTeX 暂时无法解析：' + err;
    if (status) { status.textContent = '解析失败'; status.className = 'preview-status is-error'; }
  } else {
    preview.innerHTML = katexHtml(tex, { displayMode: true });
    if (errEl) errEl.textContent = '';
    if (status) { status.textContent = '解析通过'; status.className = 'preview-status is-ok'; }
  }
}

// ---------- 错题本 ----------
function renderMistakes() {
  const now = Date.now(); const d = data(); const stats = mistakeStats(d.mistakes); const dist = errorDistribution(d.mistakes);
  const tab = state.mistakeTab === 'resolved' ? 'resolved' : 'active';
  const list = d.mistakes.filter(m => (tab === 'active' ? !m.resolved : m.resolved));
  let body;
  if (!d.mistakes.length) {
    body = emptyState('flag', '错题本还是空的', '复习时选择「没想起来」，该变体会自动进入这里，方便你补上错因并单独强化。', '<a class="btn btn-primary" href="#/today">去今日计划</a>');
  } else if (!list.length) {
    body = tab === 'active' ? emptyState('check', '没有待强化的错题', '所有错题都已掌握并移出。已解决的记录仍保留在「已解决」里。', '') : emptyState('flag', '还没有已解决的错题', '把已经掌握的错题手动移出后，会归档到这里。', '');
  } else {
    body = '<div class="mistake-list">' + list.map(m => {
      const f = findFormula(m.formulaId); const editing = state.mistakeEditId === m.id;
      const tags = Array.isArray(m.errorTypes) ? m.errorTypes : [];
      const editPanel = editing ? '<div class="mistake-edit"><div class="mistake-edit-label">这次主要错在哪里？（可多选）</div><div class="check-chips">' + ERROR_TYPES.map(t => '<label class="check-chip"><input type="checkbox" name="mistakeError" value="' + esc(t) + '"' + (tags.includes(t) ? ' checked' : '') + '><span>' + esc(t) + '</span></label>').join('') + '</div><label class="field"><span class="field-label">补充备注</span><textarea id="mistakeNote" rows="2" maxlength="300" placeholder="例如：把系数 1/2 漏掉了；记混了条件判断中的符号约定">' + esc(m.note || '') + '</textarea></label><div class="mistake-edit-actions"><button type="button" class="btn btn-primary btn-sm" data-action="save-mistake" data-id="' + esc(m.id) + '">保存</button><button type="button" class="btn btn-ghost btn-sm" data-action="edit-mistake" data-id="' + esc(m.id) + '">取消</button></div></div>' : '';
      return '<article class="card mistake-card"><div class="mistake-main"><div class="mistake-head"><h3>' + (f ? '<a href="#/formula/' + encodeURIComponent(f.id) + '">' + esc(f.title) + '</a>' : '公式已删除') + '</h3><span class="badge tone-neutral">' + esc(TYPE_LABEL[m.type] || m.type || '作答') + '</span>' + (m.resolved ? '<span class="badge tone-green">' + icon('check', 12) + '已移出</span>' : '<span class="badge tone-red">' + icon('flag', 12) + '待强化</span>') + '</div><div class="mistake-meta">' + (f ? esc(f.subject || '') + ' · ' + esc(f.chapter || '未分章节') : '') + ' · 最近出错 ' + fmtRelative(m.lastAt, now) + ' · 累计 ' + (m.count || 1) + ' 次</div>' + (f && f.latex ? '<div class="mistake-formula">' + katexHtml(f.latex, { displayMode: true }) + '</div>' : '') + '<div class="mistake-tags">' + (tags.length ? tags.map(t => '<span class="error-tag">' + esc(t) + '</span>').join('') : '<span class="muted-small">还没有标注错因</span>') + '</div>' + (m.note ? '<div class="mistake-note">' + icon('edit', 14) + '<span>' + esc(m.note) + '</span></div>' : '') + editPanel + '</div><div class="mistake-actions">' + (!m.resolved ? '<button type="button" class="btn btn-primary btn-sm" data-action="start-mistakes" data-id="' + esc(m.id) + '">' + icon('play', 14) + '强化这题</button>' : '') + '<button type="button" class="btn btn-secondary btn-sm" data-action="edit-mistake" data-id="' + esc(m.id) + '">' + icon('edit', 14) + (editing ? '收起' : '错因 / 备注') + '</button>' + (!m.resolved ? '<button type="button" class="btn btn-ghost btn-sm" data-action="resolve-mistake" data-id="' + esc(m.id) + '">' + icon('check', 14) + '已掌握，移出</button>' : '<button type="button" class="btn btn-ghost btn-sm" data-action="restore-mistake" data-id="' + esc(m.id) + '">' + icon('refresh', 14) + '恢复到待强化</button>') + '</div></article>';
    }).join('') + '</div>';
  }
  return '<div class="view view-mistakes">'
    + pageHead('MISTAKES', '错题本', '这里收的是自己「没想起来」的变体，不是按公式重复计数。补上错因，再用「强化这题」把最薄弱的地方单独练一遍。', '<button type="button" class="btn btn-primary" data-action="start-mistakes"' + (stats.active ? '' : ' disabled') + '>' + icon('play', 16) + '开始错题强化（' + stats.active + '）</button>')
    + '<div class="mini-stats"><div class="card mini-stat"><div class="mini-stat-icon amber">' + icon('flag', 20) + '</div><div><span>待强化</span><b>' + stats.active + '</b></div></div><div class="card mini-stat"><div class="mini-stat-icon green">' + icon('check', 20) + '</div><div><span>已移出</span><b>' + stats.resolved + '</b></div></div><div class="card mini-stat"><div class="mini-stat-icon plain">' + icon('edit', 20) + '</div><div><span>未标注错因</span><b>' + dist.untaggedActive + '</b></div></div></div>'
    + '<div class="tab-row" role="tablist"><button type="button" class="tab-btn' + (tab === 'active' ? ' active' : '') + '" data-action="mistake-tab" data-tab="active" role="tab" aria-selected="' + (tab === 'active') + '">待强化 <span>' + stats.active + '</span></button><button type="button" class="tab-btn' + (tab === 'resolved' ? ' active' : '') + '" data-action="mistake-tab" data-tab="resolved" role="tab" aria-selected="' + (tab === 'resolved') + '">已解决 <span>' + stats.resolved + '</span></button></div>'
    + '<p class="helper-text mistake-hint">' + icon('lightbulb', 14) + '错题强化是主动加练，不占每日到期复习额度；作答仍会按遗忘曲线正常更新下一次复习时间。已经掌握的错题不会自动移出，请自行确认后点击「已掌握，移出」。</p>'
    + body + '</div>';
}

// ---------- 统计 ----------
function renderStats() {
  const d = data(); const now = Date.now(); const settings = d.settings; const ds = dimensionStats(d.formulas, d.states, settings);
  const streak = computeStreak(d.logs, now); const today = dayStats(d.logs, now);
  const week = dailySeries(d.logs, 7, now); const weekAttempts = week.reduce((s, x) => s + x.attempts, 0); const weekCorrect = week.reduce((s, x) => s + x.correct, 0);
  const weekAcc = weekAttempts ? Math.round(weekCorrect / weekAttempts * 100) : null;
  const totalGraded = d.logs.filter(logIsGraded).length;
  const totalAttempts = Object.values(ds.dims).reduce((s, x) => s + x.introduced, 0); const totalVariants = Object.values(ds.dims).reduce((s, x) => s + x.total, 0);
  const series = dailySeries(d.logs, 14, now); const maxAttempts = Math.max(1, ...series.map(s => s.attempts));
  const dist = errorDistribution(d.mistakes); const maxErr = Math.max(1, ...Object.values(dist.counts));
  const dimOrder = ['recognize', 'write', 'condition'];
  const dimCards = dimOrder.map((k, i) => {
    const x = ds.dims[k]; const untouched = x.introduced - x.stable - x.mastered - x.review - x.learning; // 仅作说明用，不直接展示
    return '<div class="card dim-card"><div class="dim-head"><div class="dim-icon dim-' + k + '">' + icon(k === 'recognize' ? 'search' : k === 'write' ? 'edit' : 'alert', 20) + '</div><div><h3>' + esc(TYPE_LABEL[k]) + '</h3><p>' + esc(TYPE_DESCRIPTION[k]) + '</p></div></div><div class="dim-metrics"><div><span>已开始学习</span><b>' + x.introduced + '<small> / ' + x.total + '</small></b></div><div><span>该维度已稳定</span><b class="tone-green">' + x.stableDimension + '<small> 条 · ' + x.stablePct + '%</small></b></div></div><div class="progress-line"><div class="progress-track"><div class="progress-fill green" style="width:' + x.learnedPct + '%"></div></div><span>' + x.learnedPct + '% 已开始</span></div><div class="progress-line"><div class="progress-track"><div class="progress-fill forest" style="width:' + x.stablePct + '%"></div></div><span>' + x.stablePct + '% 稳定</span></div><div class="dim-breakdown"><span>学习中 <b>' + x.learning + '</b></span><span>复习中 <b>' + x.review + '</b></span><span>已稳定 <b>' + x.stable + '</b></span><span>已标熟 <b>' + x.mastered + '</b></span><span>未学 <b>' + x.unseen + '</b></span></div></div>';
  }).join('');
  const bars = series.map((s, idx) => '<div class="bar-col' + (idx === series.length - 1 ? ' today' : '') + (s.attempts === 0 ? ' empty' : '') + '" title="' + esc(s.label) + '：作答 ' + s.attempts + ' 次（新学 ' + s.newDone + '，复习 ' + s.reviewAttempts + '），独立想起 ' + s.correct + ' 次，约 ' + s.minutes + ' 分钟"><div class="bar-value">' + (s.attempts ? s.attempts : '') + '</div><div class="bar-track"><div class="bar-fill" style="height:' + (s.attempts ? Math.max(4, Math.round(s.attempts / maxAttempts * 100)) : 0) + '%"></div></div><div class="bar-label">' + esc(s.label) + '</div></div>').join('');
  const errRows = ERROR_TYPES.map(t => '<div class="err-row"><span class="err-name">' + esc(t) + '</span><div class="err-track"><div class="err-fill" style="width:' + (dist.counts[t] ? Math.max(3, Math.round(dist.counts[t] / maxErr * 100)) : 0) + '%"></div></div><b>' + dist.counts[t] + '</b></div>').join('');
  const recent = d.logs.filter(logIsGraded).slice(-12).reverse();
  const recentHtml = recent.length ? '<div class="activity-list">' + recent.map(l => {
    const f = findFormula(l.formulaId); const indep = l.grade === 'good' || l.grade === 'easy';
    const nextText = l.grade === 'again' ? '重新学习，当天稍后再见' : l.grade === 'hard' ? '不升级，缩短间隔' : (l.intervalDays ? '下次约 ' + l.intervalDays + ' 天后' : '短测后进入复习');
    return '<div class="activity-row"><div class="activity-main"><div class="activity-title">' + esc(f ? f.title : l.formulaId) + '</div><div class="activity-meta">' + esc(TYPE_LABEL[l.type] || l.type) + ' · ' + esc(fmtRelative(l.at, now)) + ' · ' + esc(nextText) + (l.wasNew ? ' · 新学' : '') + '</div></div><div class="activity-side"><span class="grade-text ' + (indep ? 'good' : 'again') + '">' + esc(gradeLabel(l.grade)) + '</span>' + (l.elapsedMs ? '<small>' + fmtDuration(l.elapsedMs / 1000) + '</small>' : '') + '</div></div>';
  }).join('') + '</div>' : emptyState('clock', '还没有作答记录', '完成第一次学习或复习后，这里会按时间列出每次自评与下一次间隔的变化。', '<a class="btn btn-primary" href="#/today">去今日计划</a>');
  return '<div class="view view-stats">'
    + pageHead('PROGRESS', '统计与掌握度', '这里看的是「真实回忆表现」，不是积分或排名。自评是主观的，所以用分维度、延迟保持与客观题正确率互相校验。', '')
    + '<div class="stats-top"><div class="card stat-card"><span class="stat-label">连续学习</span><div class="stat-value">' + streak.current + '<small> 天</small></div><span class="stat-note">最长 ' + streak.longest + ' 天 · 今天 ' + (today.attempts ? '已学习' : '还没有作答') + '</span></div><div class="card stat-card"><span class="stat-label">今日学习</span><div class="stat-value">' + today.minutes + '<small> 分钟</small></div><span class="stat-note">作答 ' + today.attempts + ' 次 · 新学 ' + today.newDone + ' 个变体</span></div><div class="card stat-card"><span class="stat-label">近 7 天正确率</span><div class="stat-value">' + (weekAcc == null ? '—' : weekAcc + '<small> %</small>') + '</div><span class="stat-note">' + weekAttempts + ' 次自评中 ' + weekCorrect + ' 次独立想起</span></div><div class="card stat-card"><span class="stat-label">综合稳定候选</span><div class="stat-value">' + ds.comprehensiveCandidates + '<small> 条</small></div><span class="stat-note">默写间隔 ≥ ' + settings.comprehensiveCandidateDays + ' 天且最近一次独立正确</span></div></div>'
    + '<section class="section-block"><div class="section-head"><div><span class="eyebrow">MASTERY</span><h2>分维度掌握度</h2></div><span class="badge tone-neutral">' + totalAttempts + ' / ' + totalVariants + ' 个变体已开始</span></div><div class="dim-grid">' + dimCards + '</div><div class="card note-card">' + icon('lightbulb', 18) + '<div><strong>怎么理解「已稳定」</strong><p>「该维度已稳定」指：在' + (settings.stableMinIntervalDays ? '至少间隔 ' + settings.stableMinIntervalDays + ' 天的无提示测验中，连续两次独立想起（或脱口而出）' : '无提示测验中') + '，且当前状态为复习中 / 已稳定 / 已标熟。默写维度达到 ' + settings.comprehensiveCandidateDays + ' 天间隔仍独立正确，标为「综合稳定候选」；它只是候选，不等于已经掌握，仍建议结合情境应用题等外部检验。手动「标熟」会直接计入稳定，但不受延迟测验约束。</p></div></div></section>'
    + '<div class="stats-two-col"><section class="section-block"><div class="section-head"><div><span class="eyebrow">LAST 14 DAYS</span><h2>近 14 天学习量</h2></div><span class="badge tone-neutral">共作答 ' + totalGraded + ' 次</span></div><div class="card chart-card"><div class="bar-chart" role="img" aria-label="近 14 天每日自评次数柱状图">' + bars + '</div><div class="chart-legend"><span><i class="lg-bar"></i>柱高为当日自评次数（新学 + 复习，同一变体重复出现也计入）</span><span class="chart-tip">从 14 天前到今天的完整序列会随日期滚动</span></div></div></section>'
    + '<section class="section-block"><div class="section-head"><div><span class="eyebrow">ERROR TYPES</span><h2>错因分布</h2></div><span class="badge tone-neutral">含已解决 ' + dist.total + ' 条</span></div><div class="card chart-card"><div class="err-chart">' + errRows + '</div>' + (dist.untaggedActive ? '<p class="helper-text">还有 ' + dist.untaggedActive + ' 条待强化错题未标注错因，去错题本补上后分布会更准确。</p>' : '<p class="helper-text">错因来自作答时或错题本里的手动标注；这里是记录次数，不是能力评分。</p>') + '</div></section></div>'
    + '<section class="section-block"><div class="section-head"><div><span class="eyebrow">RECENT ACTIVITY</span><h2>最近作答</h2></div><span class="badge tone-neutral">最近 ' + recent.length + ' 条</span></div><div class="card card-pad">' + recentHtml + '</div></section>'
    + '<div class="card note-card subtle">' + icon('info', 17) + '<div><p>MVP 只统计这些客观可核对的数据，不提供单一的「记忆分」或能力排名。公式记忆的熟练度带有自评成分，请把这里的指标当作调整学习节奏的参考，而不是结论。</p></div></div>'
    + '</div>';
}

// ---------- 设置与数据 ----------
function notificationStatus() {
  if (typeof Notification === 'undefined') return { supported: false, permission: 'unsupported', label: '当前浏览器不支持系统通知，站内提醒仍可用' };
  const p = Notification.permission;
  return { supported: true, permission: p, label: p === 'granted' ? '已允许系统通知' : p === 'denied' ? '已拒绝，请在浏览器站点设置中修改' : '尚未授权，系统通知不会弹出' };
}
function renderImportPreview() {
  const p = state.importPreview; const err = state.importError;
  if (!p) return err ? '<div class="import-error" role="alert">' + icon('alert', 16) + '<span>' + esc(err) + '</span></div>' : '';
  const parsed = p.parsed; const isBackup = parsed.kind === 'backup';
  const errs = parsed.errors || []; const warns = parsed.warnings || [];
  let summary = '';
  if (isBackup) {
    const b = parsed.backup;
    summary = '<p><strong>这是一个完整备份。</strong>包含 ' + (b.formulas || []).length + ' 条公式、' + Object.keys(b.states || {}).length + ' 条学习状态、' + (b.logs || []).length + ' 条作答日志、' + (b.mistakes || []).length + ' 条错题记录。</p><p class="helper-text">恢复会<strong>整体覆盖</strong>本机当前的公式、学习进度、统计与设置。建议先导出一份当前备份。</p>';
  } else {
    summary = '<p><strong>识别到 ' + parsed.formulas.length + ' 条可用公式</strong>' + (errs.length ? '，另有 ' + errs.length + ' 条问题需要留意。' : '。') + '</p><div class="import-mode-row"><label for="importMode">已有相同 ID 的公式</label><select id="importMode"><option value="skip">跳过已有，只添加新公式（推荐）</option><option value="overwrite">用导入内容覆盖已有公式</option></select></div><p class="helper-text">导入公式不会改动任何已有的学习状态、到期时间或错题记录。新公式的审核状态以文件内标注为准。</p>';
  }
  return '<div class="import-preview"><div class="import-file-head">' + icon('database', 18) + '<div><strong>' + esc(p.fileName) + '</strong><span>' + (isBackup ? '完整备份 · JSON' : esc(p.formatLabel || '公式导入')) + '</span></div></div>' + summary
    + (errs.length ? '<details class="import-messages" open><summary>' + icon('alert', 15) + '发现 ' + errs.length + ' 个问题（前 ' + Math.min(8, errs.length) + ' 个）</summary><ul>' + errs.slice(0, 8).map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></details>' : '')
    + (warns.length ? '<details class="import-messages warnings"><summary>' + icon('info', 15) + '提示 ' + warns.length + ' 条（前 ' + Math.min(5, warns.length) + ' 条）</summary><ul>' + warns.slice(0, 5).map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></details>' : '')
    + '<div class="import-actions"><button type="button" class="btn ' + (isBackup ? 'btn-danger' : 'btn-primary') + '" data-action="confirm-import"' + (parsed.ok ? '' : ' disabled') + '>' + (isBackup ? '确认恢复并覆盖本机数据' : '确认导入公式') + '</button><button type="button" class="btn btn-secondary" data-action="cancel-import">取消</button></div></div>';
}
function renderSettings() {
  const d = data(); const s = d.settings; const now = Date.now(); const ns = notificationStatus(); const stats = mistakeStats(d.mistakes);
  const num = (name, label, value, min, max, step, hint) => '<label class="field"><span class="field-label">' + esc(label) + '</span><input type="number" name="' + name + '" value="' + esc(String(value)) + '" min="' + min + '" max="' + max + '" step="' + (step || 1) + '"><span class="field-hint">' + esc(hint) + '</span></label>';
  const seedCount = SEED_FORMULAS.length; const highRisk = SEED_FORMULAS.filter(f => f.highRisk).length;
  const seedSubjects = Array.from(new Set(SEED_FORMULAS.map(f => f.subject)));
  const seedChapters = new Set(SEED_FORMULAS.map(f => f.subject + '|' + f.chapter)).size;
  const subjectCounts = seedSubjects.map(sub => sub + ' ' + SEED_FORMULAS.filter(f => f.subject === sub).length + ' 条').join(' · ');
  const pendingSeed = SEED_FORMULAS.filter(f => f.auditStatus === 'pending').length;
  return '<div class="view view-settings">'
    + pageHead('SETTINGS & DATA', '设置与数据', '所有公式、学习进度与统计都只保存在这台设备的浏览器里（IndexedDB），不会上传。请定期导出备份，尤其是在清理浏览器数据或更换设备之前。', '')
    + '<form id="settingsForm" novalidate autocomplete="off"><div class="settings-layout"><div class="settings-main">'
    + '<section class="card card-pad form-section"><div class="form-section-head"><span class="step-num">01</span><div><h3>学习计划</h3><p>控制每天的任务量与到点提醒。到达上限后新到期内容会顺延，已安排的复习间隔不会因此缩短。</p></div></div><div class="form-grid">' + num('dailyNewLimit', '每日新学上限（变体）', s.dailyNewLimit, 0, 200, 1, '每条公式通常有识别 + 默写两个变体；易混公式再加条件判断。') + num('dailyReviewLimit', '每日到期复习上限（变体）', s.dailyReviewLimit, 1, 500, 1, '到期量超过上限即视为积压；上限不会改写任何间隔。') + num('dailyMinutes', '每日建议时长（分钟）', s.dailyMinutes, 5, 240, 5, '仅用于今日计划的时长对照与提醒，不做强制锁定。') + '<label class="check-row span-2"><input type="checkbox" name="pauseNewWhenBacklog"' + (s.pauseNewWhenBacklog ? ' checked' : '') + '><span class="check-box"></span><span><b>积压时暂停新学</b><small>到期复习超过每日上限，或今天已用完复习额度但仍有到期内容时，新学队列自动降为 0；优先清到期复习。</small></span></label></div></section>'
    + '<section class="card card-pad form-section"><div class="form-section-head"><span class="step-num">02</span><h3>复习算法参数</h3><p>这是一套公开的「自建假设」，不是对任何商业 App 内部算法的复制。修改后只影响之后的新作答；已排好的到期时间不会被重算。</p></div><div class="form-grid">' + num('shortDelayMin', '学完后首次短测延迟（分钟）', s.shortDelayMin, 1, 240, 1, '新学独立想起后，先做一次短延迟回忆，通过才进入按天间隔。') + num('requeueDelayMin', '答错后当日重现延迟（分钟）', s.requeueDelayMin, 0, 60, 1, '0 表示立即排到本轮队尾；只影响当天重现，不改变次日复习。') + '<label class="field span-2"><span class="field-label">间隔阶梯（天，逗号分隔）</span><input type="text" name="intervals" value="' + esc((s.intervals || []).join(', ')) + '" placeholder="1, 2, 4, 7, 15, 30, 60"><span class="field-hint">至少两档、最多 12 档的正整数；会自动去重并升序排列。默认 1 → 2 → 4 → 7 → 15 → 30 → 60 天。独立想起只升一档，不跳级。</span></label>' + num('stableMinIntervalDays', '「维度已稳定」认可的最小间隔（天）', s.stableMinIntervalDays, 1, 60, 1, '最近两次无提示且独立正确的复习，各自所在间隔都不低于该值时，才记为已稳定。') + num('comprehensiveCandidateDays', '综合稳定候选的默写间隔（天）', s.comprehensiveCandidateDays, 1, 180, 1, '默写维度上次安排间隔达到该值且最近一次独立正确，列为候选。') + num('stableMinDays', '「已稳定」抽检下限（天）', s.stableMinDays, 30, 365, 1, '到达间隔末档后进入稳定抽检，下一次复习在该范围随机取一天；建议不低于 30。') + num('stableMaxDays', '「已稳定」抽检上限（天）', s.stableMaxDays, 30, 365, 1, '默认在 60–90 天之间抽检。') + '</div><div class="algo-note"><strong>当前默认节奏：</strong>新学独立想起 → 约 ' + s.shortDelayMin + ' 分钟后短测 → 通过后 ' + (s.intervals || []).join(' → ') + ' 天逐档升级；没想起则回到学习阶段、当天稍后再见，次日重新进入短测。不记得、提示后才对、独立对、脱口而出分别对应不同处理。</div></section>'
    + '<section class="card card-pad form-section"><div class="form-section-head"><span class="step-num">03</span><div><h3>提醒</h3><p>这是本地的站内提醒，不需要账号或服务器，也不会在浏览器完全关闭时由云端推送。</p></div></div><div class="form-grid">' + '<label class="check-row span-2"><input type="checkbox" name="reminderEnabled"' + (s.reminderEnabled ? ' checked' : '') + '><span class="check-box"></span><span><b>开启每日提醒</b><small>到设定时间且当天还有到期 / 新学任务时，在页面顶部显示提醒条；若已允许系统通知且页面处于打开状态，再额外弹出一条系统通知。每天最多一次。</small></span></label>' + '<label class="field"><span class="field-label">提醒时间</span><input type="time" name="reminderTime" value="' + esc(s.reminderTime || '20:00') + '"></label>'
    + '<div class="field reminder-status"><span class="field-label">系统通知权限</span><div class="permission-row"><span class="badge tone-' + (ns.permission === 'granted' ? 'green' : ns.permission === 'denied' ? 'red' : 'neutral') + '">' + esc(ns.label) + '</span>' + (ns.supported && ns.permission === 'default' ? '<button type="button" class="btn btn-secondary btn-sm" data-action="request-permission">请求通知权限</button>' : '') + '<button type="button" class="btn btn-ghost btn-sm" data-action="test-reminder">测试提醒</button></div><span class="field-hint">即使没有系统通知权限，站内提醒条也会在应用打开时显示。离开页面后不会推送。</span></div>'
    + '</div></section>'
    + '<div id="settingsError" class="form-error" role="alert">' + esc(state.settingsError || '') + '</div><div class="settings-save-bar"><button type="button" class="btn btn-primary btn-lg" data-action="save-settings">' + icon('check', 17) + '保存设置</button><button type="button" class="btn btn-ghost" data-action="default-settings">填入默认参数</button><span class="helper-text">修改参数后不会补算或重排已有到期时间。</span></div></div>'
    + '<aside class="settings-side"><section class="card card-pad data-card"><div class="card-head-row"><h3>数据管理</h3><span class="badge tone-neutral">' + icon('lock', 12) + '仅本机</span></div><div class="data-counts"><div><b>' + d.formulas.length + '</b><span>公式</span></div><div><b>' + Object.keys(d.states).length + '</b><span>学习状态</span></div><div><b>' + d.logs.length + '</b><span>作答日志</span></div><div><b>' + (stats.active + stats.resolved) + '</b><span>错题</span></div></div><div class="data-actions"><button type="button" class="btn btn-primary btn-block" data-action="export-backup">' + icon('download', 16) + '导出完整备份（JSON）</button><button type="button" class="btn btn-secondary btn-block" data-action="export-json">' + icon('download', 16) + '只导出公式（JSON）</button><button type="button" class="btn btn-secondary btn-block" data-action="export-markdown">' + icon('download', 16) + '只导出公式（Markdown）</button><button type="button" class="btn btn-warm btn-block" data-action="pick-import">' + icon('upload', 16) + '导入公式或恢复备份</button><input id="importFile" type="file" accept=".json,.md,.markdown,.txt,application/json,text/markdown,text/plain" hidden></div><p class="helper-text">支持 .json（公式数组 / {formulas:[…]} / 完整备份）与 .md（本应用导出的 Markdown 格式）。单个文件不超过 5 MB。导入前会先显示预览，不会直接写入。</p>' + renderImportPreview() + '<div class="danger-zone"><div class="danger-title">清空并恢复内置题库</div><p>会删除你新增和修改过的公式、全部学习进度、作答日志、错题和自定义设置，然后重新载入内置的 ' + seedCount + ' 条公式与默认参数。</p>' + (state.confirmReset ? '<div class="confirm-panel"><div><strong>确定清空？</strong><p>此操作不可撤销。如果还需要当前进度，请先取消并导出完整备份。</p></div><div class="confirm-actions"><button type="button" class="btn btn-danger btn-sm" data-action="do-reset">确认清空并重置</button><button type="button" class="btn btn-secondary btn-sm" data-action="cancel-reset">取消</button></div></div>' : '<button type="button" class="btn btn-danger btn-sm" data-action="ask-reset">' + icon('trash', 15) + '清空数据并重置</button>') + '</div></section>'
    + '<section class="card card-pad data-card"><div class="card-head-row"><h3>内置公式库</h3><span class="badge tone-green">' + seedCount + ' 条 · ' + seedSubjects.length + ' 个学科</span></div><dl class="meta-list"><div class="meta-row"><dt>名称</dt><dd>' + esc(SEED_META.name) + '</dd></div><div class="meta-row"><dt>范围</dt><dd>' + esc(subjectCounts) + '；覆盖 ' + seedChapters + ' 个学科章节分组。其中 ' + highRisk + ' 条易混/高风险公式带「条件判断」变体；' + pendingSeed + ' 条来自 GPT 整理稿、标为「待复核」</dd></div><div class="meta-row"><dt>整理依据</dt><dd>' + esc(SEED_META.source) + '</dd></div><div class="meta-row"><dt>校对日期</dt><dd>' + esc(SEED_META.curatedAt) + '</dd></div></dl><p class="helper-text">' + esc(SEED_META.auditNote) + ' 这是个人自用工具，不替代教材、老师或考试的最终答案。入门公式：数学、物理、化学、生物、工程、计算机等分类可在「新增公式」中自由填写。</p></section>'
    + '<section class="card card-pad data-card"><div class="card-head-row"><h3>离线与兼容</h3><span class="badge tone-neutral">PWA</span></div><p class="helper-text">应用可安装到桌面或手机主屏幕。首次在线打开后，核心页面、KaTeX 渲染资源与字体由 Service Worker 缓存，可离线使用。若浏览器处于隐私模式或无痕窗口，IndexedDB 与缓存可能不会持久化。</p></section>'
    + '<section class="card card-pad data-card"><div class="card-head-row"><h3>手机使用与公式更新</h3><span class="badge tone-green">Android</span></div><p class="helper-text"><b>手机安装：</b>用 Android Chrome 打开 <a href="https://guan-guan1.github.io/formula-memory/" target="_blank" rel="noopener">guan-guan1.github.io/formula-memory/</a>，等页面完整加载一次后，点浏览器菜单 ⋮ →「安装应用」或「添加到主屏幕」。</p><p class="helper-text"><b>电脑改公式 → 手机同步内容：</b>学习记录以手机为准。电脑上改好公式后导出「只导出公式（JSON）」，把文件发到手机；在手机本页点「导入公式或恢复备份」，选择该 JSON，在预览的「已有相同 ID 的公式」里选择<b>用导入内容覆盖已有公式</b>，再点<b>确认导入公式</b>；导入公式不会改动已有学习进度。导入前先导出一次手机完整备份。</p><p class="helper-text"><b>注意：</b>完整备份是整库快照，只用于换机恢复或回滚，不要拿电脑的完整备份更新手机，否则会覆盖手机进度。清除浏览器数据或换浏览器都会丢失本机记录；手机离线可用仅指安装后打开过的应用，离线期间的修改会在下次联网时仍保存在本机，但不会自动上传或同步到电脑。</p><p class="helper-text"><b>发布更新：</b>把改动推送到 GitHub 后，手机在联网状态重新打开应用即可拉取新版本；若仍是旧界面，关闭应用再打开一次。</p></section>'
    + '</aside></div></form></div>';
}

// ---------- 路由与视图渲染 ----------
function parseRoute() {
  const raw = String(location.hash || '').replace(/^#\/?/, '');
  const path = raw.split('?')[0];
  const segs = path.split('/').filter(Boolean).map(s => { try { return decodeURIComponent(s); } catch (e) { return s; } });
  const head = segs[0] || 'today';
  if (head === 'library') return { name: 'library', id: null };
  if (head === 'formula' && segs[1]) return { name: 'formula', id: segs.slice(1).join('/') };
  if (head === 'edit') return { name: 'edit', id: segs[1] ? segs.slice(1).join('/') : null };
  if (head === 'mistakes') return { name: 'mistakes', id: null };
  if (head === 'stats') return { name: 'stats', id: null };
  if (head === 'settings') return { name: 'settings', id: null };
  if (head === 'session') return { name: 'session', id: null };
  return { name: 'today', id: null };
}

function render() {
  const main = document.getElementById('main'); if (!main) return;
  const r = state.route; let html = '';
  if (r.name === 'library') html = renderLibrary();
  else if (r.name === 'formula') html = renderFormulaDetail();
  else if (r.name === 'edit') html = renderEditor();
  else if (r.name === 'mistakes') html = renderMistakes();
  else if (r.name === 'stats') html = renderStats();
  else if (r.name === 'settings') html = renderSettings();
  else if (r.name === 'session') html = state.session ? renderStudy() : emptyState('today', '还没有开始学习', '从今日计划或公式库里选择要练习的内容。', '<a class="btn btn-primary" href="#/today">返回今日计划</a>');
  else html = renderToday();
  main.innerHTML = html;
  renderTopbar();
  updateShellActive();
  renderReminderBanner();
  if (state.focusSearchOnRender) {
    state.focusSearchOnRender = false;
    const input = document.getElementById('libSearch');
    if (input) { input.focus(); if (input.select) input.select(); }
  }
}

function updateLibraryResults() {
  const list = filteredFormulas(); const hasFilter = state.libSubject || state.libChapter || state.libTag || state.libAudit;
  const c = document.getElementById('libraryCount');
  if (c) c.innerHTML = (state.libQuery ? '「' + esc(state.libQuery) + '」找到 ' : '共找到 ') + '<b>' + list.length + '</b> 条公式' + (hasFilter ? '（已筛选）' : '');
  const res = document.getElementById('libraryResults'); if (res) res.innerHTML = libraryResultsHtml(list);
  const clr = document.querySelector('.library-toolbar .search-clear'); if (clr) clr.hidden = !state.libQuery;
}

async function reloadData() {
  const loaded = await DB.loadAll();
  state.data = {
    formulas: (loaded.formulas || []).slice().sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)),
    states: loaded.states || {}, logs: loaded.logs || [], mistakes: loaded.mistakes || [],
    settings: normalizeSettings(loaded.settings || DEFAULT_SETTINGS), seeded: loaded.seeded || null
  };
}

// ---------- 提醒 ----------
function displayReminder(title, body, silentSystem = false) {
  state.reminderBanner = { title, body };
  renderReminderBanner();
  if (silentSystem) return;
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.visibilityState === 'visible') {
    try { new Notification(title, { body, tag: 'formula-memory-reminder', icon: './icons/icon-192.png' }); } catch (e) { /* 某些移动浏览器只允许通过 Service Worker 通知，此时保留站内提醒条即可 */ }
  }
}

async function checkReminder() {
  if (checkReminder._running) return; checkReminder._running = true;
  try {
    const s = data().settings; if (!s || !s.reminderEnabled) return;
    const now = Date.now(); const todayKey = dateKey(now);
    if (s.lastReminderDate === todayKey) return;
    const m = /^(\d{2}):(\d{2})$/.exec(String(s.reminderTime || '')); if (!m) return;
    const target = new Date(now); target.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (now < target.getTime()) return;
    const plan = planNow(now); const total = plan.dueQueue.length + plan.newQueue.length + plan.pendingShortCount;
    if (total <= 0) return;
    s.lastReminderDate = todayKey; await DB.setMeta('settings', s);
    const parts = []; if (plan.dueQueue.length) parts.push(plan.dueQueue.length + ' 个到期复习'); if (plan.newQueue.length) parts.push(plan.newQueue.length + ' 个新学变体'); if (plan.pendingShortCount) parts.push(plan.pendingShortCount + ' 个等待中的短测');
    displayReminder('该复习了', '今天还有 ' + parts.join('、') + '。花十几分钟，把快要忘掉的公式拉回来。');
  } finally { checkReminder._running = false; }
}

function readNumberField(form, name) { const el = form && form.elements[name]; return el ? String(el.value).trim() : ''; }

// ---------- 动作 ----------
const actions = {
  'focus-search': () => {
    if (state.route.name === 'library') { const input = document.getElementById('libSearch'); if (input) { input.focus(); if (input.select) input.select(); } }
    else { state.focusSearchOnRender = true; if (location.hash === '#/library') { state.route = parseRoute(); render(); } else location.hash = '#/library'; }
  },
  'dismiss-reminder': () => { state.reminderBanner = null; renderReminderBanner(); },
  'start-review': () => { startReviewSession(); },
  'start-new': () => { startNewSession(); },
  'reveal': () => { revealCard(); },
  'hint': () => { hintCard(); },
  'grade': async (el) => { await handleGradeClick(el.dataset.grade); },
  'exit-session': () => {
    const s = state.session;
    if (s && !s.done && s.mode !== 'practice' && (s.grades.again || s.grades.hard || s.grades.good || s.grades.easy)) showToast('本轮已作答的内容都已保存，下次回到今日计划继续', 'info'); else showToast('已退出学习', 'info');
    state.session = null; state.route = { name: 'today', id: null };
    if (location.hash === '#/today') render(); else location.hash = '#/today';
  },
  'toggle-session-tag': async (el) => { await toggleSessionErrorTag(el.dataset.tag); },
  'finish-tag': () => { const s = state.session; if (!s) return; s.tagMistakeId = null; advanceSession(); },
  'practice-next': () => { advanceSession(); },
  'practice-formula': (el) => { startPracticeSession(el.dataset.id); },
  'clear-search': () => { state.libQuery = ''; state.libLimit = LIB_PAGE; render(); const input = document.getElementById('libSearch'); if (input) input.focus(); },
  'clear-library-filters': () => { state.libQuery = ''; state.libSubject = ''; state.libChapter = ''; state.libTag = ''; state.libAudit = ''; state.libLimit = LIB_PAGE; render(); },
  'library-more': () => { state.libLimit += LIB_PAGE; updateLibraryResults(); },
  'search-tag': (el) => {
    state.libQuery = ''; state.libSubject = ''; state.libChapter = ''; state.libAudit = ''; state.libTag = el.dataset.tag || ''; state.libLimit = LIB_PAGE;
    if (location.hash === '#/library') { state.route = parseRoute(); render(); } else location.hash = '#/library';
  },
  'export-markdown': () => {
    const formulas = data().formulas; if (!formulas.length) { showToast('公式库是空的，没有可导出的内容', 'info'); return; }
    downloadText('formula-library-' + dateKey(Date.now()) + '.md', formulasToMarkdown(formulas), 'text/markdown;charset=utf-8');
    showToast('已导出 ' + formulas.length + ' 条公式为 Markdown', 'success');
  },
  'save-formula': async () => {
    const form = document.getElementById('formulaForm'); if (!form) return;
    const errEl = document.getElementById('editorError'); if (errEl) errEl.textContent = '';
    const existing = form.dataset.id ? findFormula(form.dataset.id) : null;
    const v = (n) => String(form.elements[n] && form.elements[n].value || '').trim();
    const raw = {
      title: v('title'), subject: v('subject'), course: v('course'), chapter: v('chapter'), section: v('section'),
      tags: v('tags'), aliases: v('aliases'), latex: v('latex'), acceptedLatex: v('acceptedLatex').split(/\r?\n/).map(x => x.trim()).filter(Boolean),
      symbols: v('symbols'), conditions: v('conditions'), derivation: v('derivation'), commonMistakes: v('commonMistakes'), example: v('example'),
      source: v('source'), auditStatus: v('auditStatus'), highRisk: !!(form.elements.highRisk && form.elements.highRisk.checked)
    };
    if (existing) { raw.id = existing.id; raw.version = (Number(existing.version) || 1) + 1; raw.order = existing.order; raw.isSeed = existing.isSeed === true; }
    const maxOrder = data().formulas.reduce((m, f) => Math.max(m, Number(f.order) || 0), 0);
    const res = normalizeFormula(raw, { validateLatex, createId: () => makeId('U'), order: existing ? existing.order : maxOrder + 1, nowIso: new Date().toISOString() });
    if (res.errors.length) {
      state.editorError = res.errors.join('；');
      if (errEl) { errEl.textContent = '保存失败：' + state.editorError; errEl.scrollIntoView({ block: 'nearest' }); }
      showToast('公式没有保存，请检查填写内容', 'error'); return;
    }
    const formula = res.formula;
    await DB.putOne('formulas', formula);
    const idx = data().formulas.findIndex(f => f.id === formula.id);
    if (idx >= 0) data().formulas[idx] = formula; else data().formulas.push(formula);
    sortFormulas(); state.editorError = '';
    const turnedOff = existing && existing.highRisk && !formula.highRisk && data().states[formula.id + '::condition'];
    if (turnedOff) showToast('已保存；条件判断变体已停用，但它的历史学习记录仍保留', 'info');
    else showToast((existing ? '已保存修改' : '已新增公式') + (res.warnings.length ? '（' + res.warnings[0] + '）' : ''), 'success');
    const target = '#/formula/' + encodeURIComponent(formula.id);
    if (location.hash === target) { state.route = { name: 'formula', id: formula.id }; render(); window.scrollTo(0, 0); } else location.hash = target;
  },
  'pause-variant': async (el) => {
    const st = data().states[el.dataset.id]; if (!st) return;
    const next = suspendState(st, Date.now()); if (!next || next === st) return;
    data().states[el.dataset.id] = next; await DB.putOne('states', next); render(); showToast('已暂停这个变体，原到期计划保留', 'info');
  },
  'master-variant': async (el) => {
    const st = data().states[el.dataset.id]; if (!st) return;
    const next = markMastered(st, Date.now()); data().states[el.dataset.id] = next; await DB.putOne('states', next); render(); showToast('已标熟，不再自动安排复习', 'success');
  },
  'resume-variant': async (el) => {
    const st = data().states[el.dataset.id]; if (!st) return;
    const next = resumeState(st, Date.now(), data().settings); data().states[el.dataset.id] = next; await DB.putOne('states', next); render(); showToast('已恢复学习，按当前间隔重新安排', 'success');
  },
  'ask-delete-formula': (el) => { state.confirmDeleteId = el.dataset.id; render(); },
  'cancel-delete-formula': () => { state.confirmDeleteId = null; render(); },
  'confirm-delete-formula': async (el) => {
    const id = el.dataset.id; const f = findFormula(id); if (!f) return;
    if (f.isSeed) { showToast('内置种子公式不能删除，可以编辑它或暂停相关变体', 'info'); state.confirmDeleteId = null; render(); return; }
    const vids = variantsForFormula(f).map(c => c.variantId);
    for (const vid of vids) { if (data().states[vid]) await DB.deleteOne('states', vid); delete data().states[vid]; }
    const mis = data().mistakes.filter(m => m.formulaId === id);
    for (const m of mis) await DB.deleteOne('mistakes', m.id);
    await DB.deleteOne('formulas', id);
    data().formulas = data().formulas.filter(x => x.id !== id); data().mistakes = data().mistakes.filter(m => m.formulaId !== id);
    state.confirmDeleteId = null; state.mistakeEditId = null;
    showToast('已删除公式及其学习状态、错题', 'success');
    location.hash = '#/library';
  },
  'mistake-tab': (el) => { state.mistakeTab = el.dataset.tab === 'resolved' ? 'resolved' : 'active'; state.mistakeEditId = null; render(); },
  'start-mistakes': (el) => { startMistakeSession(el.dataset.id || null); },
  'edit-mistake': (el) => { state.mistakeEditId = state.mistakeEditId === el.dataset.id ? null : el.dataset.id; render(); },
  'save-mistake': async (el) => {
    const id = el.dataset.id; const m = data().mistakes.find(x => x.id === id); if (!m) return;
    const noteEl = document.getElementById('mistakeNote'); m.note = noteEl ? noteEl.value.trim().slice(0, 300) : (m.note || '');
    m.errorTypes = Array.from(document.querySelectorAll('input[name="mistakeError"]:checked')).map(i => i.value).filter(t => ERROR_TYPES.includes(t));
    await DB.putOne('mistakes', m); state.mistakeEditId = null; render(); showToast('错因与备注已保存', 'success');
  },
  'resolve-mistake': async (el) => {
    const m = data().mistakes.find(x => x.id === el.dataset.id); if (!m) return;
    m.resolved = true; m.resolvedAt = Date.now(); await DB.putOne('mistakes', m); if (state.mistakeEditId === m.id) state.mistakeEditId = null; render(); showToast('已移出待强化，归档到「已解决」', 'success');
  },
  'restore-mistake': async (el) => {
    const m = data().mistakes.find(x => x.id === el.dataset.id); if (!m) return;
    m.resolved = false; m.resolvedAt = null; await DB.putOne('mistakes', m); render(); showToast('已恢复到待强化', 'info');
  },
  'save-settings': async () => {
    const form = document.getElementById('settingsForm'); const errEl = document.getElementById('settingsError'); if (!form) return;
    const errors = [];
    const checks = [['dailyNewLimit', '每日新学上限', 0, 200], ['dailyReviewLimit', '每日到期复习上限', 1, 500], ['dailyMinutes', '每日建议时长', 5, 240], ['shortDelayMin', '短测延迟', 1, 240], ['requeueDelayMin', '答错后重现延迟', 0, 60], ['stableMinIntervalDays', '维度稳定最小间隔', 1, 60], ['comprehensiveCandidateDays', '综合稳定候选间隔', 1, 180], ['stableMinDays', '稳定抽检下限', 30, 365], ['stableMaxDays', '稳定抽检上限', 30, 365]];
    const vals = {};
    for (const [name, label, lo, hi] of checks) {
      const raw = readNumberField(form, name); const n = Number(raw);
      if (raw === '' || !Number.isInteger(n) || n < lo || n > hi) { errors.push(label + '需为 ' + lo + '–' + hi + ' 的整数'); continue; }
      vals[name] = n;
    }
    const ivRaw = readNumberField(form, 'intervals'); const parts = ivRaw ? ivRaw.split(/[,，\s]+/).filter(Boolean) : [];
    let intervals = [];
    if (parts.length < 2 || parts.length > 12 || parts.some(p => !/^\d+$/.test(p) || Number(p) < 1 || Number(p) > 365)) errors.push('间隔阶梯需为 2–12 个 1–365 的正整数，用逗号分隔');
    else intervals = Array.from(new Set(parts.map(Number))).sort((a, b) => a - b);
    if (!errors.length) {
      if (vals.stableMinDays < Math.max(30, intervals[intervals.length - 1])) errors.push('稳定抽检下限不能低于最大间隔，且至少为 30 天');
      if (vals.stableMaxDays < vals.stableMinDays) errors.push('稳定抽检上限不能小于下限');
    }
    if (errors.length) {
      state.settingsError = errors.join('；');
      if (errEl) { errEl.textContent = state.settingsError; errEl.scrollIntoView({ block: 'nearest' }); }
      showToast('设置没有保存，请检查标出的问题', 'error'); return;
    }
    const prev = data().settings; const settings = normalizeSettings({
      dailyNewLimit: vals.dailyNewLimit, dailyReviewLimit: vals.dailyReviewLimit, dailyMinutes: vals.dailyMinutes, intervals,
      shortDelayMin: vals.shortDelayMin, requeueDelayMin: vals.requeueDelayMin, stableMinIntervalDays: vals.stableMinIntervalDays,
      comprehensiveCandidateDays: vals.comprehensiveCandidateDays, stableMinDays: vals.stableMinDays, stableMaxDays: vals.stableMaxDays,
      pauseNewWhenBacklog: !!(form.elements.pauseNewWhenBacklog && form.elements.pauseNewWhenBacklog.checked),
      reminderEnabled: !!(form.elements.reminderEnabled && form.elements.reminderEnabled.checked),
      reminderTime: readNumberField(form, 'reminderTime') || prev.reminderTime, lastReminderDate: prev.lastReminderDate
    });
    await DB.setMeta('settings', settings); data().settings = settings; state.settingsError = '';
    render();
    await checkReminder();
    showToast('设置已保存，新设置只影响之后的作答', 'success');
  },
  'default-settings': () => {
    const form = document.getElementById('settingsForm'); if (!form) return;
    const d = normalizeSettings(DEFAULT_SETTINGS);
    for (const key of ['dailyNewLimit', 'dailyReviewLimit', 'dailyMinutes', 'shortDelayMin', 'requeueDelayMin', 'stableMinIntervalDays', 'comprehensiveCandidateDays', 'stableMinDays', 'stableMaxDays', 'reminderTime']) {
      if (form.elements[key]) form.elements[key].value = d[key];
    }
    if (form.elements.intervals) form.elements.intervals.value = d.intervals.join(', ');
    if (form.elements.pauseNewWhenBacklog) form.elements.pauseNewWhenBacklog.checked = d.pauseNewWhenBacklog;
    if (form.elements.reminderEnabled) form.elements.reminderEnabled.checked = false;
    state.settingsError = ''; const errEl = document.getElementById('settingsError'); if (errEl) errEl.textContent = '';
    showToast('已填入默认参数，点击「保存设置」后生效', 'info');
  },
  'request-permission': async () => {
    if (typeof Notification === 'undefined') { showToast('当前浏览器不支持系统通知，站内提醒仍可用', 'info'); return; }
    try { const p = await Notification.requestPermission(); render(); showToast(p === 'granted' ? '已允许系统通知' : p === 'denied' ? '系统通知被拒绝，站内提醒仍可用' : '尚未授权，可稍后重试', 'info'); } catch (e) { showToast('无法请求通知权限：' + (e && e.message || e), 'error'); }
  },
  'test-reminder': () => {
    displayReminder('提醒测试', '到点后，这里会提示你今天还有多少公式需要复习。学习记录只保存在本机。');
    const ns = notificationStatus();
    showToast(ns.permission === 'granted' ? '站内提醒与系统通知测试已发送' : '站内提醒已显示；系统通知未授权或当前浏览器不支持', 'info');
  },
  'export-backup': () => {
    const d = data(); const backup = { app: 'formula-memory', kind: 'backup', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), formulas: d.formulas, states: Object.values(d.states), logs: d.logs, mistakes: d.mistakes, settings: d.settings };
    downloadText('formula-memory-backup-' + dateKey(Date.now()) + '.json', JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
    showToast('完整备份已生成：公式、进度、日志、错题与设置', 'success');
  },
  'export-json': () => {
    const d = data(); if (!d.formulas.length) { showToast('公式库是空的，没有可导出的内容', 'info'); return; }
    const pack = { app: 'formula-memory', kind: 'formulas', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), formulas: d.formulas };
    downloadText('formula-library-' + dateKey(Date.now()) + '.json', JSON.stringify(pack, null, 2), 'application/json;charset=utf-8');
    showToast('已导出 ' + d.formulas.length + ' 条公式（不含学习进度）', 'success');
  },
  'pick-import': () => { const input = document.getElementById('importFile'); if (input) { input.value = ''; input.click(); } },
  'confirm-import': async () => {
    const p = state.importPreview; if (!p || !p.parsed || !p.parsed.ok) { showToast('没有可导入的内容', 'info'); return; }
    const parsed = p.parsed;
    if (parsed.kind === 'backup') {
      await DB.restoreBackup(parsed.backup); await reloadData(); state.importPreview = null; state.importError = ''; state.session = null; state.reminderBanner = null; state.confirmReset = false;
      showToast('备份已恢复，共 ' + data().formulas.length + ' 条公式', 'success');
      if (location.hash === '#/settings') render(); else location.hash = '#/settings';
      return;
    }
    const modeEl = document.getElementById('importMode'); const mode = modeEl && modeEl.value === 'overwrite' ? 'overwrite' : 'skip';
    const res = mergeFormulaLists(data().formulas, parsed.formulas, mode);
    await DB.putMany('formulas', res.formulas);
    data().formulas = res.formulas.slice(); sortFormulas(); state.importPreview = null; state.importError = '';
    render(); showToast('导入完成：新增 ' + res.added + ' 条，更新 ' + res.updated + ' 条，跳过 ' + res.skipped + ' 条已有公式', res.added + res.updated > 0 ? 'success' : 'info');
  },
  'cancel-import': () => { state.importPreview = null; state.importError = ''; render(); },
  'ask-reset': () => { state.confirmReset = true; render(); },
  'cancel-reset': () => { state.confirmReset = false; render(); },
  'do-reset': async () => {
    await DB.resetToSeed(SEED_FORMULAS, SEED_META, normalizeSettings(DEFAULT_SETTINGS)); await reloadData();
    state.session = null; state.importPreview = null; state.importError = ''; state.confirmReset = false; state.mistakeEditId = null; state.reminderBanner = null; state.settingsError = ''; state.mistakeTab = 'active';
    showToast('已清空记录并恢复内置公式库与默认设置', 'success');
    if (location.hash === '#/settings') { state.route = { name: 'settings', id: null }; render(); } else location.hash = '#/settings';
  }
};

async function handleImportFile(input) {
  const file = input.files && input.files[0]; if (!file) return;
  try {
    if (file.size > 5 * 1024 * 1024) { state.importPreview = null; state.importError = '文件超过 5 MB，请拆分后再导入'; render(); return; }
    const name = file.name || ''; const m = /\.([^.]+)$/.exec(name); const ext = (m ? m[1] : '').toLowerCase();
    if (!['json', 'md', 'markdown', 'txt'].includes(ext)) { state.importPreview = null; state.importError = '不支持的文件类型：请选择 .json 或 .md（本工具导出的 Markdown 格式）'; render(); return; }
    const text = await file.text();
    let parsed; let formatLabel;
    if (ext === 'json') { parsed = parseJsonImport(text, { validateLatex }); formatLabel = parsed.kind === 'backup' ? '完整备份 · JSON' : '公式 · JSON'; }
    else { parsed = parseMarkdownImport(text, { validateLatex }); parsed.kind = 'formulas'; formatLabel = '公式 · Markdown'; }
    state.importPreview = { fileName: name, formatLabel, parsed }; state.importError = '';
  } catch (err) {
    console.error('[import]', err); state.importPreview = null; state.importError = '读取或解析文件失败：' + (err && err.message ? err.message : String(err));
  }
  render();
}

async function invokeAction(name, el, event) {
  const fn = actions[name]; if (!fn) return;
  if (state.busy) return;
  state.busy = true;
  try { await fn(el || {}, event || null); }
  catch (err) { console.error('[action ' + name + ']', err); showToast('操作没有完成：' + (err && err.message ? err.message : String(err)), 'error'); }
  finally { state.busy = false; }
}

// ---------- 事件与启动 ----------
function bindEvents() {
  document.addEventListener('click', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('[data-action]') : null; if (!el) return;
    const name = el.dataset.action; if (!actions[name]) return;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return;
    e.preventDefault(); invokeAction(name, el, e);
  });
  document.addEventListener('change', (e) => {
    const t = e.target; if (!t) return;
    if (t.matches && t.matches('[data-lib-filter]')) {
      const key = t.dataset.libFilter; const v = t.value || '';
      if (key === 'subject') state.libSubject = v; else if (key === 'chapter') state.libChapter = v; else if (key === 'tag') state.libTag = v; else if (key === 'audit') state.libAudit = v;
      state.libLimit = LIB_PAGE; render();
    } else if (t.id === 'importFile') { handleImportFile(t); }
  });
  document.addEventListener('input', (e) => {
    const t = e.target; if (!t) return;
    if (t.id === 'libSearch') { state.libQuery = t.value || ''; state.libLimit = LIB_PAGE; updateLibraryResults(); }
    else if (t.id === 'latexInput') { updateLatexPreview(); }
  });
  window.addEventListener('hashchange', () => {
    state.route = parseRoute();
    if (state.route.name !== 'session') state.session = null;
    if (state.route.name !== 'mistakes') state.mistakeEditId = null;
    state.confirmDeleteId = null; state.confirmReset = false; state.editorError = '';
    if (state.route.name !== 'settings') { state.settingsError = ''; state.importPreview = null; state.importError = ''; }
    render(); window.scrollTo(0, 0);
  });
  window.addEventListener('online', () => { renderTopbar(); showToast('网络已恢复，数据仍只保存在本机', 'info'); });
  window.addEventListener('offline', () => { renderTopbar(); showToast('已离线，已加载的内容仍可正常学习', 'info'); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkReminder().catch(err => console.warn('[reminder]', err)); });
  document.addEventListener('keydown', (e) => {
    const t = e.target; const tag = (t && t.tagName) || ''; const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || !!(t && t.isContentEditable);
    if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) { e.preventDefault(); invokeAction('focus-search', {}, e); return; }
    if (state.route.name !== 'session' || !state.session || e.repeat) return;
    if (typing) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^(BUTTON|A)$/.test(tag)) return;
    const s = state.session; if (s.done) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (s.tagMistakeId) return;
      if (!s.revealed) invokeAction('reveal', {}, e);
      else if (s.mode === 'practice') invokeAction('practice-next', {}, e);
      return;
    }
    if (/^[1-4]$/.test(e.key) && s.revealed && !s.tagMistakeId && s.mode !== 'practice') {
      const opts = s.hintUsed ? ['again', 'hard'] : ['again', 'hard', 'good', 'easy']; const g = opts[Number(e.key) - 1];
      if (g) { e.preventDefault(); invokeAction('grade', { dataset: { grade: g } }, e); }
    }
  });
}

async function init() {
  bindEvents();
  try {
    await DB.ensureSeed(SEED_FORMULAS, SEED_META, normalizeSettings(DEFAULT_SETTINGS));
    await reloadData();
    renderShell();
    state.route = parseRoute();
    render();
    setInterval(() => { checkReminder().catch(err => console.warn('[reminder]', err)); }, 30000);
    checkReminder().catch(err => console.warn('[reminder]', err));
  } catch (err) {
    console.error('[boot]', err);
    renderShell();
    const main = document.getElementById('main');
    if (main) main.innerHTML = '<div class="view"><div class="card card-pad fatal-card"><h2>应用没有成功启动</h2><p>无法打开本地数据库或初始化数据。请确认浏览器没有处于禁用的隐私模式，并允许本页面使用本地存储（IndexedDB），然后刷新重试。</p><pre>' + esc(err && err.message ? err.message : String(err)) + '</pre></div></div>';
    return;
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(err => console.warn('[sw] 注册失败（离线功能可能不可用）：', err));
  }
}

init();
