import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { commitKhata, validateKhataState, partyVersions } from '../public/khata/khata-domain.js';
import { seedKhata } from '../public/khata/khata-seed.js';
import { CloudKhataStore, KHATA_KEY, KHATA_CLOUD_KEY } from '../public/khata/khata-store.js';
import { approvePayouts, cancelPayout, markProcessing, queuePayouts } from '../public/khata/payouts.js';
import { khataChangeProblem, CHANGE_MESSAGES } from '../public/khata/khata-rules.js';
import { createShopClient } from '../public/khata/shop-client.js';
import { approveStep } from '../public/khata/payouts-ui.js';
import { freshSignIn } from '../lib/khata-endpoint.js';
import { createAccount } from '../public/account.js';
import { DEMO_GSTIN } from '../public/khata/gst.js';
import { handleKhata } from '../lib/khata-endpoint.js';
import { keyStore } from '../lib/clerk-auth.js';
import { routeFor } from '../lib/router.js';

// Fictional demo shop, Clerk instance, keys and guest ids, made for this test only.
const NOW = new Date('2026-12-08T06:30:00Z');
let n = 0;
const newId = () => `s${++n}`;
const queued = state => commitKhata(state, queuePayouts(state, [{ partyId: 'abc-distributors', amount: 2500000 }], { now: NOW, newId }));
const memory = () => { const values = new Map(); return { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k), values }; };

test('a browser save may add entries, queue, cancel and send payouts, and turn GST on, but nothing else', () => {
  const seed = seedKhata(NOW), withPayout = queued(seed), id = withPayout.payouts.at(-1).id;
  assert.equal(khataChangeProblem(seed, withPayout), null, 'queueing a payout');
  assert.equal(khataChangeProblem(withPayout, commitKhata(withPayout, cancelPayout(id, NOW))), null, 'cancelling it');
  assert.equal(khataChangeProblem(seed, commitKhata(seed, { requestId: 'gst-on', merchant: { gstin: DEMO_GSTIN } })), null, 'turning GST on');
  const entry = { id: 'e-new', type: 'credit_sale', partyId: seed.parties.find(p => p.kind === 'customer').id, amount: 50000, occurredOn: '2026-12-08', createdAt: NOW.toISOString(), source: 'manual' };
  assert.equal(khataChangeProblem(seed, commitKhata(seed, { requestId: 'add-entry', entries: [entry], expectedVersions: partyVersions(seed, [entry.partyId]) })), null, 'adding an entry');
  // Approval: refused from the browser (the server approves in B2′); a later bank update on an approved payout is fine.
  const approved = commitKhata(withPayout, approvePayouts(withPayout, [id], { now: NOW, newId }));
  assert.equal(khataChangeProblem(withPayout, approved), 'approval');
  assert.equal(khataChangeProblem(approved, commitKhata(approved, markProcessing(id, 'mpo_fictional1'))), null, 'the simulated bank sending it');
  // Hand-edited saves.
  const edit = (state, change) => { const copy = structuredClone(state); change(copy); return copy; };
  assert.equal(khataChangeProblem(seed, edit(seed, k => { k.merchant.name = 'Another shop'; })), 'merchant');
  assert.equal(khataChangeProblem(seed, edit(seed, k => { k.payees[0].label = 'Someone else'; })), 'payees');
  assert.equal(khataChangeProblem(seed, edit(seed, k => { k.payees.pop(); })), 'payees');
  assert.equal(khataChangeProblem(withPayout, edit(withPayout, k => { k.payouts.pop(); })), 'payouts');
  assert.equal(khataChangeProblem(withPayout, edit(withPayout, k => { k.payouts.at(-1).payeeId = 'payee-other'; })), 'approval');
  assert.equal(khataChangeProblem(seed, edit(withPayout, k => { k.payouts.at(-1).status = 'approved'; })), 'newPayout');
  assert.equal(khataChangeProblem(seed, edit(seed, k => { k.entries[0].amount += 100; })), 'entries');
  assert.equal(khataChangeProblem(seed, edit(seed, k => { k.entries.shift(); })), 'entries');
  for (const code of ['merchant', 'payees', 'payouts', 'newPayout', 'approval', 'entries']) assert.ok(CHANGE_MESSAGES[code] && !/₹|\d{3}/.test(CHANGE_MESSAGES[code]));
});

