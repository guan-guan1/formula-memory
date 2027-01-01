// 极简 IndexedDB 封装（无第三方依赖）。所有学习数据只保存在当前浏览器本地。
const DB_NAME = 'formula-memory-db';
const DB_VERSION = 2;
export const STORES = ['formulas', 'states', 'logs', 'mistakes', 'notes', 'feedback', 'meta'];
export const DATA_STORES = ['formulas', 'states', 'logs', 'mistakes', 'notes', 'feedback'];
let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('当前环境不支持 IndexedDB')); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of DATA_STORES) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { try { db.close(); } catch {} dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error('无法打开本地数据库'));
    req.onblocked = () => reject(new Error('本地数据库被其他标签页占用，请关闭后重试'));
  }).catch(e => { dbPromise = null; throw e; });
  return dbPromise;
}

function request(req) { return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error || new Error('IndexedDB 请求失败')); }); }
function done(tx) { return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error || new Error('事务已中止')); tx.onerror = () => reject(tx.error || new Error('事务出错')); }); }

export async function getAll(store) { const db = await openDB(); return request(db.transaction(store, 'readonly').objectStore(store).getAll()); }
export async function getOne(store, key) { const db = await openDB(); return request(db.transaction(store, 'readonly').objectStore(store).get(key)); }
export async function putOne(store, value) { const db = await openDB(); const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(value); await done(tx); return value; }
export async function deleteOne(store, id) { const db = await openDB(); const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).delete(id); await done(tx); }
export async function putMany(store, values) {
  if (!values || !values.length) return;
  const db = await openDB(); const tx = db.transaction(store, 'readwrite'); const os = tx.objectStore(store);
  for (const v of values) os.put(v); await done(tx);
}
export async function getMeta(key, fallback = null) { const row = await getOne('meta', key); return row ? row.value : fallback; }
export async function setMeta(key, value) { return putOne('meta', { key, value }); }

export async function loadAll() {
  const [formulas, stateArr, logs, mistakes, noteArr, feedback, settings, seeded, activeBatch, rawActiveBatches] = await Promise.all([
    getAll('formulas'), getAll('states'), getAll('logs'), getAll('mistakes'), getAll('notes'), getAll('feedback'),
    getMeta('settings', null), getMeta('seeded', null), getMeta('activeBatch', null), getMeta('activeBatches', null)
  ]);
  const states = {}; for (const s of stateArr) if (s && s.id) states[s.id] = s;
  const notes = {}; for (const n of noteArr) if (n && n.id) notes[n.id] = n;
  formulas.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  logs.sort((a, b) => (a.at || 0) - (b.at || 0));
  mistakes.sort((a, b) => (b.lastAt || b.createdAt || 0) - (a.lastAt || a.createdAt || 0));
  feedback.sort((a, b) => (b.at || 0) - (a.at || 0));
  const activeBatches = normalizeActiveBatches(rawActiveBatches, activeBatch, formulas);
  return { formulas, states, logs, mistakes, notes, feedback, settings, seeded, activeBatch, activeBatches };
}

function isBatchShape(b) { return !!b && typeof b === 'object' && !Array.isArray(b) && Array.isArray(b.formulaIds); }
// 合并新旧两种未完成新学批次：新结构按学科 key 保存；旧版单份 activeBatch 按公式所属学科迁移，
// 多学科/无法判断的旧批次归入兼容作用域 ''（全部学科），绝不丢弃。
export function normalizeActiveBatches(rawBatches, legacyBatch, formulas) {
  const out = {};
  if (rawBatches && typeof rawBatches === 'object' && !Array.isArray(rawBatches)) {
    for (const [key, batch] of Object.entries(rawBatches)) if (isBatchShape(batch)) out[key] = batch;
  }
  if (isBatchShape(legacyBatch)) {
    const already = Object.values(out).some(b => legacyBatch.id && b.id === legacyBatch.id);
    if (!already) {
      const fmap = new Map((formulas || []).map(f => [f.id, f]));
      const subjects = new Set(legacyBatch.formulaIds.map(id => fmap.get(id) && fmap.get(id).subject).filter(Boolean));
      const key = subjects.size === 1 ? [...subjects][0] : '';
      if (!out[key]) out[key] = legacyBatch;
    }
  }
  return out;
}
// 保存所有学科各自的未完成新学轮次（meta.activeBatches；旧 meta.activeBatch 仅保留给旧版兼容读取）。
export async function saveActiveBatches(batches) { await setMeta('activeBatches', batches && typeof batches === 'object' && !Array.isArray(batches) ? batches : {}); }
// 保存一次学习的“本轮进度”。它只影响新学轮次，不参与复习调度。
export async function saveActiveBatch(batch) { await setMeta('activeBatch', batch || null); }

