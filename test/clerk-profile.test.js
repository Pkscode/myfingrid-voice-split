import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { verifySession, frontendApi, keyStore } from '../lib/clerk-auth.js';
import { handleProfile } from '../lib/profile-endpoint.js';
import { routeFor } from '../lib/router.js';
import { contentSecurityPolicy } from '../lib/csp.js';
import { createAccount, frontendApi as browserFrontendApi, accountEnabled } from '../public/account.js';
import { normalizeHandle, handleProblem } from '../public/profile-rules.js';

// Fictional Clerk development instance and keys, made for this test only.
const HOST = 'fictional-otter-12.clerk.accounts.dev';
const PUBLISHABLE = `pk_test_${Buffer.from(`${HOST}$`).toString('base64')}`;
const ENV = { CLERK_PUBLISHABLE_KEY: PUBLISHABLE, CLERK_SECRET_KEY: 'sk_test_fictionalfictionalfictional' };
const ORIGIN = 'http://localhost:8080', NOW = Date.UTC(2026, 11, 10, 6);
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'ins_key1', alg: 'RS256', use: 'sig' };
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(claims = {}, { kid = 'ins_key1', key = privateKey } = {}) {
  const head = b64({ alg: 'RS256', kid, typ: 'JWT' });
  const body = b64({ iss: `https://${HOST}`, sub: 'user_Fictional123', sid: 'sess_Fictional', azp: ORIGIN, iat: NOW / 1000 - 10, nbf: NOW / 1000 - 10, exp: NOW / 1000 + 50, ...claims });
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url')}`;
}
function jwksFetcher(calls = []) {
  return async (url, options) => {
    calls.push({ url, auth: options?.headers?.Authorization });
    return Response.json({ keys: [jwk] });
  };
}
const request = (bearer, { method = 'GET', origin = ORIGIN, body, type = 'application/json' } = {}) => new Request(`${ORIGIN}/api/profile`, {
  method, headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...(origin ? { Origin: origin } : {}), ...(body !== undefined ? { 'Content-Type': type } : {}) },
  ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
});

test('a publishable key names its Frontend API host, in the server and the browser alike', () => {
  assert.equal(frontendApi(PUBLISHABLE), HOST);
  assert.equal(browserFrontendApi(PUBLISHABLE), HOST);
  for (const bad of ['', 'sk_test_abc', `pk_test_${Buffer.from(HOST).toString('base64')}`, `pk_live_${Buffer.from('evil.com/x$').toString('base64')}`]) {
    assert.equal(frontendApi(bad), null, bad);
    assert.equal(browserFrontendApi(bad), null, bad);
  }
  assert.equal(accountEnabled, false, 'an unconfigured checkout has no sign-in');
});

test('Clerk session tokens: signature, issuer, expiry and authorized party are all checked', async () => {
  const calls = [], keys = keyStore(), options = { env: ENV, fetcher: jwksFetcher(calls), now: NOW, keys };
  const ok = await verifySession(request(token()), options);
  assert.deepEqual(ok, { userId: 'user_Fictional123', sessionId: 'sess_Fictional', factorAge: null });
  assert.deepEqual(calls, [{ url: 'https://api.clerk.com/v1/jwks', auth: `Bearer ${ENV.CLERK_SECRET_KEY}` }]);
  await verifySession(request(token({ fva: [3, -1] })), options);
  assert.equal(calls.length, 1, 'keys are cached');
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  for (const [label, bearer] of [
    ['expired', token({ exp: NOW / 1000 - 60 })], ['not yet valid', token({ nbf: NOW / 1000 + 60 })], ['another issuer', token({ iss: 'https://evil.clerk.accounts.dev' })],
    ['another site', token({ azp: 'https://evil.example' })], ['forged', token({}, { key: other })], ['not a user', token({ sub: 'org_123' })],
    ['unknown key', token({}, { kid: 'ins_other' })], ['garbage', 'a.b.c']]) {
    await assert.rejects(verifySession(request(bearer), options), error => error.status === 401, label);
  }
  await assert.rejects(verifySession(request(null), options), error => error.status === 401 && /Sign in first/.test(error.message));
  await assert.rejects(verifySession(request(token()), { ...options, env: { CLERK_PUBLISHABLE_KEY: PUBLISHABLE } }), error => error.status === 503);
  assert.equal(calls.length, 1, 'an unknown key does not refetch within a minute');
  await verifySession(request(token({ exp: (NOW + 120_000) / 1000 })), { ...options, now: NOW + 61_000 });
});

