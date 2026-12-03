// Run with: node --test scripts/test_serve.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./serve.mjs', import.meta.url));

test('live preview serves unchanged files safely and reloads on saves', { timeout: 15000 }, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'deck-preview-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, 'slides');
  await mkdir(root);
  const deck = path.join(root, 'my deck.html');
  const html = '<body>Original deck</BODY>';
  await writeFile(deck, html);
  await writeFile(path.join(root, 'style.css'), 'body { color: red }');
  await writeFile(path.join(root, '.env'), 'private');
  await mkdir(path.join(root, 'node_modules'));
  await writeFile(path.join(root, 'node_modules', 'private.js'), 'private');
  await writeFile(path.join(temp, 'outside.txt'), 'outside');
  await symlink(path.join(temp, 'outside.txt'), path.join(root, 'escape.txt'));
  await symlink(path.join(root, '.env'), path.join(root, 'hidden.txt'));

  const child = spawn(process.execPath, [script, deck, '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', data => { stderr += data; });
  const exited = once(child, 'exit');
  t.after(async () => {
    child.kill('SIGTERM');
    await exited;
  });
  const base = await new Promise((resolve, reject) => {
    let stdout = '';
    child.stdout.on('data', data => {
      stdout += data;
      const match = stdout.match(/Preview: (http:\/\/127\.0\.0\.1:\d+\/my%20deck.html)/);
      if (match) resolve(match[1]);
    });
    child.on('error', reject);
    child.on('exit', code => reject(new Error(`Server exited ${code}: ${stderr}`)));
  });

  const conflict = spawn(process.execPath, [script, deck, new URL(base).port]);
  let conflictError = '';
  conflict.stderr.on('data', data => { conflictError += data; });
  t.after(() => conflict.kill('SIGTERM'));
  assert.equal((await once(conflict, 'exit'))[0], 1);
  assert.match(conflictError, /is in use.*Choose another port/);

  const page = await fetch(base);
  assert.equal(page.status, 200);
  const served = await page.text();
  assert.match(served, /EventSource.*__deck_live/);
  assert.match(served, /<\/script><\/body>/);
  assert.equal(await readFile(deck, 'utf8'), html);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal((await (await fetch(new URL('/', base))).text()), served);
  const head = await fetch(base, { method: 'HEAD' });
  assert.equal(await head.text(), '');
  assert.equal(head.headers.get('content-length'), page.headers.get('content-length'));
  const css = await fetch(new URL('/style.css', base));
  assert.match(css.headers.get('content-type'), /text\/css/);
  assert.equal(await css.text(), 'body { color: red }');
  for (const [url, status] of [
    ['/missing', 404], ['/.env', 403], ['/node_modules/private.js', 403],
    ['/escape.txt', 403], ['/hidden.txt', 403], ['/%2e%2e%2foutside.txt', 403],
    ['/%ZZ', 400], ['/%00', 400]
  ]) {
    assert.equal((await fetch(new URL(url, base))).status, status, url);
  }
  assert.equal((await fetch(base, { method: 'POST' })).status, 405);
  const wrongHost = await new Promise(resolve => {
    http.get(base, { headers: { Host: 'untrusted.example' } }, res => {
      res.resume();
      resolve(res.statusCode);
    });
  });
  assert.equal(wrongHost, 403);

  const controller = new AbortController();
  t.after(() => controller.abort());
  const stream = await fetch(new URL('/__deck_live', base), { signal: controller.signal });
  assert.match(stream.headers.get('content-type'), /text\/event-stream/);
  const reader = stream.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /connected/);
  async function expectReload(save) {
    await save();
    assert.match(new TextDecoder().decode((await reader.read()).value), /event: reload/);
  }
  await expectReload(() => writeFile(deck, '<body>Changed</body>'));
  await expectReload(async () => {
    const replacement = path.join(root, 'replacement.html');
    await writeFile(replacement, '<body>Atomic save</body>');
    await rename(replacement, deck);
  });
  assert.match(await (await fetch(base)).text(), /Atomic save/);
  controller.abort();
});
