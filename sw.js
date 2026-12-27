// 拾式 · 公式记忆 — Service Worker（手写，无构建依赖）。
// 更新静态资源后请递增 VERSION，让浏览器安装新的缓存并清理旧缓存。
const VERSION = 'v10';
const CACHE = 'shiyi-formula-' + VERSION;
// 安装时一次性缓存应用外壳、KaTeX 资源与全部字体，保证首次在线打开后可以完全离线使用。
const PRECACHE = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./src/data/seed.js",
  "./vendor/katex/katex.min.css",
  "./vendor/katex/katex.min.js",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./js/app.js",
  "./js/db.js",
  "./js/importer.js",
  "./js/library.js",
  "./js/scheduler.js",
  "./js/srs.js",
  "./js/stats.js",
  "./js/utils.js",
  "./vendor/katex/fonts/KaTeX_AMS-Regular.ttf",
  "./vendor/katex/fonts/KaTeX_AMS-Regular.woff",
  "./vendor/katex/fonts/KaTeX_AMS-Regular.woff2",
  "./vendor/katex/fonts/KaTeX_Caligraphic-Bold.ttf",
  "./vendor/katex/fonts/KaTeX_Caligraphic-Bold.woff",
  "./vendor/katex/fonts/KaTeX_Caligraphic-Bold.woff2",
  "./vendor/katex/fonts/KaTeX_Caligraphic-Regular.ttf",
  "./vendor/katex/fonts/KaTeX_Caligraphic-Regular.woff",
  "./vendor/katex/fonts/KaTeX_Caligraphic-Regular.woff2",
  "./vendor/katex/fonts/KaTeX_Fraktur-Bold.ttf",
  "./vendor/katex/fonts/KaTeX_Fraktur-Bold.woff",
  "./vendor/katex/fonts/KaTeX_Fraktur-Bold.woff2",
  "./vendor/katex/fonts/KaTeX_Fraktur-Regular.ttf",
  "./vendor/katex/fonts/KaTeX_Fraktur-Regular.woff",
  "./vendor/katex/fonts/KaTeX_Fraktur-Regular.woff2",
  "./vendor/katex/fonts/KaTeX_Main-Bold.ttf",
  "./vendor/katex/fonts/KaTeX_Main-Bold.woff",
  "./vendor/katex/fonts/KaTeX_Main-Bold.woff2",
  "./vendor/katex/fonts/KaTeX_Main-BoldItalic.ttf",
  "./vendor/katex/fonts/KaTeX_Main-BoldItalic.woff",
  "./vendor/katex/fonts/KaTeX_Main-BoldItalic.woff2",
  "./vendor/katex/fonts/KaTeX_Main-Italic.ttf",
  "./vendor/katex/fonts/KaTeX_Main-Italic.woff",
  "./vendor/katex/fonts/KaTeX_Main-Italic.woff2",
  "./vendor/katex/fonts/KaTeX_Main-Regular.ttf",
  "./vendor/katex/fonts/KaTeX_Main-Regular.woff",
  "./vendor/katex/fonts/KaTeX_Main-Regular.woff2",
  "./vendor/katex/fonts/KaTeX_Math-BoldItalic.ttf",
  "./vendor/katex/fonts/KaTeX_Math-BoldItalic.woff",
  "./vendor/katex/fonts/KaTeX_Math-BoldItalic.woff2",
  "./vendor/katex/fonts/KaTeX_Math-Italic.ttf",
  "./vendor/katex/fonts/KaTeX_Math-Italic.woff",
  "./vendor/katex/fonts/KaTeX_Math-Italic.woff2",
  "./vendor/katex/fonts/KaTeX_SansSerif-Bold.ttf",
  "./vendor/katex/fonts/KaTeX_SansSerif-Bold.woff",
  "./vendor/katex/fonts/KaTeX_SansSerif-Bold.woff2",
  "./vendor/katex/fonts/KaTeX_SansSerif-Italic.ttf",
  "./vendor/katex/fonts/KaTeX_SansSerif-Italic.woff",
  "./vendor/katex/fonts/KaTeX_SansSerif-Italic.woff2",
  "./vendor/katex/fonts/KaTeX_SansSerif-Regular.ttf",
  "./vendor/katex/fonts/KaTeX_SansSerif-Regular.woff",
  "./vendor/katex/fonts/KaTeX_SansSerif-Regular.woff2",
  "./vendor/katex/fonts/KaTeX_Script-Regular.ttf",
  "./vendor/katex/fonts/KaTeX_Script-Regular.woff",
  "./vendor/katex/fonts/KaTeX_Script-Regular.woff2",
  "./vendor/katex/fonts/KaTeX_Size1-Regular.ttf",
  "./vendor/katex/fonts/KaTeX_Size1-Regular.woff",
  "./vendor/katex/fonts/KaTeX_Size1-Regular.woff2",
  "./vendor/katex/fonts/KaTeX_Size2-Regular.ttf",
  "./vendor/katex/fonts/KaTeX_Size2-Regular.woff",
  "./vendor/katex/fonts/KaTeX_Size2-Regular.woff2",
  "./vendor/katex/fonts/KaTeX_Size3-Regular.ttf",
  "./vendor/katex/fonts/KaTeX_Size3-Regular.woff",
  "./vendor/katex/fonts/KaTeX_Size3-Regular.woff2",
  "./vendor/katex/fonts/KaTeX_Size4-Regular.ttf",
  "./vendor/katex/fonts/KaTeX_Size4-Regular.woff",
  "./vendor/katex/fonts/KaTeX_Size4-Regular.woff2",
  "./vendor/katex/fonts/KaTeX_Typewriter-Regular.ttf",
  "./vendor/katex/fonts/KaTeX_Typewriter-Regular.woff",
  "./vendor/katex/fonts/KaTeX_Typewriter-Regular.woff2"
];

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('shiyi-formula-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;

  // 页面导航：联网时优先取最新 HTML，断网或服务器不可达时回退到缓存的 index.html。
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          const cache = await caches.open(CACHE);
          cache.put('./index.html', fresh.clone()).catch(() => {});
        }
        return fresh;
      } catch (err) {
        const cached = await caches.match('./index.html');
        if (cached) return cached;
        return new Response('<h1>当前离线</h1><p>尚未缓存应用页面，请联网打开一次后再离线使用。</p>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
    })());
    return;
  }

  // 静态资源：缓存优先；未命中的同源资源在联网时回退网络并写入缓存。
  event.respondWith((async () => {
    const cached = await caches.match(req, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.ok && fresh.type === 'basic') {
        const cache = await caches.open(CACHE);
        cache.put(req, fresh.clone()).catch(() => {});
      }
      return fresh;
    } catch (err) {
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    }
  })());
});