const keysFor = () => keyStore();
function fakeDatabase() {
  const rows = new Map(), handles = new Map(), calls = [];
  const row = id => { if (!rows.has(id)) rows.set(id, { id: `00000000-0000-4000-8000-00000000000${rows.size + 1}`, handle: null, display_name: null, clerk_user_id: id }); return rows.get(id); };
  return {
    calls,
    async profileFor(id) { calls.push('find'); return row(id); },
    async updateProfile(id, { displayName = null, handle = null }) {
      calls.push('update');
      const current = row(id);
      if (handle && handles.has(handle) && handles.get(handle) !== id) throw Object.assign(new Error('The profile database did not answer.'), { code: '23505', status: 502 });
      if (handle) { handles.delete(current.handle); handles.set(handle, id); current.handle = handle; }
      if (displayName) current.display_name = displayName;
      return current;
    },
  };
}
async function call(req, database, logs = []) {
  const response = await handleProfile(req, { env: ENV, fetcher: jwksFetcher(), now: NOW, keys: keysFor(), database, logger: record => logs.push(record) });
  return { status: response.status, body: response.status === 405 ? null : await response.json() };
}

test('profile: found or created by the verified Clerk id; the reply has only id, handle and name', async () => {
  const database = fakeDatabase(), logs = [];
  const first = await call(request(token()), database, logs);
  assert.deepEqual(first, { status: 200, body: { profile: { id: '00000000-0000-4000-8000-000000000001', handle: null, displayName: null } } });
  const again = await call(request(token()), database, logs);
  assert.equal(again.body.profile.id, first.body.profile.id, 'the same person gets the same stable id');
  const saved = await call(request(token(), { method: 'POST', body: { displayName: '  Asha   Iyer ', handle: '@Asha_I' } }), database, logs);
  assert.deepEqual(saved.body.profile, { id: first.body.profile.id, handle: 'asha_i', displayName: 'Asha Iyer' });
  const taken = await call(request(token({ sub: 'user_Fictional456' }), { method: 'POST', body: { handle: 'ASHA_I' } }), database, logs);
  assert.deepEqual(taken, { status: 409, body: { error: 'That username is taken. Try another.', field: 'handle' } });
  const own = await call(request(token(), { method: 'POST', body: { handle: 'asha_i' } }), database, logs);
  assert.equal(own.status, 200, 'keeping your own handle is fine');
  for (const record of logs) assert.deepEqual(Object.keys(record).sort(), ['elapsedMs', 'event', 'requestId', 'stage', 'status']);
  assert.ok(!JSON.stringify(logs).match(/asha|user_|sess_|Bearer/i), 'logs carry no handle, id or token');
});

test('profile: handles and names are checked on the server', async () => {
  const database = fakeDatabase();
  const post = body => call(request(token(), { method: 'POST', body }), database);
  for (const [body, message] of [
    [{ handle: 'ab' }, /3 to 20/], [{ handle: 'has space' }, /lowercase letters/], [{ handle: '9876543210' }, /phone number/], [{ handle: 'admin' }, /reserved/],
    [{ handle: 5 }, /Choose a username/], [{ displayName: '' }, /Enter your name/], [{ displayName: 'x'.repeat(61) }, /60/], [{ upi: 'a@b' }, /display name, a username/], [{}, /display name, a username/]]) {
    const result = await post(body);
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.match(result.body.error, message);
  }
  assert.equal((await call(request(token(), { method: 'POST', body: 'nope' }), database)).status, 400);
  assert.equal((await call(request(token(), { method: 'POST', body: { handle: 'asha' }, type: 'text/plain' }), database)).status, 415);
  assert.deepEqual(database.calls, [], 'nothing reached the database');
  assert.equal(normalizeHandle('  @Kabir_D '), 'kabir_d');
  assert.equal(handleProblem('kabir_d'), null);
});

