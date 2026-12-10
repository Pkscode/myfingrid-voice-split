import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { sealUpi, openUpi, maskUpi, upiKey } from '../lib/upi-crypto.js';
import { handleUpi } from '../lib/upi-endpoint.js';
import { keyStore } from '../lib/clerk-auth.js';
import { routeFor } from '../lib/router.js';
import { normalizeUpi, upiProblem } from '../public/upi-rules.js';
import { createAccount } from '../public/account.js';

// Fictional Clerk instance, keys and UPI IDs, made for this test only.
const HOST = 'fictional-otter-12.clerk.accounts.dev', ORIGIN = 'http://localhost:8080', NOW = Date.UTC(2026, 11, 10, 6);
const KEY = randomBytes(32);
const ENV = { CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from(`${HOST}$`).toString('base64')}`, CLERK_SECRET_KEY: 'sk_test_fictionalfictionalfictional', UPI_ENCRYPTION_KEY: KEY.toString('base64') };
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'ins_key1' };
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(sub = 'user_FictionalA') {
  const head = b64({ alg: 'RS256', kid: 'ins_key1' }), body = b64({ iss: `https://${HOST}`, sub, azp: ORIGIN, exp: NOW / 1000 + 50 });
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`;
}
const fetcher = async () => Response.json({ keys: [jwk] });
const PROFILE_A = '00000000-0000-4000-8000-00000000000a';

test('UPI IDs are sealed with AES-256-GCM bound to the profile; any change makes them unreadable', () => {
  const sealed = sealUpi('asha.iyer@okaxis', PROFILE_A, KEY);
  assert.equal(openUpi(sealed, PROFILE_A, KEY), 'asha.iyer@okaxis');
  assert.ok(!Buffer.from(sealed.ciphertext, 'base64').toString('latin1').includes('asha'), 'stored bytes are not the ID');
  assert.notEqual(sealUpi('asha.iyer@okaxis', PROFILE_A, KEY).ciphertext, sealed.ciphertext, 'a fresh nonce every time');
  assert.equal(Buffer.from(sealed.iv, 'base64').length, 12);
  assert.throws(() => openUpi(sealed, '00000000-0000-4000-8000-00000000000b', KEY), 'copied onto another profile');
  assert.throws(() => openUpi(sealed, PROFILE_A, randomBytes(32)), 'another key');
  const bytes = Buffer.from(sealed.ciphertext, 'base64');bytes[0] ^= 1;
  assert.throws(() => openUpi({ ...sealed, ciphertext: bytes.toString('base64') }, PROFILE_A, KEY), 'tampered');
  assert.throws(() => openUpi({ ...sealed, keyVersion: 2 }, PROFILE_A, KEY), /key version/);
  assert.equal(upiKey({}), null);
  assert.throws(() => upiKey({ UPI_ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') }), error => error.status === 503 && !/[A-Za-z0-9+/]{20}/.test(error.message));
});

test('UPI format: trimmed, any handle after the @, masked by default', () => {
  for (const id of ['username@okaxis', 'asha.iyer-1_2@ybl', '9876543210@paytm', 'ab@sbi', 'name@myBank'.toLowerCase()]) assert.equal(upiProblem(normalizeUpi(id)), null, id);
  assert.equal(normalizeUpi('  Asha.Iyer@OKAXIS '), 'asha.iyer@okaxis');
  for (const id of ['', 'username', '@okaxis', 'a@okaxis', 'user name@okaxis', 'user@ok axis', 'user@1bank', 'user@@okaxis', 'user@okaxis.com', `${'a'.repeat(250)}@okaxis`]) assert.notEqual(upiProblem(normalizeUpi(id)), null, id);
  assert.equal(maskUpi('asha.iyer@okaxis'), 'as••••@okaxis');
  assert.equal(maskUpi('ab@sbi'), 'a••••@sbi');
});

function fakeDatabase() {
  const rows = new Map();
  const row = id => { if (!rows.has(id)) rows.set(id, { id: id === 'user_FictionalA' ? PROFILE_A : '00000000-0000-4000-8000-00000000000b', upi_ciphertext: null, upi_iv: null, upi_key_version: null }); return rows.get(id); };
  return {
    rows,
    async upiFor(clerk) { return { ...row(clerk) }; },
    async setUpi(clerk, profileId, { ciphertext, iv, keyVersion }) { const r = row(clerk); assert.equal(r.id, profileId); Object.assign(r, { upi_ciphertext: ciphertext, upi_iv: iv, upi_key_version: keyVersion }); },
    async clearUpi(clerk) { Object.assign(row(clerk), { upi_ciphertext: null, upi_iv: null, upi_key_version: null }); },
  };
}
const request = (method, { bearer = token(), body, origin = ORIGIN, type = 'application/json' } = {}) => new Request(`${ORIGIN}/api/upi`, {
  method, headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), Origin: origin, ...(body !== undefined ? { 'Content-Type': type } : {}) },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
});
async function call(req, database, { env = ENV, logs = [] } = {}) {
  const response = await handleUpi(req, { env, fetcher, now: NOW, keys: keyStore(), database, logger: record => logs.push(record) });
  return { status: response.status, body: response.status === 405 ? null : await response.json(), cache: response.headers.get('cache-control') };
}

test('UPI endpoint: add, masked read, explicit Show, remove; only the account that owns it', async () => {
  const database = fakeDatabase(), logs = [];
  assert.deepEqual((await call(request('GET'), database, { logs })).body, { upi: null });
  const saved = await call(request('POST', { body: { upiId: '  Asha.Iyer@OKAXIS ' } }), database, { logs });
  assert.deepEqual(saved.body, { upi: { masked: 'as••••@okaxis' } });
  const stored = database.rows.get('user_FictionalA');
  assert.ok(stored.upi_ciphertext && !JSON.stringify(stored).includes('asha'), 'the database holds ciphertext only');
  const read = await call(request('GET'), database, { logs });
  assert.deepEqual(read.body, { upi: { masked: 'as••••@okaxis' } }, 'a general read never includes the ID');
  assert.equal(read.cache, 'no-store');
  assert.deepEqual((await call(request('POST', { body: { action: 'reveal' } }), database, { logs })).body, { upi: { masked: 'as••••@okaxis', upiId: 'asha.iyer@okaxis' } });
  // Another signed-in person reads, shows and removes only their own (empty) UPI ID.
  assert.deepEqual((await call(request('GET', { bearer: token('user_FictionalB') }), database)).body, { upi: null });
  assert.deepEqual((await call(request('POST', { bearer: token('user_FictionalB'), body: { action: 'reveal' } }), database)).body, { upi: null });
  await call(request('DELETE', { bearer: token('user_FictionalB') }), database);
  assert.ok(database.rows.get('user_FictionalA').upi_ciphertext, 'B removing theirs left A alone');
  assert.deepEqual((await call(request('DELETE'), database, { logs })).body, { upi: null });
  assert.deepEqual((await call(request('GET'), database, { logs })).body, { upi: null });
  for (const record of logs) assert.deepEqual(Object.keys(record).sort(), ['elapsedMs', 'event', 'requestId', 'stage', 'status']);
  assert.ok(!/asha|okaxis|user_|Bearer/i.test(JSON.stringify(logs)), 'logs carry no UPI ID, account id or token');
  assert.equal(routeFor('/api/upi'), handleUpi);
});

test('UPI endpoint: checks input, origin, sign-in and set-up, and a key change reads as unreadable', async () => {
  const database = fakeDatabase();
  const bad = await call(request('POST', { body: { upiId: 'not a upi' } }), database);
  assert.deepEqual(bad, { status: 400, body: { error: 'Enter a UPI ID like username@okaxis.', field: 'upiId' }, cache: 'no-store' });
  assert.equal((await call(request('POST', { body: { upiId: 'a@ybl', extra: 1 } }), database)).status, 400);
  assert.equal((await call(request('POST', { body: { upiId: 'asha@ybl' }, type: 'text/plain' }), database)).status, 415);
  assert.equal((await call(request('GET', { origin: 'https://evil.example' }), database)).status, 403);
  assert.equal((await call(request('PUT'), database)).status, 405);
  assert.equal((await call(request('GET', { bearer: null }), database)).status, 401);
  const unset = await call(request('GET'), database, { env: { ...ENV, UPI_ENCRYPTION_KEY: '' } });
  assert.deepEqual(unset.body, { error: 'UPI IDs are not configured.' });
  assert.equal((await call(request('GET'), null)).status, 503);
  await call(request('POST', { body: { upiId: 'asha@ybl' } }), database);
  const rotated = await call(request('GET'), database, { env: { ...ENV, UPI_ENCRYPTION_KEY: randomBytes(32).toString('base64') } });
  assert.deepEqual(rotated.body, { upi: { unreadable: true } });
});

test('the browser asks /api/upi with the session token and the right method', async () => {
  const seen = [];
  const clerk = { user: { id: 'u' }, session: { getToken: async () => 'tok' } };
  const account = createAccount({ clerk, fetcher: async (url, options) => { seen.push([url, options.method, options.body ?? null, options.headers.Authorization]); return Response.json({ upi: { masked: 'as••••@ybl' } }); } });
  await account.upi();await account.saveUpi('asha@ybl');await account.revealUpi();await account.removeUpi();
  assert.deepEqual(seen, [
    ['/api/upi', 'GET', null, 'Bearer tok'], ['/api/upi', 'POST', '{"upiId":"asha@ybl"}', 'Bearer tok'],
    ['/api/upi', 'POST', '{"action":"reveal"}', 'Bearer tok'], ['/api/upi', 'DELETE', null, 'Bearer tok']]);
});
