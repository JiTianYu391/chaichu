// 把 dist 挂在子路径下，模拟 GitHub Pages 的 /<仓库名>/
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL(`../${process.env.DIST ?? 'dist'}/`, import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.png': 'image/png' };
export const BASE = '/some/repo-name/';
export function serve(port = 0) {
  return new Promise((ok) => {
    const s = createServer(async (q, r) => {
      const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
      if (!p.startsWith(BASE)) { r.writeHead(404); r.end('outside base'); return; }
      const f = normalize(join(root, p.slice(BASE.length) || 'index.html'));
      if (!f.startsWith(root)) { r.writeHead(403); r.end(); return; }
      try { const b = await readFile(f); r.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }); r.end(b); } catch { r.writeHead(404); r.end(); }
    });
    s.listen(port, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}${BASE}`, close: () => s.close() }));
  });
}
