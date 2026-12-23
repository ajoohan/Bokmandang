/* 로컬 확인용 서버 — 사이트와 api/ 를 함께 띄웁니다. DB·메일은 가짜(tools/fake-db.mjs)라 마음껏 접수해도 됩니다.
 *   node tools/dev-server.mjs   →  http://localhost:8124   (관리자 비밀번호: test-only-password) */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { install, state } from './fake-db.mjs';
install();
const ROOT = fileURLToPath(new URL('..', import.meta.url)), PORT = 8124;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.avif': 'image/avif', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.ico': 'image/x-icon' };

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/__db') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ rows: state.rows.slice(-20), mails: state.mails.length })); }
  if (u.pathname === '/__seed') {      // 관리자 목록 확인용 가짜 상담 채우기: /__seed?n=230
    for (let i = 0; i < Number(u.searchParams.get('n') || 100); i++) state.rows.push({ id: 1000 + i, name: '시험' + i, phone: '010-0000-' + String(i).padStart(4, '0'),
      region: '', budget: '', message: '', memo: null, status: i % 3 ? 'new' : 'closed', created_at: new Date(Date.now() - (300 - i) * 60_000).toISOString() });
    return res.end('ok');
  }
  if (u.pathname.startsWith('/api/')) {
    let raw = ''; for await (const c of req) raw += c;
    try { req.body = JSON.parse(raw); } catch { req.body = raw; }
    req.query = Object.fromEntries(u.searchParams); req.headers['x-forwarded-for'] ||= '127.0.0.1';
    res.status = c => { res.statusCode = c; return res; };
    res.json = o => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); return res; };
    const file = u.pathname.startsWith('/api/admin/') ? 'api/admin/[...path].js' : u.pathname.slice(1) + '.js';
    try { return await (await import(new URL('../' + file, import.meta.url))).default(req, res); }
    catch (e) { console.error(e); return res.status(e.code === 'ERR_MODULE_NOT_FOUND' ? 404 : 500).json({ error: String(e.message) }); }
  }
  let p = normalize(decodeURIComponent(u.pathname)); if (p === '\\' || p === '/') p = 'index.html';
  if (!extname(p)) p += '.html';
  try {
    const buf = await readFile(join(ROOT, p));
    res.writeHead(200, { 'Content-Type': TYPES[extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(buf);
  } catch { res.writeHead(404); res.end('없음'); }
}).listen(PORT, '127.0.0.1', () => console.log('http://localhost:' + PORT));