test('profile: refuses other sites, other methods, no sign-in, and unconfigured servers', async () => {
  assert.equal((await call(request(token(), { origin: 'https://evil.example' }), fakeDatabase())).status, 403);
  assert.equal((await call(request(token(), { method: 'PUT', body: {} }), fakeDatabase())).status, 405);
  assert.equal((await call(request(null), fakeDatabase())).status, 401);
  assert.deepEqual(await call(request(token()), null), { status: 503, body: { error: 'Profiles are not configured.' } });
  const failing = { profileFor: async () => { throw Object.assign(new Error('The profile database did not answer.'), { code: null, status: 502 }); } };
  assert.deepEqual(await call(request(token()), failing), { status: 502, body: { error: 'Profiles are unavailable right now. Try again.' } });
  const response = await handleProfile(request(token()), { env: {}, fetcher: jwksFetcher(), logger: () => {} });
  assert.equal(response.status, 503);
  assert.equal(routeFor('/api/profile'), handleProfile);
});

// A stand-in for Clerk's headless browser object with the classic email-code methods.
function fakeClerk({ known = true, code = '123456', status = 'complete', missingFields, sessionStatus = 'active', wrongCode = 'form_code_incorrect' } = {}) {
  const log = [];
  const clerk = {
    user: null, session: null, log,
    client: {
      signIn: { async create({ identifier }) {
        log.push(['signIn.create', identifier]);
        if (!known) throw Object.assign(new Error('not found'), { errors: [{ code: 'form_identifier_not_found', longMessage: 'Not found' }] });
        return { supportedFirstFactors: [{ strategy: 'email_code', emailAddressId: 'idn_1' }],
          async prepareFirstFactor(args) { log.push(['prepareFirstFactor', args]); },
          async attemptFirstFactor(args) { log.push(['attemptFirstFactor', args.code]); if (args.code !== code) throw Object.assign(new Error('bad'), { errors: [{ code: wrongCode, longMessage: 'Clerk words' }] }); return { status, createdSessionId: 'sess_1' }; } };
      } },
      signUp: { async create({ emailAddress }) {
        log.push(['signUp.create', emailAddress]);
        return { async prepareEmailAddressVerification(args) { log.push(['prepareEmailAddressVerification', args]); },
          async attemptEmailAddressVerification(args) { log.push(['attemptEmailAddressVerification', args.code]); return { status, missingFields, createdSessionId: 'sess_2' }; } };
      } },
    },
    async setActive({ session }) { log.push(['setActive', session]); clerk.user = { id: 'user_1' }; clerk.session = { status: sessionStatus, getToken: async () => 'tok' }; },
    async signOut() { log.push(['signOut']); clerk.user = null; clerk.session = null; },
  };
  return clerk;
}

test('sign-in: an existing email gets a sign-in code; a new one gets a sign-up code; both end in a session', async () => {
  const existing = fakeClerk(), account = createAccount({ clerk: existing });
  await assert.rejects(account.sendCode('not-an-email'), /valid email/);
  assert.equal(await account.sendCode(' asha@example.test '), 'signIn');
  await assert.rejects(account.verifyCode('12345'), /6-digit/);
  await assert.rejects(account.verifyCode('654321'), /That code didn’t work/);
  await account.verifyCode('123 456');
  assert.equal(account.signedIn, true);
  assert.deepEqual(existing.log.map(entry => entry[0]), ['signIn.create', 'prepareFirstFactor', 'attemptFirstFactor', 'attemptFirstFactor', 'setActive']);
  const fresh = fakeClerk({ known: false }), newcomer = createAccount({ clerk: fresh });
  assert.equal(await newcomer.sendCode('kabir@example.test'), 'signUp');
  await newcomer.verifyCode('111111');
  assert.deepEqual(fresh.log.at(-1), ['setActive', 'sess_2']);
  await newcomer.signOut();
  assert.equal(newcomer.signedIn, false);
  const stuck = createAccount({ clerk: fakeClerk({ status: 'needs_second_factor' }) });
  await stuck.sendCode('asha@example.test');
  await assert.rejects(stuck.verifyCode('123456'), /another sign-in step/);
  await assert.rejects(createAccount({ clerk: fakeClerk() }).verifyCode('123456'), /new code first/);
});

