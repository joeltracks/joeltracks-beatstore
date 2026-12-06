import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const port = Number(process.env.JT_EFFECTS_PORT || 4183);
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', jpg: 'image/jpeg' };
createServer(async (request, response) => {
  try {
    const path = new URL(request.url, 'http://127.0.0.1').pathname.slice(1) || 'index.html';
    if (!/^(?:(?:assets|effects)\/)?[\w-]+\.(html|js|css|svg|jpg)$/.test(path)) {
      response.writeHead(404).end();
      return;
    }
    const file = await readFile(new URL(path, import.meta.url));
    response.writeHead(200, { 'Content-Type': types[path.split('.').at(-1)], 'Cache-Control': 'no-store' }).end(file);
  } catch {
    response.writeHead(404).end();
  }
}).listen(port, '127.0.0.1', () => console.log(`Effects preview at http://127.0.0.1:${port}`));
