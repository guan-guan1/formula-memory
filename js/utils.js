// 浏览器端通用工具：转义、KaTeX 渲染、日期格式化、下载与内联图标。
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export function validateLatex(tex) {
  const k = globalThis.katex;
  if (!k) return '公式渲染组件尚未加载';
  if (!String(tex || '').trim()) return '公式为空';
  try { k.renderToString(String(tex), { throwOnError: true, strict: 'ignore', trust: false, displayMode: false, maxSize: 30 }); return null; }
  catch (e) { return String(e && e.message || e).split('\n')[0].replace(/^KaTeX parse error:\s*/, '').slice(0, 160); }
}

export function katexHtml(tex, opts = {}) {
  const k = globalThis.katex;
  const displayMode = opts.displayMode !== false;
  if (!k) return '<code class="tex-fallback">' + esc(tex) + '</code>';
  try {
    return k.renderToString(String(tex ?? ''), { displayMode, throwOnError: false, strict: 'ignore', trust: false, maxSize: 40, maxExpand: 1500 });
  } catch (e) {
    return '<code class="tex-fallback">' + esc(tex) + '</code>';
  }
}
export function renderMath(tex) { return '<div class="math-block">' + katexHtml(tex, { displayMode: true }) + '</div>'; }

// 把带 $...$ / $$...$$ 的说明文本渲染为安全 HTML。
export function renderRich(text) {
  const src = String(text ?? '');
  if (!src.trim()) return '';
  const parts = src.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  return parts.map((part, i) => {
    if (!part) return '';
    if (part.startsWith('$$') && part.endsWith('$$') && part.length > 4) return katexHtml(part.slice(2, -2), { displayMode: true });
    if (part.startsWith('$') && part.endsWith('$') && part.length > 2) return katexHtml(part.slice(1, -1), { displayMode: false });
    return esc(part).replace(/\n/g, '<br>');
  }).join('');
}

export function downloadText(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function uid(prefix = 'id') {
  const r = Math.floor(Math.random() * 1679616).toString(36).padStart(4, '0');
  return prefix + '-' + Date.now().toString(36) + '-' + r;
}

const pad = n => String(n).padStart(2, '0');
export function fmtDate(ts) { if (ts == null) return '—'; const d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
export function fmtDateTime(ts) { if (ts == null) return '—'; const d = new Date(ts); return fmtDate(ts) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
export function fmtShort(ts) { const d = new Date(ts); return (d.getMonth() + 1) + '月' + d.getDate() + '日'; }
export function fmtRelative(ts, now = Date.now()) {
  if (ts == null) return '未安排';
  const diff = ts - now; const abs = Math.abs(diff); const min = Math.round(abs / 60000);
  if (abs < 60000) return diff >= 0 ? (min <= 0 ? '现在到期' : min + ' 分钟后') : '已逾期';
  if (abs < 3600000) return diff > 0 ? min + ' 分钟后' : min + ' 分钟前到期';
  const h = Math.round(abs / 3600000);
  if (abs < 86400000) return diff > 0 ? h + ' 小时后' : '已逾期 ' + h + ' 小时';
  const days = Math.round(abs / 86400000);
  if (days <= 14) return diff > 0 ? days + ' 天后' : '已逾期 ' + days + ' 天';
  return (diff > 0 ? '' : '已逾期 · ') + fmtShort(ts) + (diff > 0 ? ' 到期' : '');
}
export function fmtMinutes(min) { if (min < 1) return '不到 1 分钟'; if (min < 60) return min + ' 分钟'; return Math.floor(min / 60) + ' 小时 ' + (min % 60) + ' 分'; }
export function fmtDuration(seconds) { const s = Math.round(seconds || 0); if (s < 60) return s + ' 秒'; const m = Math.floor(s / 60); return m + ' 分 ' + (s % 60) + ' 秒'; }
export function greeting(now = new Date()) { const h = now.getHours(); if (h < 6) return '夜深了'; if (h < 11) return '早上好'; if (h < 14) return '中午好'; if (h < 18) return '下午好'; return '晚上好'; }
export function fileSafeName(s) { return String(s).replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 60); }

const ICON_PATHS = {
  today: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M8 7h8M8 11h6"/>',
  stats: '<path d="M3 3v18h18"/><rect x="7" y="11" width="3" height="6" rx="1"/><rect x="12" y="7" width="3" height="10" rx="1"/><rect x="17" y="13" width="3" height="4" rx="1"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h12l-2 4 2 4H5"/>',
  settings: '<path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4"/><circle cx="16" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="14" cy="18" r="2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  left: '<path d="m15 18-6-6 6-6"/>', right: '<path d="m9 18 6-6-6-6"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  check: '<path d="m4 12 5 5L20 7"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', pause: '<path d="M8 5v14M16 5v14"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
  alert: '<path d="M12 3 2 21h20z"/><path d="M12 9v5M12 17.5v.5"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  offline: '<path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4 1v-7z"/>',
  lightbulb: '<path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2z"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8z"/><path d="m2 13 10 5 10-5"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  note: '<path d="M5 3h10l4 4v14H5z"/><path d="M15 3v4h4M9 12h6M9 16h5"/>',
  message: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/>',
  trash2: '<path d="M3 6h18M8 6V4h8v2"/>'
};
export function icon(name, size = 20, extra = '') {
  const p = ICON_PATHS[name] || ICON_PATHS.book;
  return '<svg class="icon ' + extra + '" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
}
