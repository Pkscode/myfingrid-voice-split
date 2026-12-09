import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as rail from '../public/khata/mock-rail.js';
import { createPaymentRequest, requestStatus } from '../public/khata/reconcile.js';
import { commitKhata, partyVersions, KhataError } from '../public/khata/khata-domain.js';
import { seedKhata } from '../public/khata/khata-seed.js';
import { CloudKhataStore, KHATA_CLOUD_KEY, KHATA_KEY } from '../public/khata/khata-store.js';
import { handleWebhook } from '../lib/webhooks.js';
import { handleDemo } from '../lib/demo.js';
import { serviceDatabase } from '../lib/supabase-server.js';
import { routeFor } from '../lib/router.js';
import { handleInterpretation } from '../lib/interpret-endpoint.js';

// Phase 9 server khata. The Supabase project is replaced by a fake that answers the two service RPCs the way the
// migration does (find by reference or token; compare-and-swap save). The SQL itself is checked by
// supabase/tests/khata_rls.sql against a real database.
const NOW = new Date('2026-12-08T06:30:00Z'), DAY = '2026-12-08', SECONDS = Math.floor(NOW.getTime() / 1000);
const PROJECT = 'https://jedpanaruusromvzvuzv.supabase.co', MERCHANT = '00000000-0000-4000-8000-000000000001';
const SECRET = 'fictional-webhook-secret-for-tests';
const ENV = { SUPABASE_URL: PROJECT, SUPABASE_SERVICE_ROLE_KEY: 'fictional-service-key-for-tests', MOCK_WEBHOOK_SECRET: SECRET, DEMO_MODE: '1' };
const quiet = () => {};

function counter() { let next = 0; return n => Uint8Array.from({ length: n }, () => (next++ * 37 + 11) % 256); }
// The fictional demo shop with one live pay link for Pooja Stores, stored as the cloud row.
function shop() {
  let n = 0;
  const state = seedKhata(NOW);
  const { paymentRequest, save } = createPaymentRequest(state, 'pooja-stores', { now: NOW, newId: () => `t${++n}`, bytes: counter() });
  const khata = JSON.parse(JSON.stringify(commitKhata(state, save)));
  return { link: paymentRequest, rows: [{ merchant_id: MERCHANT, version: 1, khata }] };
}
// `conflicts`: how many saves find that someone else saved first (the version moves on, the khata is unchanged).
function fakeProject(rows, { conflicts = 0, down = false } = {}) {
  const calls = [];
  const fetcher = async (url, init) => {
    const name = url.replace(`${PROJECT}/rest/v1/rpc/`, ''), args = JSON.parse(init.body);
    calls.push({ name, args, headers: init.headers });
    if (down) return Response.json({ message: 'unavailable' }, { status: 503 });
    if (name === 'khata_service_find') {
      const hit = rows.filter(row => row.khata.paymentRequests.some(r => (args.reference !== null && r.referenceId === args.reference) || (args.link_token !== null && r.token === args.link_token)));
      return Response.json(structuredClone(hit.slice(0, 2)));
    }
    if (name === 'khata_service_save') {
      const row = rows.find(r => r.merchant_id === args.target_merchant);
      if (conflicts > 0) { conflicts--; row.version++; }
      if (row.version !== args.expected_version) return Response.json({ code: '40001', message: 'stale' }, { status: 409 });
      row.version++; row.khata = args.new_khata;
      return Response.json([{ merchant_id: row.merchant_id, version: row.version }]);
    }
    return new Response(null, { status: 404 });
  };
  return { fetcher, calls, saves: () => calls.filter(c => c.name === 'khata_service_save').length };
}
const webhook = ({ rawBody, headers }, method = 'POST') => new Request('https://demo.test/api/webhooks/mock', { method, headers, body: method === 'POST' ? rawBody : undefined });
async function paid(link, { secret = SECRET, at = SECONDS, preset = 'full', referenceId = link.referenceId } = {}) {
  const event = rail.simulateEvent({ preset, referenceId, due: link.amount, amount: link.amount, now: NOW, bytes: counter() });
  return { event, signed: await rail.signEvent(event, secret, at) };
}

