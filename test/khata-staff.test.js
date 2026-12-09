import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { commitKhata, partyVersions } from '../public/khata/khata-domain.js';
import { seedKhata } from '../public/khata/khata-seed.js';
import { queuePayouts } from '../public/khata/payouts.js';
import { khataChangeProblem, CHANGE_MESSAGES } from '../public/khata/khata-rules.js';
import { createShopClient } from '../public/khata/shop-client.js';
import { DEMO_GSTIN } from '../public/khata/gst.js';
import { handleKhata } from '../lib/khata-endpoint.js';
import { keyStore, verifiedEmails } from '../lib/clerk-auth.js';

// Staff on a shop (plan B3). Fictional shop, Clerk instance, keys, people and addresses, made for this test only.
const NOW = new Date('2026-12-08T06:30:00Z');
let n = 0;
const newId = () => `t${++n}`;
const edit = (state, change) => { const copy = structuredClone(state); change(copy); return copy; };

test('staff may add entries and queue payouts, but not change the business, vendor details or AutoPay', () => {
  const seed = seedKhata(NOW), staff = { role: 'staff' };
  const entry = { id: 'e-staff', type: 'credit_sale', partyId: seed.parties.find(p => p.kind === 'customer').id, amount: 50000, occurredOn: '2026-12-08', createdAt: NOW.toISOString(), source: 'manual' };
  assert.equal(khataChangeProblem(seed, commitKhata(seed, { requestId: 'staff-entry', entries: [entry], expectedVersions: partyVersions(seed, [entry.partyId]) }), staff), null);
  assert.equal(khataChangeProblem(seed, commitKhata(seed, queuePayouts(seed, [{ partyId: 'abc-distributors', amount: 2500000 }], { now: NOW, newId })), staff), null);
  const gst = commitKhata(seed, { requestId: 'gst-on', merchant: { gstin: DEMO_GSTIN } });
  assert.equal(khataChangeProblem(seed, gst, staff), 'staffMerchant');
  assert.equal(khataChangeProblem(seed, gst), null, 'the owner may');
  const payee = edit(seed, k => { k.payees.push({ ...k.payees[0], id: 'payee-staff' }); });
  assert.equal(khataChangeProblem(seed, payee, staff), 'staffPayees');
  assert.equal(khataChangeProblem(seed, payee), null, 'the owner may add one');
  const mandate = edit(seed, k => { k.mandates = [...(k.mandates ?? []), { id: 'mandate-staff' }]; });
  assert.equal(khataChangeProblem(seed, mandate, staff), 'staffMandates');
  // Staff are held to the owner's rules as well.
  assert.equal(khataChangeProblem(seed, edit(seed, k => { k.entries[0].amount += 100; }), staff), 'entries');
  for (const code of ['staffMerchant', 'staffPayees', 'staffMandates']) assert.ok(CHANGE_MESSAGES[code] && !/₹|\d{3}/.test(CHANGE_MESSAGES[code]));
});