// /api/khata with a fictional Clerk token and an in-memory stand-in for the database functions.
const HOST = 'fictional-otter-12.clerk.accounts.dev', ORIGIN = 'http://localhost:8080', CLOCK = Date.UTC(2026, 11, 10, 6);
const ENV = { CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from(`${HOST}$`).toString('base64')}`, CLERK_SECRET_KEY: 'sk_test_fictionalfictionalfictional', SUPABASE_URL: 'https://jedpanaruusromvzvuzv.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fictional' };
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'ins_key1' };
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(sub = 'user_FictionalA', fva) {
  const head = b64({ alg: 'RS256', kid: 'ins_key1' }), body = b64({ iss: `https://${HOST}`, sub, azp: ORIGIN, exp: CLOCK / 1000 + 50, ...(fva ? { fva } : {}) });
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`;
}
const GUEST = 'header.eyJmaWN0aW9uYWwiOnRydWV9.signature';
function fakeDatabase() {
  const shops = new Map(), guests = new Map([['guest-1', { merchant_id: 'm-guest', version: 4, khata: seedKhata(NOW) }]]), calls = [];
  return {
    shops, calls,
    async merchantFor(user, withKhata) { calls.push(['get', user, withKhata]); const s = shops.get(user); return s ? { merchant_id: s.merchant_id, role: s.role ?? 'owner', version: s.version, khata: withKhata ? s.khata : null } : null; },
    async createMerchant(user, khata) { if (shops.has(user)) throw Object.assign(new Error('x'), { status: 502, code: '23505' }); shops.set(user, { merchant_id: `m-${user}`, version: 1, khata }); return { merchant_id: `m-${user}`, version: 1 }; },
    async adoptGuestKhata(user, guest) { const g = guests.get(guest); if (!g) throw Object.assign(new Error('x'), { status: 502, code: 'P0002' }); guests.delete(guest); shops.set(user, g); return g; },
    async saveMerchant(user, version, khata) { const s = shops.get(user); if (s.version !== version) throw Object.assign(new Error('x'), { status: 502, code: '40001' }); s.version += 1; s.khata = khata; return { merchant_id: s.merchant_id, version: s.version }; },
  };
}
async function call(database, method, body, { sub = 'user_FictionalA', query = '', auth = true, fetcher: extra, fva } = {}) {
  const logs = [];
  const request = new Request(`${ORIGIN}/api/khata${query}`, { method, headers: { ...(auth ? { Authorization: `Bearer ${token(sub, fva)}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const fetcher = async (url, options) => String(url).includes('/auth/v1/user') ? extra(url, options) : Response.json({ keys: [jwk] });
  const response = await handleKhata(request, { env: ENV, fetcher, now: CLOCK, keys: keyStore(), database, logger: record => logs.push(record) });
  return { status: response.status, body: await response.json().catch(() => null), logs };
}

