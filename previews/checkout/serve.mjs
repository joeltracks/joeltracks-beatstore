import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const port = 4193;
const types = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', woff2: 'font/woff2' };
const files = new Map([
  ['/', new URL('index.html', import.meta.url)],
  ['/checkout.css', new URL('checkout.css', import.meta.url)],
  ['/checkout.js', new URL('checkout.js', import.meta.url)],
  ...['/design-system/tokens.css', '/assets/fonts/poppins.css', '/assets/branding/soft-seal/joel-tracks.svg'].map(path => [path, new URL('../..' + path, import.meta.url)])
]);

createServer(async (req, res) => {
  const path = req.url?.split('?')[0];
  const font = /^\/assets\/fonts\/poppins-(400|500|600|700)-latin(-ext)?\.woff2$/.test(path ?? '');
  const file = font ? new URL('../..' + path, import.meta.url) : files.get(path);
  if (!['GET', 'HEAD'].includes(req.method) || !file || req.headers.host !== '127.0.0.1:' + port) {
    res.writeHead(404).end();
    return;
  }
  try {
    const content = await readFile(file);
    const type = file.pathname.split('.').pop();
    res.writeHead(200, { 'Content-Type': types[type], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, '127.0.0.1');
