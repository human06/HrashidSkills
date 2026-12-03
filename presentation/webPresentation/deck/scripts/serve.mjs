import { watch } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

const [input, portArg = '5173'] = process.argv.slice(2);
const port = Number(portArg);
if (!input || !Number.isInteger(port) || port < 0 || port > 65535) {
  console.error('Usage: node serve.mjs <deck.html> [port: 0-65535]');
  process.exit(1);
}
const deck = await realpath(input);
if (!/\.html?$/i.test(deck) || !(await stat(deck)).isFile()) {
  throw new Error('Choose an existing HTML deck.');
}
const root = path.dirname(deck);
const clients = new Set();
const types = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4'
};
const hidden = name => name.split(/[\\/]/).some(part => part.startsWith('.') || part === 'node_modules');
const inside = file => {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
const reload = '<script>new EventSource("/__deck_live").addEventListener("reload",()=>location.reload());</script>';

const server = createServer(async (req, res) => {
  function send(status, body, type = 'text/plain; charset=utf-8') {
    body = Buffer.from(body);
    res.writeHead(status, {
      'Content-Type': type, 'Content-Length': body.length,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  if (req.headers.host !== `127.0.0.1:${server.address().port}`) {
    return send(403, 'Forbidden host');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return send(405, 'Method not allowed');
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (pathname.includes('\0')) throw new Error('Invalid path');
  } catch {
    return send(400, 'Bad request');
  }
  if (pathname === '/__deck_live' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store',
      'Connection': 'keep-alive'
    });
    res.write(': connected\n\n');
    clients.add(res);
    res.on('close', () => clients.delete(res));
    return;
  }
  const requested = pathname === '/' ? deck : path.resolve(root, `.${pathname}`);
  if (!inside(requested) || hidden(path.relative(root, requested))) {
    return send(403, 'Forbidden');
  }
  try {
    const target = await realpath(requested);
    if (!inside(target) || hidden(path.relative(root, target))) return send(403, 'Forbidden');
    if (!(await stat(target)).isFile()) return send(404, 'Not found');
    let body = await readFile(target);
    const type = types[path.extname(target).toLowerCase()] ?? 'application/octet-stream';
    if (type.startsWith('text/html')) {
      const html = body.toString('utf8');
      body = Buffer.from(/<\/body\s*>/i.test(html)
        ? html.replace(/<\/body\s*>/i, `${reload}</body>`) : html + reload);
    }
    send(200, body, type);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return send(404, 'Not found');
    console.error(`Failed to serve ${pathname}:`, error);
    send(500, 'Internal server error');
  }
});
let timer;
const watcher = watch(root, { recursive: true }, (_event, filename) => {
  if (filename && hidden(filename.toString())) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    for (const client of clients) client.write('event: reload\ndata: changed\n\n');
  }, 150);
});
function stop() {
  clearTimeout(timer);
  watcher.close();
  for (const client of clients) client.destroy();
  server.close();
}
function fail(error) {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${port} is in use. Choose another port: node serve.mjs <deck.html> 5174`
    : error);
  process.exitCode = 1;
  stop();
}
watcher.on('error', fail);
server.on('error', fail);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.listen(port, '127.0.0.1', () => {
  console.log(`Preview: http://127.0.0.1:${server.address().port}/${encodeURIComponent(path.basename(deck))}`);
});
