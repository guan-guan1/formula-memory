// 零依赖本地静态服务器：node server.mjs [port]
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2] || process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8'
};
function send(res, status, body, headers = {}) { res.writeHead(status, headers); res.end(body); }

const server = http.createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    const url = new URL(req.url || '/', 'http://localhost');
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { return send(res, 400, 'Bad Request'); }
    if (pathname.includes('\0')) return send(res, 400, 'Bad Request');
    let filePath = path.resolve(ROOT, '.' + pathname);
    if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) return send(res, 403, 'Forbidden');
    let stat;
    try { stat = await fs.stat(filePath); } catch { stat = null; }
    if (stat && stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      try { stat = await fs.stat(filePath); } catch { stat = null; }
    }
    if (!stat) {
      // 仅对无扩展名的页面路径回退到 index.html；缺失的脚本/样式/字体等一律 404。
      if (!path.extname(pathname)) { filePath = path.join(ROOT, 'index.html'); try { stat = await fs.stat(filePath); } catch { stat = null; } }
      if (!stat) return send(res, 404, 'Not Found', { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    const ext = path.extname(filePath).toLowerCase();
    const isServiceWorker = path.basename(filePath) === 'sw.js';
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': isServiceWorker ? 'no-cache, no-store, must-revalidate' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    };
    if (req.method === 'HEAD') { res.writeHead(200, headers); res.end(); return; }
    const data = await fs.readFile(filePath);
    res.writeHead(200, headers); res.end(data);
  } catch (err) {
    console.error('[server]', err);
    send(res, 500, 'Internal Server Error', { 'Content-Type': 'text/plain; charset=utf-8' });
  }
});
server.on('error', (err) => { console.error('服务器启动失败：' + (err.code === 'EADDRINUSE' ? '端口 ' + PORT + ' 已被占用，可换一个端口：node server.mjs 4174' : err.message)); process.exit(1); });
server.listen(PORT, HOST, () => { console.log('拾式 · 公式记忆 已启动：http://localhost:' + PORT + '/'); console.log('仅监听 ' + HOST + '，不对外网开放。按 Ctrl+C 停止。'); });