test('/api/khata: one shop per account, built on the server, saved by version and checked against the stored khata', async () => {
  assert.equal(routeFor('/api/khata'), handleKhata);
  const db = fakeDatabase();
  assert.equal((await call(db, 'GET', null, { auth: false })).status, 401);
  assert.deepEqual((await call(db, 'GET')).body, { shop: null });
  assert.equal((await call(db, 'POST', { action: 'create', start: 'empty', name: '' })).status, 400);
  assert.equal((await call(db, 'POST', { action: 'create', start: 'demo', khata: {} })).status, 400, 'the browser can’t send the first khata');
  const made = await call(db, 'POST', { action: 'create', start: 'empty', name: 'Fictional Chai Corner' });
  assert.equal(made.status, 200);
  assert.equal(made.body.shop.khata.merchant.name, 'Fictional Chai Corner');
  assert.equal(made.body.shop.khata.merchant.isDemo, false);
  validateKhataState(made.body.shop.khata);
  assert.equal((await call(db, 'POST', { action: 'create', start: 'demo' })).status, 409, 'one shop per account');
  assert.deepEqual((await call(db, 'GET', null, { query: '?head=1' })).body, { shop: { merchantId: 'm-user_FictionalA', role: 'owner', version: 1 } });
  // A good save, a stale one, and one that tries to approve from the browser.
  const start = db.shops.get('user_FictionalA').khata;
  const gst = commitKhata(start, { requestId: 'gst', merchant: { gstin: DEMO_GSTIN } });
  assert.deepEqual((await call(db, 'POST', { action: 'save', version: 1, khata: gst })).body, { shop: { merchantId: 'm-user_FictionalA', role: 'owner', version: 2 } });
  const stale = await call(db, 'POST', { action: 'save', version: 1, khata: gst });
  assert.deepEqual([stale.status, stale.body.code], [409, '40001']);
  const renamed = structuredClone(gst); renamed.merchant.name = 'Renamed';
  const refused = await call(db, 'POST', { action: 'save', version: 2, khata: renamed });
  assert.deepEqual([refused.status, refused.body.code, db.shops.get('user_FictionalA').version], [403, 'merchant', 2]);
  assert.equal((await call(db, 'POST', { action: 'save', version: 2, khata: { ...gst, schema: 99 } })).status, 400);
  // Another person sees only their own (none).
  assert.deepEqual((await call(db, 'GET', null, { sub: 'user_FictionalB' })).body, { shop: null });
  assert.equal((await call(db, 'POST', { action: 'save', version: 2, khata: gst }, { sub: 'user_FictionalB' })).status, 404);
  // Logs: request id, status, stage and time only.
  const { logs } = await call(db, 'GET');
  assert.deepEqual(Object.keys(logs[0]).sort(), ['elapsedMs', 'event', 'requestId', 'stage', 'status']);
  assert.ok(!JSON.stringify(logs).includes('Fictional'));
});

test('/api/khata: moving this device’s guest khata needs that anonymous guest’s own session', async () => {
  const db = fakeDatabase();
  const asked = [];
  const guestAuth = user => async (url, options) => { asked.push([url, options.headers.Authorization]); return user ? Response.json(user) : new Response('{}', { status: 401 }); };
  const expired = await call(db, 'POST', { action: 'adopt', guestToken: GUEST }, { fetcher: guestAuth(null) });
  assert.equal(expired.status, 401);
  assert.deepEqual(asked[0], ['https://jedpanaruusromvzvuzv.supabase.co/auth/v1/user', `Bearer ${GUEST}`]);
  assert.equal((await call(db, 'POST', { action: 'adopt', guestToken: GUEST }, { fetcher: guestAuth({ id: 'guest-1', is_anonymous: false }) })).status, 403, 'only an anonymous guest');
  const moved = await call(db, 'POST', { action: 'adopt', guestToken: GUEST }, { fetcher: guestAuth({ id: 'guest-1', is_anonymous: true }) });
  assert.deepEqual([moved.status, moved.body.shop.merchantId, moved.body.shop.version], [200, 'm-guest', 4], 'same merchant id, so its pay links keep working');
  assert.equal((await call(db, 'POST', { action: 'adopt', guestToken: GUEST }, { sub: 'user_FictionalB', fetcher: guestAuth({ id: 'guest-1', is_anonymous: true }) })).status, 404, 'moved once');
  assert.equal((await call(db, 'POST', { action: 'adopt', guestToken: 'not a token' })).status, 400);
  assert.ok(!JSON.stringify(moved.logs).includes(GUEST));
});

