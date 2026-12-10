import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildOwnerSql, migrationNames, EARLIER, SKIPPED, LATER } from '../scripts/owner-sql.mjs';

test('the paste-ready owner SQL matches the migrations and tests it is built from', () => {
  for (const [file, sql] of Object.entries(buildOwnerSql())) {
    const saved = readFileSync(new URL(`../supabase/owner-steps/${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(saved, sql, `${file} is out of date: run npm run owner-sql`);
  }
});

test('every migration is placed in the owner SQL exactly once, in filename order', () => {
  const placed = [...EARLIER.map(([name]) => name), ...SKIPPED, ...LATER];
  assert.deepEqual([...placed].sort(), migrationNames(), 'a new migration needs a place in scripts/owner-sql.mjs');
  assert.deepEqual(EARLIER.map(([name]) => name), [...EARLIER.map(([name]) => name)].sort());
  assert.deepEqual(LATER, [...LATER].sort());
  const sql = buildOwnerSql();
  for (const file of ['0-catch-up-migrations.sql', '1-apply-migrations.sql']) {
    assert.equal(sql[file].match(/^begin;$/gm).length, 1, `${file} has one transaction`);
    assert.equal(sql[file].match(/^commit;$/gm).length, 1, `${file} has one transaction`);
  }
  assert.ok(!sql['0-catch-up-migrations.sql'].includes(SKIPPED[0] + '.sql'), 'the optional quota change stays out');
});