test('a signed payment settles the exact pay link on the server and saves the next version', async () => {
  const { rows, link } = shop(), project = fakeProject(rows), logs = [];
  const before = rows[0].khata.parties.find(p => p.id === 'pooja-stores').balance;
  const { event, signed } = await paid(link);
  const response = await handleWebhook(webhook(signed), { env: ENV, fetcher: project.fetcher, now: () => NOW, logger: r => logs.push(r) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'applied' });
  assert.equal(rows[0].version, 2);
  const saved = rows[0].khata;
  assert.equal(saved.parties.find(p => p.id === 'pooja-stores').balance, before - link.amount);
  assert.equal(requestStatus(saved, saved.paymentRequests[0], DAY).status, 'paid');
  assert.deepEqual(saved.paymentEvents.map(e => [e.eventId, e.status, e.tier]), [[event.eventId, 'applied', 'T1']]);
  assert.deepEqual(project.calls[0].args, { reference: link.referenceId, link_token: null });
  // A non-JWT secret key travels only as the apikey header.
  assert.equal(project.calls[0].headers.apikey, ENV.SUPABASE_SERVICE_ROLE_KEY);
  assert.equal(project.calls[0].headers.Authorization, undefined);
  // Logs hold only the request id, status, stage and time: no amounts, names, references or UTRs.
  assert.deepEqual(logs.map(r => Object.keys(r).sort()), [['elapsedMs', 'event', 'requestId', 'stage', 'status']]);
  assert.deepEqual([logs[0].event, logs[0].status, logs[0].stage], ['khata_webhook', 200, 'complete']);
  const logged = JSON.stringify(logs);
  for (const value of [event.utr, event.referenceId, event.eventId, 'Pooja', 'cu****']) assert.equal(logged.includes(value), false, value);

  // The provider retrying the same event changes nothing.
  const again = await handleWebhook(webhook(signed), { env: ENV, fetcher: project.fetcher, now: () => NOW, logger: quiet });
  assert.deepEqual(await again.json(), { status: 'duplicate' });
  assert.equal(rows[0].version, 2);
  assert.equal(project.saves(), 1);
});

test('unsigned, altered, stale or wrongly signed events are refused before the khata is read', async () => {
  const { rows, link } = shop(), project = fakeProject(rows);
  const send = (signed, at = NOW) => handleWebhook(webhook(signed), { env: ENV, fetcher: project.fetcher, now: () => at, logger: quiet });
  const { signed } = await paid(link);
  const cases = [
    { rawBody: signed.rawBody.replace(String(link.amount), String(link.amount * 10)), headers: signed.headers },
    { rawBody: signed.rawBody, headers: {} },
    (await paid(link, { secret: 'another-secret' })).signed,
  ];
  for (const bad of cases) {
    const response = await send(bad);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Payment event signature is not valid.' });
  }
  assert.equal((await send(signed, new Date(NOW.getTime() + 301_000))).status, 401, 'older than five minutes');
  const notJson = await rail.signEvent({ provider: 'razorpay' }, SECRET, SECONDS);
  assert.equal((await send(notJson)).status, 400);
  assert.equal(project.calls.length, 0);
  assert.equal(rows[0].version, 1);
});

test('events without a known reference are not routed to any khata', async () => {
  const { rows, link } = shop(), project = fakeProject(rows);
  const send = async signed => (await handleWebhook(webhook(signed), { env: ENV, fetcher: project.fetcher, now: () => NOW, logger: quiet })).json();
  assert.deepEqual(await send((await paid(link, { preset: 'unknown' })).signed), { status: 'unrouted' });
  assert.deepEqual(await send((await paid(link, { referenceId: 'KHZZZZZZZZZZ' })).signed), { status: 'unrouted' });
  assert.equal(project.saves(), 0);
  // Two khatas holding the same link (only a link disputed before the link-claims migration can be): refused rather
  // than guessed, and not with a 200, so the provider retries once the owner settles it. The pay page refuses it too.
  const twin = fakeProject([rows[0], { ...structuredClone(rows[0]), merchant_id: '00000000-0000-4000-8000-000000000002' }]);
  const response = await handleWebhook(webhook((await paid(link)).signed), { env: ENV, fetcher: twin.fetcher, now: () => NOW, logger: quiet });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /held by two khatas, so nothing was applied/u);
  const checkout = await demo('checkout', { token: link.token }, { project: twin });
  assert.equal(checkout.status, 409);
  assert.equal(twin.saves(), 0);
});