// /api/khata with a fictional Clerk token, Clerk's user record, and an in-memory stand-in for the staff functions.
const HOST = 'fictional-heron-34.clerk.accounts.dev', ORIGIN = 'http://localhost:8080', CLOCK = Date.UTC(2026, 11, 10, 6);
const ENV = { CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from(`${HOST}$`).toString('base64')}`, CLERK_SECRET_KEY: 'sk_test_fictionalfictionalfictional', SUPABASE_URL: 'https://jedpanaruusromvzvuzv.supabase.co' };
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'ins_key2' };
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(sub) {
  const head = b64({ alg: 'RS256', kid: 'ins_key2' }), body = b64({ iss: `https://${HOST}`, sub, azp: ORIGIN, exp: CLOCK / 1000 + 50, fva: [1, -1] });
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`;
}
const fail = code => Object.assign(new Error('x'), { status: 502, code });
function fakeDatabase() {
  const shops = new Map(), roles = new Map(), invites = new Map();
  const roleOf = user => roles.get(user) ?? 'owner';
  const owned = user => { const s = shops.get(user); if (!s || roleOf(user) !== 'owner') throw fail('42501'); return s; };
  return {
    shops, roles, invites,
    async merchantFor(user, withKhata) { const s = shops.get(user); return s ? { merchant_id: s.merchant_id, role: roleOf(user), version: s.version, khata: withKhata ? s.khata : null } : null; },
    async createMerchant(user, khata) { const s = { merchant_id: randomUUID(), version: 1, khata }; shops.set(user, s); return s; },
    async saveMerchant(user, version, khata) { const s = shops.get(user); if (s.version !== version) throw fail('40001'); s.version += 1; s.khata = khata; return { merchant_id: s.merchant_id, version: s.version }; },
    async teamFor(user) {
      const s = shops.get(user);
      if (!s) return [];
      const rows = [...shops].filter(([, v]) => v === s).map(([u]) => ({ kind: 'member', member_id: `00000000-0000-4000-8000-${u.slice(-12).padStart(12, '0').toLowerCase().replace(/[^0-9a-f]/g, 'a')}`, display_name: null, handle: u.slice(5).toLowerCase(), role: roleOf(u), email: null, since: '2026-12-10T06:00:00Z', is_me: u === user }));
      if (roleOf(user) === 'owner') rows.push(...[...(invites.get(s.merchant_id) ?? [])].map(email => ({ kind: 'invite', member_id: null, role: 'staff', email, since: '2026-12-10T06:00:00Z', is_me: false })));
      return rows;
    },
    async invite(user, email) { const s = owned(user); invites.set(s.merchant_id, new Set([...(invites.get(s.merchant_id) ?? []), email])); },
    async revokeInvite(user, email) { invites.get(owned(user).merchant_id)?.delete(email); },
    async removeMember(user, memberId) {
      const s = owned(user), rows = await this.teamFor(user);
      const target = [...shops].find(([u, v]) => v === s && roleOf(u) === 'staff' && rows.find(r => r.member_id === memberId)?.handle === u.slice(5).toLowerCase());
      if (!target) throw fail('P0002');
      shops.delete(target[0]); roles.delete(target[0]);
    },
    async invitesFor(user, emails) { return [...invites].filter(([, set]) => emails.some(e => set.has(e))).map(([merchant_id]) => ({ merchant_id, shop_name: 'Demo Kirana Store' })); },
    async joinMerchant(user, merchantId, emails) {
      if (shops.has(user)) throw fail('23505');
      const set = invites.get(merchantId), s = [...shops.values()].find(v => v.merchant_id === merchantId);
      if (!set || !s || !emails.some(e => set.has(e))) throw fail('P0002');
      for (const e of emails) set.delete(e);
      shops.set(user, s); roles.set(user, 'staff');
      return { merchant_id: merchantId, role: 'staff' };
    },
    async leaveMerchant(user) { if (!shops.has(user) || roleOf(user) !== 'staff') throw fail('42501'); shops.delete(user); roles.delete(user); },
  };
}
// Clerk's user records: only verified addresses count.
const CLERK_USERS = {
  user_FictionalOwner: [{ email_address: 'owner@example.test', verification: { status: 'verified' } }],
  user_FictionalStaff: [{ email_address: 'Staff.One@Example.test', verification: { status: 'verified' } }, { email_address: 'unverified@example.test', verification: { status: 'unverified' } }],
  user_FictionalNoMail: [{ email_address: 'staff.one@example.test', verification: { status: 'unverified' } }],
};
async function call(database, method, body, { sub, query = '' }) {
  const logs = [];
  const request = new Request(`${ORIGIN}/api/khata${query}`, { method, headers: { Authorization: `Bearer ${token(sub)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const fetcher = async url => {
    const match = /\/v1\/users\/(user_\w+)$/.exec(String(url));
    return match ? Response.json({ id: match[1], email_addresses: CLERK_USERS[match[1]] ?? [] }) : Response.json({ keys: [jwk] });
  };
  const response = await handleKhata(request, { env: ENV, fetcher, now: CLOCK, keys: keyStore(), database, logger: record => logs.push(record) });
  return { status: response.status, body: await response.json().catch(() => null), logs };
}