// 旧版 v1 的变体状态（formulaId::recognize / write / condition）→ 新版每公式一个引擎状态。
// 旧日志、错题与设置原样保留；旧状态本身在 app 启动时转换并写回。
export function legacyStatesToV2(legacyStates, formulas, now) {
  const out = []; const fmt = new Map((formulas || []).map(f => [f.id, f]));
  const byFormula = new Map();
  for (const s of Object.values(legacyStates || {})) {
    if (!s || !s.id || s.engineVersion === 2) continue;
    const fid = String(s.id).split('::')[0]; if (!fmt.has(fid)) continue;
    if (!byFormula.has(fid)) byFormula.set(fid, []);
    byFormula.get(fid).push(s);
  }
  const keyOf = ts => { const d = new Date(ts || 0); d.setHours(4, 0, 0, 0); if ((ts || 0) < d.getTime()) d.setDate(d.getDate() - 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  for (const [fid, list] of byFormula) {
    // 优先取写得最熟的一条（write），其次 condition，再其次 recognize；把已存在的到期日换算成学习日 key。
    const rank = { write: 3, condition: 2, recognize: 1 };
    list.sort((a, b) => (rank[String(b.id).split('::')[1]] || 0) - (rank[String(a.id).split('::')[1]] || 0));
    const top = list.find(s => ['review', 'stable', 'mastered', 'suspended'].includes(s.box || s.status || s.state)) || list.find(s => s.dueAt) || list[0];
    const raw = top.box || top.status || top.state || 'new';
    const dueKey = top.dueAt ? keyOf(top.dueAt) : '';
    const today = keyOf(now);
    const started = raw !== 'new' || list.some(s => (s.reps || s.count || s.sessions || 0) > 0);
    const base = {
      id: fid, engineVersion: 2, status: 'learning', phase: 'choice', batchId: null, streak: 0, choicePassed: false,
      introducedAt: top.firstAt || top.createdAt || now, introducedDayKey: keyOf(top.firstAt || top.createdAt || now),
      choiceAttempts: 0, choiceCorrect: 0, dictationPassed: false, dictationAttempts: 0, dictationMisses: 0,
      learnedDayKey: null, learnedAt: null, dueDayKey: null, reviewStage: -1, currentIntervalDays: 0,
      reviewCount: 0, independentReviews: 0, lapseCount: 0, retryPending: false,
      lastReviewAt: null, lastReviewDayKey: null, lastGrade: null, stableSince: null, stableChecks: 0,
      pausedFrom: null, migratedFrom: 'v1', updatedAt: now
    };
    if (['review', 'stable', 'mastered', 'suspended'].includes(raw)) {
      const reviewish = ['stable', 'mastered', 'suspended'].includes(raw);
      if (raw === 'suspended' || raw === 'mastered') {
        Object.assign(base, { status: raw, dueDayKey: raw === 'mastered' ? null : dueKey || today, reviewStage: 0, currentIntervalDays: 1, learnedDayKey: top.firstAt ? keyOf(top.firstAt) : null, dictationPassed: true, choicePassed: true, phase: null, reviewCount: top.reviews || top.reps || 0, independentReviews: top.reviews || top.reps || 0 });
      } else {
        Object.assign(base, {
          status: raw === 'stable' ? 'stable' : 'review', phase: null, choicePassed: true, dictationPassed: true,
          learnedDayKey: top.firstAt ? keyOf(top.firstAt) : null,
          dueDayKey: dueKey || today, // 迁移不丢已到期：没有到期日的旧复习条目视为已到期
          reviewStage: Math.max(0, Math.min(6, Number(top.stage ?? top.level ?? 0) || 0)),
          currentIntervalDays: Number(top.interval || top.intervalDays || 1) || 1,
          reviewCount: Number(top.reviews || top.reps || 0) || 0, independentReviews: Number(top.reviews || top.reps || 0) || 0,
          lapseCount: Number(top.lapses || 0) || 0, lastReviewAt: top.lastAt || null, lastReviewDayKey: top.lastAt ? keyOf(top.lastAt) : null,
          lastGrade: top.lastGrade || null, stableSince: raw === 'stable' ? (top.stableAt || now) : null,
          retryPending: false
        });
        if (base.dueDayKey < today && raw === 'review') base.dueDayKey = base.dueDayKey; // 逾期保留
      }
    }
    out.push(base);
  }
  return out;
}

// 按 id 找出当前公式库里缺失的种子公式（保留输入顺序，去重）。纯函数，供增量迁移与测试使用。
export function missingSeedIds(seedFormulas, existingIds) {
  const have = new Set(existingIds || []);
  const out = [];
  for (const f of seedFormulas || []) {
    if (!f || !f.id || have.has(f.id)) continue;
    have.add(f.id); out.push(f);
  }
  return out;
}

// 内容更新计划（纯函数）：
// - 缺失的种子 -> 新增；
// - 内置种子且用户未改过（仍是 isSeed=true 且 updatedAt 与种子自带值一致）但内容不同 -> 用新版种子替换；
// - 用户自建、用户改过的公式（isSeed=false）及学习/错题/笔记/反馈/设置一律不动。
export function planSeedContentUpdate(seedFormulas, existingFormulas) {
  const byId = new Map((existingFormulas || []).map(f => [f.id, f]));
  const additions = [], updates = [];
  for (const f of seedFormulas || []) {
    if (!f || !f.id) continue;
    const old = byId.get(f.id);
    if (!old) { additions.push(f); continue; }
    if (old.isSeed === true && JSON.stringify(old) !== JSON.stringify(f)) updates.push(f);
  }
  return { additions, updates };
}

// 首次启动写入全部种子并设置默认参数。
// 已有库升级时：只补充缺失的种子 + 刷新未被用户改动的内置内容，不覆盖用户公式、学习状态、日志、错题、笔记、反馈、设置。
// 完整备份恢复标记为 restored：整库保持备份时的快照，不自动更新；设置页「清空并重置」会恢复为当前全量种子。
export async function ensureSeed(seedFormulas, seedMeta, defaultSettings) {
  const seeded = await getMeta('seeded', null);
  const existingSettings = await getMeta('settings', null);
  if (!existingSettings) await setMeta('settings', defaultSettings);
  const targetVersion = seedMeta.seedVersion || seedMeta.curatedAt;
  if (!seeded) {
    const db = await openDB(); const tx = db.transaction(['formulas', 'meta'], 'readwrite'); const os = tx.objectStore('formulas');
    for (const f of seedFormulas) os.put(f);
    tx.objectStore('meta').put({ key: 'seeded', value: { version: targetVersion, seedVersion: targetVersion, name: seedMeta.name, at: Date.now() } });
    await done(tx);
    return { mode: 'fresh' };
  }
  if (seeded.version === 'restored' || seeded.version === targetVersion) return { mode: 'skip' };
  if (!targetVersion) return { mode: 'skip' };
  const existing = await getAll('formulas');
  const { additions, updates } = planSeedContentUpdate(seedFormulas, existing);
  const db = await openDB(); const tx = db.transaction(['formulas', 'meta'], 'readwrite'); const os = tx.objectStore('formulas');
  for (const f of additions) os.put(f);
  for (const f of updates) os.put(f);
  tx.objectStore('meta').put({ key: 'seeded', value: { version: targetVersion, seedVersion: targetVersion, name: seedMeta.name, previousVersion: seeded.version, added: additions.length, updated: updates.length, at: Date.now() } });
  await done(tx);
  return { mode: 'upgrade', added: additions.length, updated: updates.length };
}

// 用备份数据完整替换本地学习数据（事务保证要么全成功、要么不改动）。
export async function restoreBackup(backup) {
  const db = await openDB();
  const tx = db.transaction([...DATA_STORES, 'meta'], 'readwrite');
  for (const name of DATA_STORES) tx.objectStore(name).clear();
  for (const f of backup.formulas || []) tx.objectStore('formulas').put(f);
  const states = Array.isArray(backup.states) ? backup.states : Object.values(backup.states || {});
  for (const s of states) if (s && s.id) tx.objectStore('states').put(s);
  for (const l of backup.logs || []) if (l && l.id) tx.objectStore('logs').put(l);
  for (const m of backup.mistakes || []) if (m && m.id) tx.objectStore('mistakes').put(m);
  const notes = Array.isArray(backup.notes) ? backup.notes : Object.values(backup.notes || {});
  for (const n of notes) if (n && n.id) tx.objectStore('notes').put(n);
  for (const fb of backup.feedback || []) if (fb && fb.id) tx.objectStore('feedback').put(fb);
  tx.objectStore('meta').put({ key: 'settings', value: backup.settings || {} });
  tx.objectStore('meta').put({ key: 'seeded', value: { version: 'restored', at: Date.now() } });
  const batches = normalizeActiveBatches(backup.activeBatches, backup.activeBatch, backup.formulas || []);
  tx.objectStore('meta').put({ key: 'activeBatches', value: batches });
  tx.objectStore('meta').put({ key: 'activeBatch', value: backup.activeBatch || null });
  await done(tx);
}

// 恢复到干净的内置公式集与默认设置，清空学习记录/错题/笔记/反馈/自定义公式。
export async function resetToSeed(seedFormulas, seedMeta, defaultSettings) {
  const db = await openDB();
  const tx = db.transaction([...DATA_STORES, 'meta'], 'readwrite');
  for (const name of DATA_STORES) tx.objectStore(name).clear();
  for (const f of seedFormulas) tx.objectStore('formulas').put(f);
  tx.objectStore('meta').put({ key: 'settings', value: defaultSettings });
  tx.objectStore('meta').put({ key: 'activeBatch', value: null });
  tx.objectStore('meta').put({ key: 'activeBatches', value: {} });
  const version = seedMeta.seedVersion || seedMeta.curatedAt;
  tx.objectStore('meta').put({ key: 'seeded', value: { version, seedVersion: version, name: seedMeta.name, resetAt: Date.now() } });
  await done(tx);
}