test('a khata saved meanwhile is re-read and the payment matched again (three tries)', async () => {
  const { rows, link } = shop(), project = fakeProject(rows, { conflicts: 2 });
  const response = await handleWebhook(webhook((await paid(link)).signed), { env: ENV, fetcher: project.fetcher, now: () => NOW, logger: quiet });
  assert.deepEqual(await response.json(), { status: 'applied' });
  assert.equal(project.saves(), 3);
  assert.equal(rows[0].version, 4);
  assert.equal(rows[0].khata.paymentEvents.length, 1);

  const busy = shop(), always = fakeProject(busy.rows, { conflicts: 3 });
  const gaveUp = await handleWebhook(webhook((await paid(busy.link)).signed), { env: ENV, fetcher: always.fetcher, now: () => NOW, logger: quiet });
  assert.equal(gaveUp.status, 503);
  assert.deepEqual(await gaveUp.json(), { error: 'The khata kept changing. The provider will retry.' });
  assert.equal(busy.rows[0].khata.paymentEvents.length, 0);
});

test('webhook configuration, methods, sizes and database failures', async () => {
  const { rows, link } = shop(), { signed } = await paid(link);
  const call = (env, request = webhook(signed), fetcher = fakeProject(rows).fetcher) => handleWebhook(request, { env, fetcher, now: () => NOW, logger: quiet });
  for (const env of [{}, { ...ENV, MOCK_WEBHOOK_SECRET: '' }, { ...ENV, SUPABASE_SERVICE_ROLE_KEY: '' }, { ...ENV, SUPABASE_URL: 'https://other-project.supabase.co' }]) {
    const response = await call(env);
    assert.equal(response.status, 503);
  }
  const get = await call(ENV, webhook(signed, 'GET'));
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'POST');
  const large = await call(ENV, new Request('https://demo.test/api/webhooks/mock', { method: 'POST', headers: signed.headers, body: 'x'.repeat(16_001) }));
  assert.equal(large.status, 413);
  const down = await call(ENV, webhook(signed), fakeProject(rows, { down: true }).fetcher);
  assert.equal(down.status, 502);
  assert.deepEqual(await down.json(), { error: 'The khata database did not answer.' });
  assert.equal(rows[0].version, 1);
});

test('service database: JWT-shaped keys also go in Authorization; save errors carry the database code', async () => {
  assert.equal(serviceDatabase({}, fetch), null);
  const seen = [];
  const fetcher = async (url, init) => { seen.push(init.headers); return Response.json({ code: '40001' }, { status: 409 }); };
  const db = serviceDatabase({ ...ENV, SUPABASE_SERVICE_ROLE_KEY: 'aaa.bbb.ccc' }, fetcher);
  await assert.rejects(db.save(MERCHANT, 1, {}), error => error.code === '40001' && error.status === 502);
  assert.equal(seen[0].Authorization, 'Bearer aaa.bbb.ccc');
});

const demo = (action, body, { env = ENV, project, at = NOW, headers = {}, method = 'POST' } = {}) => handleDemo(new Request(`https://demo.test/api/demo?action=${action}`, {
  method, headers: { 'content-type': 'application/json', origin: 'https://demo.test', ...headers }, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
}), { env, fetcher: project?.fetcher ?? fakeProject([]).fetcher, now: () => at, logger: quiet });

test('demo checkout shows what is due; mock-pay settles it through the signed webhook path', async () => {
  const { rows, link } = shop(), project = fakeProject(rows);
  const checkout = await demo('checkout', { token: link.token }, { project });
  assert.equal(checkout.status, 200);
  assert.deepEqual(await checkout.json(), { merchant: 'Demo Kirana Store', party: 'Pooja Stores', referenceId: link.referenceId, due: link.amount, status: 'open' });
  assert.deepEqual(project.calls[0].args, { reference: null, link_token: link.token });

  const pay = await demo('mock-pay', { token: link.token }, { project });
  assert.equal(pay.status, 200);
  const result = await pay.json();
  assert.equal(result.status, 'applied');
  assert.equal(result.paid, link.amount);
  assert.match(result.utrStart, /^SIM\d{4}$/u);
  assert.equal(rows[0].version, 2);
  assert.equal(rows[0].khata.paymentEvents[0].source ?? 'simulation', 'simulation');
  assert.equal(rows[0].khata.entries.at(-1).source, 'simulation');

  const after = await (await demo('checkout', { token: link.token }, { project })).json();
  assert.deepEqual([after.status, after.due], ['paid', 0]);
  const twice = await demo('mock-pay', { token: link.token }, { project });
  assert.equal(twice.status, 409);
  assert.equal((await twice.json()).error, 'Already paid in full.');
  assert.equal(rows[0].version, 2);
});