test('the shop client plugs into the cloud store: per-shop copy, no first upload, refusals shown, forgotten on sign-out', async () => {
  const db = fakeDatabase();
  const fetcher = async (path, options) => {
    const response = await call(db, options.method, options.body ? JSON.parse(options.body) : null, { query: path.slice('/api/khata'.length) });
    return Response.json(response.body, { status: response.status });
  };
  let tick = null;
  const doc = { hidden: false, listeners: new Map(), addEventListener(type, fn) { this.listeners.set(type, fn); }, removeEventListener(type) { this.listeners.delete(type); } };
  const client = createShopClient({ getToken: async () => 'unused-by-fake', fetcher, doc, every: fn => { tick = fn; return 1; }, stopEvery: () => { tick = null; } });
  const storage = memory();
  const store = new CloudKhataStore(storage, () => NOW, { key: `${KHATA_KEY}:shop:m-user_FictionalA`, cloudKey: `${KHATA_CLOUD_KEY}:shop:m-user_FictionalA` });
  store.load();
  assert.equal(await store.connect(client.remote, () => {}, { create: false }), false, 'no shop yet: nothing is uploaded');
  assert.equal(db.shops.size, 0);
  const made = await client.create('demo');
  assert.equal(made.merchantId, 'm-user_FictionalA');
  let changed = 0;
  assert.equal(await store.connect(client.remote, () => { changed++; }, { create: false }), true);
  assert.equal(store.version, 1);
  assert.ok(storage.getItem(`${KHATA_KEY}:shop:m-user_FictionalA`) && storage.getItem(KHATA_KEY) === null, 'the guest copy is untouched');
  // A save goes through the server; approving is refused with the server's reason.
  await store.commit(queuePayouts(store.state, [{ partyId: 'abc-distributors', amount: 2500000 }], { now: NOW, newId }));
  assert.equal(store.version, 2);
  const id = store.state.payouts.at(-1).id;
  await assert.rejects(store.commit(approvePayouts(store.state, [id], { now: NOW, newId })), error => error.code === 'refused' && error.message === CHANGE_MESSAGES.approval);
  // A change made elsewhere arrives with the next check.
  const s = db.shops.get('user_FictionalA');
  s.khata = commitKhata(s.khata, cancelPayout(id, NOW)); s.version += 1;
  await tick(); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(changed, 1);
  assert.equal(store.state.payouts.find(p => p.id === id).status, 'cancelled');
  store.dispose({ forget: true });
  assert.equal(tick, null, 'checks stop');
  assert.equal(storage.getItem(`${KHATA_KEY}:shop:m-user_FictionalA`), null);
  assert.equal(storage.getItem(`${KHATA_CLOUD_KEY}:shop:m-user_FictionalA`), null);
});

// Plan B2′: approval on the server, for the owner, after the PIN and with an email code from the last 5 minutes.
test('/api/khata approve: owner only, a recent email code, server time, and the same checks as the demo', async () => {
  assert.equal(freshSignIn([0, -1]), true);
  assert.equal(freshSignIn([5, -1]), true);
  for (const old of [[6, -1], [-1, -1], null, ['2', -1], []]) assert.equal(freshSignIn(old), false, JSON.stringify(old));
  const db = fakeDatabase();
  await call(db, 'POST', { action: 'create', start: 'demo' });
  const s = db.shops.get('user_FictionalA');
  s.khata = queued(s.khata); s.version += 1;
  const id = s.khata.payouts.at(-1).id;
  const stale = await call(db, 'POST', { action: 'approve', payoutIds: [id] }, { fva: [12, -1] });
  assert.deepEqual([stale.status, stale.body.code], [403, 'reauth']);
  assert.equal((await call(db, 'POST', { action: 'approve', payoutIds: [id] })).body.code, 'reauth', 'a token without fva is not fresh');
  assert.equal(s.khata.payouts.at(-1).status, 'pending_approval', 'nothing approved');
  const ok = await call(db, 'POST', { action: 'approve', payoutIds: [id] }, { fva: [2, -1] });
  assert.deepEqual([ok.status, ok.body.approved, ok.body.shop.version], [200, 1, 3]);
  const approved = s.khata.payouts.find(p => p.id === id);
  assert.equal(approved.status, 'approved');
  assert.equal(approved.approvedAt, new Date(CLOCK).toISOString(), 'server time, not the browser’s');
  validateKhataState(s.khata);
  const again = await call(db, 'POST', { action: 'approve', payoutIds: [id] }, { fva: [2, -1] });
  assert.equal(again.status, 409, 'already approved');
  assert.match(again.body.error, /Already handled/);
  assert.equal((await call(db, 'POST', { action: 'approve', payoutIds: [] }, { fva: [1, -1] })).status, 400);
  assert.equal((await call(db, 'POST', { action: 'approve', payoutIds: [id] }, { sub: 'user_FictionalB', fva: [1, -1] })).status, 404);
  s.role = 'staff';
  assert.equal((await call(db, 'POST', { action: 'approve', payoutIds: [id] }, { fva: [1, -1] })).status, 403, 'staff never approve');
});

