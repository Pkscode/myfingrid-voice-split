import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { server } from '../server.mjs';

let base;
let outside;
const link = new URL('../public/test-outside.js', import.meta.url);
before(async () => {
  outside = await mkdtemp(join(tmpdir(), 'voice-split-'));
  await writeFile(join(outside, 'private.js'), 'private fixture');
  await symlink(join(outside, 'private.js'), link);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  await rm(link, { force: true });
  await rm(outside, { recursive: true, force: true });
});
test('health and main screen work without credentials', async () => {
  assert.deepEqual(await (await fetch(`${base}/health`)).json(), { ok: true });
  const response = await fetch(base);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  const html = await response.text();
  assert.match(html, /Foundation preview/);
  // Every local script, stylesheet and icon referenced by the screen must load.
  for (const [, path] of html.matchAll(/(?:src|href)="(\/[^"#]+)"/g)) {
    const asset = await fetch(base + path);
    assert.equal(asset.status, 200, path);
    assert.match(asset.headers.get('content-type'), /text\/javascript|text\/css|image\/svg\+xml/);
  }
});
test('HEAD is bodyless and unsupported methods are rejected', async () => {
  for (const path of ['/', '/health', '/missing.js']) {
    assert.equal(await (await fetch(base + path, { method: 'HEAD' })).text(), '');
  }
  const response = await fetch(base, { method: 'POST' });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET, HEAD');
});
test('private files, traversal, malformed URLs and escaping symlinks are excluded', async () => {
  for (const path of ['/package.json', '/server.mjs', '/.git/config', '/.openai/hosting.json', '/%2e%2e%2fserver.mjs', '/%2eprivate.js', '/%ZZ', '/test-outside.js']) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
});