test('/api/khata staff: the owner invites, only the verified address joins, staff are limited, and the owner removes them', async () => {
  const db = fakeDatabase(), owner = { sub: 'user_FictionalOwner' }, staff = { sub: 'user_FictionalStaff' };
  const made = await call(db, 'POST', { action: 'create', start: 'demo' }, owner);
  const merchantId = made.body.shop.merchantId;
  // Invitations: owner only, a valid address, stored lowercase.
  assert.equal((await call(db, 'POST', { action: 'invite', email: 'not-an-address' }, owner)).status, 400);
  const invited = await call(db, 'POST', { action: 'invite', email: ' Staff.One@Example.TEST ' }, owner);
  assert.equal(invited.status, 200);
  assert.deepEqual(invited.body.team.invites.map(i => i.email), ['staff.one@example.test']);
  assert.equal(invited.body.team.role, 'owner');
  // Only an account whose verified address matches sees and uses it.
  assert.deepEqual((await call(db, 'GET', null, { sub: 'user_FictionalNoMail', query: '?invites=1' })).body, { invites: [] });
  const noMail = await call(db, 'POST', { action: 'join', merchantId }, { sub: 'user_FictionalNoMail' });
  assert.equal(noMail.status, 403, 'an unverified address never matches');
  assert.deepEqual((await call(db, 'GET', null, { ...staff, query: '?invites=1' })).body, { invites: [{ merchantId, shopName: 'Demo Kirana Store' }] });
  const joined = await call(db, 'POST', { action: 'join', merchantId }, staff);
  assert.deepEqual([joined.status, joined.body.shop.role, joined.body.shop.merchantId], [200, 'staff', merchantId]);
  assert.equal((await call(db, 'POST', { action: 'join', merchantId }, staff)).status, 409, 'already in a shop');
  // Staff: the team without invitations; no owner actions; saves held to the staff rules; never approve.
  const seen = await call(db, 'GET', null, { ...staff, query: '?team=1' });
  assert.deepEqual([seen.body.team.role, seen.body.team.members.length, seen.body.team.invites.length], ['staff', 2, 0]);
  const refused = await call(db, 'POST', { action: 'invite', email: 'x@example.test' }, staff);
  assert.deepEqual([refused.status, refused.body.error], [403, 'Only the shop owner can change the team.']);
  const shop = db.shops.get('user_FictionalStaff');
  const gst = commitKhata(shop.khata, { requestId: 'gst-on', merchant: { gstin: DEMO_GSTIN } });
  const gstSave = await call(db, 'POST', { action: 'save', version: shop.version, khata: gst }, staff);
  assert.deepEqual([gstSave.status, gstSave.body.code], [403, 'staffMerchant']);
  const queued = commitKhata(shop.khata, queuePayouts(shop.khata, [{ partyId: 'abc-distributors', amount: 2500000 }], { now: new Date(CLOCK), newId }));
  assert.equal((await call(db, 'POST', { action: 'save', version: shop.version, khata: queued }, staff)).status, 200, 'staff queue a payout');
  const approve = await call(db, 'POST', { action: 'approve', payoutIds: [queued.payouts.at(-1).id] }, staff);
  assert.equal(approve.status, 403);
  assert.equal(db.shops.get('user_FictionalOwner').khata.payouts.at(-1).status, 'pending_approval', 'the owner sees it, still waiting');
  // The owner can't leave; the owner removes staff, who then reach nothing.
  assert.equal((await call(db, 'POST', { action: 'leave' }, owner)).status, 403);
  const team = (await call(db, 'GET', null, { ...owner, query: '?team=1' })).body.team;
  const member = team.members.find(m => m.role === 'staff');
  const removed = await call(db, 'POST', { action: 'remove', memberId: member.id }, owner);
  assert.deepEqual([removed.status, removed.body.team.members.length], [200, 1]);
  assert.deepEqual((await call(db, 'GET', null, { ...staff, query: '?head=1' })).body, { shop: null });
  assert.equal((await call(db, 'POST', { action: 'remove', memberId: member.id }, owner)).status, 404);
  // Withdrawn invitations; staff leaving on their own.
  await call(db, 'POST', { action: 'invite', email: 'staff.one@example.test' }, owner);
  assert.deepEqual((await call(db, 'POST', { action: 'revoke', email: 'staff.one@example.test' }, owner)).body.team.invites, []);
  assert.equal((await call(db, 'POST', { action: 'join', merchantId }, staff)).status, 404, 'a withdrawn invitation');
  await call(db, 'POST', { action: 'invite', email: 'staff.one@example.test' }, owner);
  await call(db, 'POST', { action: 'join', merchantId }, staff);
  const left = await call(db, 'POST', { action: 'leave' }, staff);
  assert.deepEqual([left.status, left.body], [200, { shop: null }]);
  // Logs never hold addresses, names or Clerk ids.
  const text = JSON.stringify(left.logs.concat(invited.logs, joined.logs, refused.logs));
  for (const secret of ['example.test', 'Fictional', 'Demo Kirana']) assert.ok(!text.includes(secret), secret);
});