test('sign-in: Clerk errors and steps Voice Split does not show are explained in its own words', async () => {
  const codeError = async wrongCode => { const account = createAccount({ clerk: fakeClerk({ wrongCode }) }); await account.sendCode('asha@example.test'); return account.verifyCode('000000').catch(error => error.message); };
  assert.equal(await codeError('verification_expired'), 'That code has expired. Ask for a new one.');
  assert.equal(await codeError('verification_failed'), 'Too many wrong codes. Ask for a new one.');
  assert.equal(await codeError('too_many_requests'), 'Too many tries. Wait a minute, then try again.');
  assert.equal(await codeError('something_new'), 'Clerk words');
  // A second Send code replaces the first: the newest code is the one checked.
  const again = fakeClerk(), resent = createAccount({ clerk: again });
  await resent.sendCode('asha@example.test'); await resent.sendCode('asha@example.test'); await resent.verifyCode('123456');
  assert.deepEqual(again.log.map(entry => entry[0]), ['signIn.create', 'prepareFirstFactor', 'signIn.create', 'prepareFirstFactor', 'attemptFirstFactor', 'setActive']);
  // Sign-up that Clerk says needs a password or a Clerk username names them; nothing is signed in.
  const extra = fakeClerk({ known: false, status: 'missing_requirements', missingFields: ['password', 'username'] }), signUp = createAccount({ clerk: extra });
  await signUp.sendCode('kabir@example.test');
  await assert.rejects(signUp.verifyCode('111111'), /also asks for a password, a Clerk username, which Voice Split doesn’t use/);
  assert.equal(signUp.signedIn, false);
  assert.ok(!extra.log.some(entry => entry[0] === 'setActive'));
  // A session Clerk marks pending (a session task) is signed out again, never left half signed in.
  const task = fakeClerk({ sessionStatus: 'pending' }), tasked = createAccount({ clerk: task });
  await tasked.sendCode('asha@example.test');
  await assert.rejects(tasked.verifyCode('123456'), /another step Voice Split doesn’t show/);
  assert.equal(tasked.signedIn, false);
  assert.deepEqual(task.log.slice(-2).map(entry => entry[0]), ['setActive', 'signOut']);
});

test('sign-in: the profile is fetched with the Clerk session token, and errors keep their field', async () => {
  const clerk = fakeClerk(), account = createAccount({ clerk, fetcher: async (url, options) => {
    assert.equal(url, '/api/profile');
    assert.equal(options.headers.Authorization, 'Bearer tok');
    if (options.method === 'GET') return Response.json({ profile: { id: 'p1', handle: null, displayName: null } });
    return Response.json({ error: 'That username is taken. Try another.', field: 'handle' }, { status: 409 });
  } });
  await assert.rejects(account.profile(), /Sign in again/);
  await account.sendCode('asha@example.test');await account.verifyCode('123456');
  assert.deepEqual(await account.profile(), { id: 'p1', handle: null, displayName: null });
  await assert.rejects(account.saveProfile({ handle: 'asha' }), error => error.status === 409 && error.field === 'handle');
});

test('the CSP allows Clerk and Turnstile, no inline code, and vercel.json matches the local server', () => {
  const policy = contentSecurityPolicy(), vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(vercel.headers[0].headers.find(h => h.key === 'Content-Security-Policy').value, policy);
  assert.match(policy, /script-src 'self' https:\/\/\*\.clerk\.accounts\.dev https:\/\/challenges\.cloudflare\.com;/);
  assert.match(policy, /frame-src https:\/\/challenges\.cloudflare\.com;/);
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);
  assert.match(contentSecurityPolicy('clerk.example.in'), /connect-src [^;]* https:\/\/clerk\.example\.in;/);
  assert.ok(vercel.functions['api/profile.js']);
});