test('/api/khata approve retries when the khata changed meanwhile (a payment landing), then approves once', async () => {
  const db = fakeDatabase();
  await call(db, 'POST', { action: 'create', start: 'demo' });
  const s = db.shops.get('user_FictionalA');
  s.khata = queued(s.khata); s.version += 1;
  const id = s.khata.payouts.at(-1).id, save = db.saveMerchant.bind(db);
  let bumps = 1;
  db.saveMerchant = async (user, version, khata) => { if (bumps-- > 0) { s.version += 1; } return save(user, version, khata); };
  const ok = await call(db, 'POST', { action: 'approve', payoutIds: [id] }, { fva: [0, -1] });
  assert.equal(ok.status, 200);
  assert.equal(s.khata.payouts.filter(p => p.status === 'approved').length, 1);
});

test('the approval step: demo approves here; a shop goes to the server and asks for an email code when needed', async () => {
  const seen = [];
  const pins = { verify: async pin => { seen.push(['pin', pin]); if (pin !== '2468') throw Object.assign(new Error('Wrong PIN.'), { code: 'pin' }); } };
  const base = { chosen: ['p1'], pins, state: () => ({}), now: () => NOW, newId };
  // Demo khata: the browser approves and commits.
  const demo = queued(seedKhata(NOW)), committed = [];
  assert.equal(await approveStep({ ...base, mode: 'approve', value: '2468', chosen: [demo.payouts.at(-1).id], state: () => demo, commit: async request => committed.push(request) }), null);
  assert.equal(committed[0].payoutUpdates[0].status, 'approved');
  // A shop with a stale sign-in: PIN, then the server asks for a code, which is sent; then the code approves.
  let fresh = false;
  const server = {
    approve: async ids => { seen.push(['approve', ids]); if (!fresh) throw Object.assign(new Error('x'), { code: 'reauth' }); },
    startCode: async () => { seen.push(['send code']); },
    confirmCode: async code => { seen.push(['code', code]); fresh = true; },
  };
  const commit = async () => { throw new Error('a shop never approves in the browser'); };
  assert.equal(await approveStep({ ...base, mode: 'approve', value: '2468', server, commit }), 'code');
  assert.equal(await approveStep({ ...base, mode: 'code', value: '135790', server, commit }), null);
  assert.deepEqual(seen.slice(1), [['pin', '2468'], ['approve', ['p1']], ['send code'], ['code', '135790'], ['approve', ['p1']]]);
  await assert.rejects(approveStep({ ...base, mode: 'approve', value: '0000', server, commit }), { code: 'pin' });
  const other = { ...server, approve: async () => { throw Object.assign(new Error('Today’s payout limit is reached.'), { status: 409, code: null }); } };
  await assert.rejects(approveStep({ ...base, mode: 'approve', value: '2468', server: other, commit }), /payout limit/);
});

test('account re-verification uses Clerk’s first-factor email code, or asks to sign in again', async () => {
  const calls = [];
  const session = {
    getToken: async options => { calls.push(['token', options]); return 'fictional.token.value'; },
    startVerification: async options => { calls.push(['start', options]); return { supportedFirstFactors: [{ strategy: 'email_code', emailAddressId: 'idn_fictional' }] }; },
    prepareFirstFactorVerification: async options => { calls.push(['prepare', options]); },
    attemptFirstFactorVerification: async ({ code }) => { calls.push(['attempt', code]); return { status: code === '135790' ? 'complete' : 'needs_first_factor' }; },
  };
  const account = createAccount({ clerk: { session, user: {} } });
  await account.startReverify();
  await assert.rejects(account.confirmReverify('12'), { code: 'code' });
  await assert.rejects(account.confirmReverify('000000'), { code: 'code' });
  await account.confirmReverify(' 135 790 ');
  assert.deepEqual(calls, [['start', { level: 'first_factor' }], ['prepare', { strategy: 'email_code', emailAddressId: 'idn_fictional' }], ['attempt', '000000'], ['attempt', '135790'], ['token', { skipCache: true }]]);
  const older = createAccount({ clerk: { session: { getToken: async () => 't' }, user: {} } });
  await assert.rejects(older.startReverify(), error => error.code === 'signin' && /sign in again/.test(error.message));
});
