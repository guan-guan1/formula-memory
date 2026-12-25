// 极简 IndexedDB 封装（无第三方依赖）。所有学习数据只保存在当前浏览器本地。
const DB_NAME = 'formula-memory-db';
const DB_VERSION = 1;
export const STORES = ['formulas', 'states', 'logs', 'mistakes', 'meta'];
let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('当前环境不支持 IndexedDB')); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ['formulas', 'states', 'logs', 'mistakes']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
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
  const [formulas, stateArr, logs, mistakes, settings, seeded] = await Promise.all([
    getAll('formulas'), getAll('states'), getAll('logs'), getAll('mistakes'), getMeta('settings', null), getMeta('seeded', null)
  ]);
  const states = {}; for (const s of stateArr) if (s && s.id) states[s.id] = s;
  formulas.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  logs.sort((a, b) => (a.at || 0) - (b.at || 0));
  mistakes.sort((a, b) => (b.lastAt || b.createdAt || 0) - (a.lastAt || a.createdAt || 0));
  return { formulas, states, logs, mistakes, settings, seeded };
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

// 首次启动写入全部种子；已有库升级时只补充缺失的新种子 id，不覆盖已有公式、学习状态、日志、错题或设置。
// 完整备份恢复标记为 restored：整库保持备份时的快照，不自动补充新种子；设置页「清空并恢复内置题库」会恢复为当前全量种子。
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
    return;
  }
  if (seeded.version === 'restored' || seeded.version === targetVersion) return;
  if (!targetVersion) return;
  const db = await openDB(); const tx = db.transaction(['formulas', 'meta'], 'readwrite'); const os = tx.objectStore('formulas');
  const keysReq = os.getAllKeys();
  keysReq.onsuccess = () => {
    const additions = missingSeedIds(seedFormulas, keysReq.result);
    for (const f of additions) os.put(f);
    tx.objectStore('meta').put({ key: 'seeded', value: { version: targetVersion, seedVersion: targetVersion, name: seedMeta.name, previousVersion: seeded.version, added: additions.length, at: Date.now() } });
  };
  await done(tx);
}

// 用备份数据完整替换本地学习数据（事务保证要么全成功、要么不改动）。
export async function restoreBackup(backup) {
  const db = await openDB();
  const tx = db.transaction(['formulas', 'states', 'logs', 'mistakes', 'meta'], 'readwrite');
  for (const name of ['formulas', 'states', 'logs', 'mistakes']) tx.objectStore(name).clear();
  for (const f of backup.formulas || []) tx.objectStore('formulas').put(f);
  const states = Array.isArray(backup.states) ? backup.states : Object.values(backup.states || {});
  for (const s of states) if (s && s.id) tx.objectStore('states').put(s);
  for (const l of backup.logs || []) if (l && l.id) tx.objectStore('logs').put(l);
  for (const m of backup.mistakes || []) if (m && m.id) tx.objectStore('mistakes').put(m);
  tx.objectStore('meta').put({ key: 'settings', value: backup.settings });
  tx.objectStore('meta').put({ key: 'seeded', value: { version: 'restored', at: Date.now() } });
  await done(tx);
}

// 恢复到干净的内置公式集与默认设置，清空学习记录/错题/自定义公式。
export async function resetToSeed(seedFormulas, seedMeta, defaultSettings) {
  const db = await openDB();
  const tx = db.transaction(['formulas', 'states', 'logs', 'mistakes', 'meta'], 'readwrite');
  for (const name of ['formulas', 'states', 'logs', 'mistakes']) tx.objectStore(name).clear();
  for (const f of seedFormulas) tx.objectStore('formulas').put(f);
  tx.objectStore('meta').put({ key: 'settings', value: defaultSettings });
  const version = seedMeta.seedVersion || seedMeta.curatedAt;
  tx.objectStore('meta').put({ key: 'seeded', value: { version, seedVersion: version, name: seedMeta.name, resetAt: Date.now() } });
  await done(tx);
}