test('demo actions exist only with DEMO_MODE=1, same-origin JSON and a well-formed link token', async () => {
  const { rows, link } = shop(), project = fakeProject(rows), token = link.token;
  const status = async (...args) => (await demo(...args)).status;
  assert.equal(await status('checkout', { token }, { project, env: { ...ENV, DEMO_MODE: '' } }), 404);
  assert.equal(await status('simulate', { token }, { project }), 404);
  assert.equal(await status('checkout', { token }, { project, method: 'GET' }), 405);
  assert.equal(await status('checkout', { token }, { project, headers: { origin: 'https://elsewhere.test' } }), 403);
  assert.equal(await status('checkout', { token }, { project, headers: { origin: '', 'sec-fetch-site': 'cross-site' } }), 403);
  assert.equal(await status('checkout', { token }, { project, headers: { 'content-type': 'text/plain' } }), 415);
  for (const body of [{}, { token: 'short' }, { token: `${token.slice(1)}!` }, '{not json']) assert.equal(await status('checkout', body, { project }), 400);
  assert.equal(await status('checkout', { token }, { project, env: { DEMO_MODE: '1' } }), 503);
  assert.equal(project.calls.length, 0);
  const missing = await demo('mock-pay', { token: 'A'.repeat(32) }, { project });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error, 'This pay link was not found. Nothing was paid.');
  assert.equal(rows[0].version, 1);
});

test('demo actions are limited to 10 a minute per pay link', async () => {
  const { rows, link } = shop(), project = fakeProject(rows), at = new Date(NOW.getTime() + 10 * 60_000);
  for (let i = 0; i < 10; i++) assert.equal((await demo('checkout', { token: link.token }, { project, at })).status, 200);
  const limited = await demo('checkout', { token: link.token }, { project, at });
  assert.equal(limited.status, 429);
  assert.equal((await demo('checkout', { token: link.token }, { project, at: new Date(at.getTime() + 60_000) })).status, 200, 'next minute');
});

test('one route table serves server.mjs and the Vercel functions', () => {
  assert.equal(routeFor('/api/demo'), handleDemo);
  assert.equal(routeFor('/api/webhooks/mock'), handleWebhook);
  assert.equal(routeFor('/api/interpret'), handleInterpretation);
  for (const path of ['/api/khata/', '/api/demo/', '__proto__', 'constructor', undefined]) assert.equal(routeFor(path), null);
});

// CloudKhataStore against a fake owner row: the same compare-and-swap rule as save_khata.
function memory() { const values = new Map(); return { values, getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) }; }
const entry = (id, type, partyId, amount) => ({ id, type, partyId, amount, occurredOn: DAY, createdAt: NOW.toISOString(), source: 'manual', ...(type === 'payment_received' ? { method: 'cash' } : {}) });
const request = (state, id, entries) => ({ requestId: id, entries, expectedVersions: partyVersions(state, [...new Set(entries.map(e => e.partyId))]) });
function fakeRemote(row = null) {
  return {
    row: row && structuredClone(row), saves: [], listeners: [], failure: null,
    async read() { if (this.failure) throw this.failure; return this.row && structuredClone(this.row); },
    async save(version, khata) {
      this.saves.push(version);
      if (this.failure) throw this.failure;
      if ((this.row?.version ?? null) !== version) throw Object.assign(Error('Cloud khata request failed.'), { code: '40001' });
      this.row = { merchant_id: MERCHANT, version: (version ?? 0) + 1, khata: structuredClone(khata) };
      return { merchant_id: MERCHANT, version: this.row.version };
    },
    subscribe(merchantId, onVersion) { this.listeners.push({ merchantId, onVersion }); },
    // Another device, or the webhook, saving the same khata.
    elsewhere(id, entries) { const khata = commitKhata(this.row.khata, request(this.row.khata, id, entries)); this.row = { ...this.row, version: this.row.version + 1, khata: structuredClone(khata) }; },
  };
}
function cloudStore(storage = memory()) { const store = new CloudKhataStore(storage, () => NOW); store.load(); return { store, storage }; }

test('cloud khata: the first connection uploads this device’s khata and remembers the cloud version', async () => {
  const { store, storage } = cloudStore(), remote = fakeRemote();
  assert.equal(await store.connect(Promise.resolve(remote)), true);
  assert.deepEqual(remote.saves, [null]);
  assert.deepEqual(remote.row.khata, JSON.parse(JSON.stringify(store.state)));
  assert.deepEqual([store.version, store.merchantId], [1, MERCHANT]);
  assert.deepEqual(JSON.parse(storage.getItem(KHATA_CLOUD_KEY)), { merchantId: MERCHANT, version: 1 });
  assert.equal(remote.listeners[0].merchantId, MERCHANT);
});