test('verified addresses come only from Clerk’s user record, lowercased, and failures say nothing more', async () => {
  const fetcher = async (url, options) => {
    assert.equal(String(url), 'https://api.clerk.com/v1/users/user_FictionalStaff');
    assert.equal(options.headers.Authorization, `Bearer ${ENV.CLERK_SECRET_KEY}`);
    return Response.json({ email_addresses: CLERK_USERS.user_FictionalStaff });
  };
  assert.deepEqual(await verifiedEmails('user_FictionalStaff', { env: ENV, fetcher }), ['staff.one@example.test']);
  await assert.rejects(verifiedEmails('user_FictionalStaff', { env: ENV, fetcher: async () => new Response('', { status: 500 }) }), { status: 502 });
  await assert.rejects(verifiedEmails('../admin', { env: ENV, fetcher }), { status: 401 });
  await assert.rejects(verifiedEmails('user_FictionalStaff', { env: {}, fetcher }), { status: 503 });
});

test('the shop client reports when this account no longer reaches the shop, and calls the team endpoints', async () => {
  const sent = [];
  let head = { merchantId: 'm1', role: 'staff', version: 3 }, gone = 0, tick;
  const fetcher = async (url, options) => {
    sent.push([options.method, url, options.body ? JSON.parse(options.body) : null]);
    if (url.endsWith('?head=1')) return Response.json({ shop: head });
    if (url.endsWith('?invites=1')) return Response.json({ invites: [{ merchantId: 'm1', shopName: 'Demo Kirana Store' }] });
    if (url.endsWith('?team=1')) return Response.json({ team: { role: 'owner', members: [], invites: [] } });
    return Response.json({ shop: null, team: { role: 'owner', members: [], invites: [{ email: 'staff.one@example.test' }] } });
  };
  const client = createShopClient({ getToken: async () => 'fictional.token.value', fetcher, doc: null, every: fn => { tick = fn; return 1; }, stopEvery: () => {}, onGone: () => { gone += 1; } });
  const versions = [];
  client.remote.subscribe('m1', version => versions.push(version));
  await tick();
  assert.deepEqual([versions, gone], [[3], 0]);
  head = null;
  await tick();
  assert.equal(gone, 1, 'removed from the team');
  assert.deepEqual(await client.invites(), [{ merchantId: 'm1', shopName: 'Demo Kirana Store' }]);
  assert.equal((await client.team()).role, 'owner');
  assert.equal((await client.invite('staff.one@example.test')).invites.length, 1);
  await client.revoke('staff.one@example.test');
  await client.remove('00000000-0000-4000-8000-000000000001');
  await client.join('00000000-0000-4000-8000-000000000002');
  assert.equal(await client.leave(), null);
  assert.deepEqual(sent.slice(-5).map(([, , body]) => body), [
    { action: 'invite', email: 'staff.one@example.test' },
    { action: 'revoke', email: 'staff.one@example.test' },
    { action: 'remove', memberId: '00000000-0000-4000-8000-000000000001' },
    { action: 'join', merchantId: '00000000-0000-4000-8000-000000000002' },
    { action: 'leave' },
  ]);
});
