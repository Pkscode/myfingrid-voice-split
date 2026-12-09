import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// app.js renders the saved ledger part-way through loading (the top-level `refresh();`). Anything the render path
// uses must exist by then: a top-level const/let declared further down throws “Cannot access … before
// initialization” on every reload (it hit saved recurring expenses on 10 December 2026). Function declarations are
// hoisted and fine.
const lines = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n').split('\n');
const start = lines.findIndex(line => /^refresh\(\);/.test(line));
const body = name => {
  const from = lines.findIndex(line => line.startsWith(`function ${name}(`));
  assert.ok(from >= 0, `function ${name} exists`);
  const to = lines.findIndex((line, i) => i > from && line === '}');
  return lines.slice(from, to + 1).join('\n');
};

test('the first render uses nothing declared later in app.js', () => {
  assert.ok(start > 0, 'app.js renders on load');
  const late = lines.slice(start + 1).flatMap(line => [...line.matchAll(/^(?:const|let)\s+(.+?)=/gu)].flatMap(match => match[1].split(',').map(part => part.split('=')[0].trim())));
  const renderPath = ['refresh', 'render', 'renderLists', 'renderRecurring', 'showGroups'].map(body).join('\n');
  const used = late.filter(name => /^[A-Za-z_$][\w$]*$/u.test(name) && new RegExp(`(?<![\\w$.])${name.replace('$', '\\$')}(?![\\w$])`, 'u').test(renderPath));
  assert.deepEqual(used, []);
});