test('cloud khata: connecting adopts the cloud copy over this device’s cache', async () => {
  const cloud = fakeRemote();
  await cloud.save(null, seedKhata(NOW));
  cloud.elsewhere('phone', [entry('phone-sale', 'credit_sale', 'ramesh', 50000)]);
  const { store, storage } = cloudStore();
  await store.connect(cloud);
  assert.equal(store.version, 2);
  assert.ok(store.state.entries.some(e => e.id === 'phone-sale'));
  assert.ok(JSON.parse(storage.getItem(KHATA_KEY)).entries.some(e => e.id === 'phone-sale'));
});

test('cloud khata: saves by version; a payment saved elsewhere is pulled in and the save redone', async () => {
  const { store } = cloudStore(), remote = fakeRemote();
  await store.connect(remote);
  const sale = request(store.state, 'counter-sale', [entry('counter-sale', 'credit_sale', 'sharma-traders', 100000)]);
  remote.elsewhere('phone-pay', [entry('phone-pay', 'payment_received', 'ramesh', 20000)]);
  const saved = await store.commit(sale);
  assert.deepEqual(remote.saves, [null, 1, 2]);
  assert.equal(store.version, 3);
  for (const id of ['counter-sale', 'phone-pay']) assert.ok(saved.entries.some(e => e.id === id), id);
  assert.deepEqual(remote.row.khata, JSON.parse(JSON.stringify(saved)));
});

test('cloud khata: a change to the same customer elsewhere stops the save with the fresh khata to review', async () => {
  const { store } = cloudStore(), remote = fakeRemote();
  await store.connect(remote);
  const sale = request(store.state, 'counter-sale', [entry('counter-sale', 'credit_sale', 'sharma-traders', 100000)]);
  remote.elsewhere('phone-pay', [entry('phone-pay', 'payment_received', 'sharma-traders', 20000)]);
  await assert.rejects(store.commit(sale), error => error instanceof KhataError && error.code === 'conflict' && error.state.entries.some(e => e.id === 'phone-pay'));
  assert.equal(remote.row.version, 2);
  assert.equal(remote.row.khata.entries.some(e => e.id === 'counter-sale'), false);

  // A khata that keeps changing gives up after three tries.
  const busy = fakeRemote(), other = cloudStore().store;
  await other.connect(busy);
  busy.save = async () => { throw Object.assign(Error('stale'), { code: '40001' }); };
  await assert.rejects(other.commit(request(other.state, 'x', [entry('x', 'credit_sale', 'ramesh', 100)])), error => error.code === 'conflict');
});

test('cloud khata: Realtime news of a newer version pulls it in', async () => {
  const { store } = cloudStore(), remote = fakeRemote();
  let changed;
  const arrived = new Promise(resolve => { changed = resolve; });
  await store.connect(remote, state => changed(state));
  remote.elsewhere('phone-pay', [entry('phone-pay', 'payment_received', 'ramesh', 20000)]);
  remote.listeners[0].onVersion(1);
  remote.listeners[0].onVersion(2);
  const state = await arrived;
  assert.equal(store.version, 2);
  assert.ok(state.entries.some(e => e.id === 'phone-pay'));
});

test('cloud khata: failed saves keep the preview; offline after connecting pauses saving; never connected stays local', async () => {
  const { store, storage } = cloudStore(), remote = fakeRemote();
  await store.connect(remote);
  const before = store.state;
  remote.failure = Object.assign(Error('network'), { code: null });
  await assert.rejects(store.commit(request(store.state, 'a', [entry('a', 'credit_sale', 'ramesh', 100)])), error => error.code === 'storage' && /nothing was saved/u.test(error.message));
  assert.equal(store.state, before);
  assert.equal(store.version, 1);

  // Same device later, cloud unreachable: the cache opens, saving is paused.
  const offline = cloudStore(storage).store;
  assert.equal(await offline.connect(Promise.reject(Error('offline'))), false);
  assert.equal(offline.paused, true);
  assert.match(offline.error, /saving is paused/u);
  await assert.rejects(offline.commit(request(offline.state, 'b', [entry('b', 'credit_sale', 'ramesh', 100)])), error => error.code === 'blocked');

  // A device that never connected (cloud off) keeps the local khata.
  const local = cloudStore();
  assert.equal(await local.store.connect(null), false);
  assert.equal(local.store.paused, false);
  const saved = await local.store.commit(request(local.store.state, 'c', [entry('c', 'credit_sale', 'ramesh', 100)]));
  assert.ok(JSON.parse(local.storage.getItem(KHATA_KEY)).entries.some(e => e.id === 'c'));
  assert.equal(saved.entries.at(-1).id, 'c');
});
