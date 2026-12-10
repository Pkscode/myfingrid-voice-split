import { randomUUID } from 'node:crypto';
import { crossOrigin, defaultLogger, diagnostics, failure, readText } from './http.js';
import { verifiedEmails, verifySession } from './clerk-auth.js';
import { serviceDatabase } from './supabase-server.js';
import { commitKhata, emptyKhata, validateKhataState } from '../public/khata/khata-domain.js';
import { approvePayouts } from '../public/khata/payouts.js';
import { upgradeKhata } from '../public/khata/khata-store.js';
import { seedKhata } from '../public/khata/khata-seed.js';
import { khataChangeProblem, CHANGE_MESSAGES } from '../public/khata/khata-rules.js';

// /api/khata (plan B1′, 10 December 2026): the signed-in merchant's own shop, and nobody else's. Every call is tied to
// the verified Clerk user id; the database rows are reached only here, with the service role.
//   GET              → {shop: null | {merchantId, role, version, khata}}
//   GET ?head=1      → {shop: null | {merchantId, role, version}}          a small check for changes made elsewhere
//   POST {action: 'create', start: 'demo'}                → a new shop with the fictional demo, built here
//   POST {action: 'create', start: 'empty', name}         → a new, empty shop, built here
//   POST {action: 'adopt', guestToken}                    → moves this device's guest khata onto the account
//   POST {action: 'save', version, khata}                 → compare-and-swap save, checked against the stored khata
//   POST {action: 'approve', payoutIds}                   → the owner approves 1–5 payouts here, with server time (B2′)
// Staff (plan B3):
//   GET ?team=1                                           → {team: {role, members, invites}} (invitations: owner only)
//   GET ?invites=1                                        → invitations for this account's verified addresses (from Clerk)
//   POST {action: 'invite' | 'revoke', email}             → the owner invites or withdraws an address
//   POST {action: 'remove', memberId}                     → the owner removes a staff member
//   POST {action: 'join', merchantId}                     → joins as staff with an invitation for a verified address
//   POST {action: 'leave'}                                → staff leave
// Staff save like the owner, but may not change the business, vendor details or AutoPay, and never approve.
// A save may not rewrite entries, change or drop payees or payouts, or approve a payout (khata-rules.js). Approval
// happens only here: the owner, signed in with an email code in the last 5 minutes (Clerk's fva claim), after the
// device PIN. The same approvePayouts() as the browser demo checks each payout, the payee wait and the daily limit.
// Logs keep only request id, status, stage and time: never the khata, names, amounts, tokens or Clerk ids.
const MAX_BODY = 2_200_000, FRESH_MINUTES = 5, ATTEMPTS = 3;
// Clerk's fva is [minutes since the first factor, minutes since the second]; -1 means never in this session.
export const freshSignIn = factorAge => Array.isArray(factorAge) && Number.isInteger(factorAge[0]) && factorAge[0] >= 0 && factorAge[0] <= FRESH_MINUTES;
const keysOf = value => value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).sort().join() : '';

function actionFrom(text) {
  let body;
  try { body = JSON.parse(text); } catch { throw failure('Send the request as JSON.', 400); }
  const keys = keysOf(body);
  if (keys === 'action,start' && body.action === 'create' && body.start === 'demo') return { create: 'demo' };
  if (keys === 'action,name,start' && body.action === 'create' && body.start === 'empty' && typeof body.name === 'string') return { create: 'empty', name: body.name };
  if (keys === 'action,guestToken' && body.action === 'adopt' && typeof body.guestToken === 'string' && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(body.guestToken) && body.guestToken.length < 4000) return { adopt: body.guestToken };
  if (keys === 'action,payoutIds' && body.action === 'approve' && Array.isArray(body.payoutIds) && body.payoutIds.length >= 1 && body.payoutIds.length <= 5 && body.payoutIds.every(id => typeof id === 'string' && id.length <= 80)) return { approve: body.payoutIds };
  if (keys === 'action,khata,version' && body.action === 'save' && Number.isSafeInteger(body.version) && body.version > 0 && keysOf(body.khata)) return { save: body.khata, version: body.version };
  if (keys === 'action,email' && (body.action === 'invite' || body.action === 'revoke')) return { [body.action]: emailOf(body.email) };
  if (keys === 'action,memberId' && body.action === 'remove' && typeof body.memberId === 'string' && UUID.test(body.memberId)) return { remove: body.memberId };
  if (keys === 'action,merchantId' && body.action === 'join' && typeof body.merchantId === 'string' && UUID.test(body.merchantId)) return { join: body.merchantId };
  if (keys === 'action' && body.action === 'leave') return { leave: true };
  throw failure('This shop request is not supported.', 400);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// An invited address, lowercased. Never logged or echoed in errors.
function emailOf(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length < 3 || email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw Object.assign(failure('Enter a valid email address.', 400), { field: 'email' });
  return email;
}
const teamOf = rows => ({
  members: rows.filter(row => row.kind === 'member').map(row => ({ id: row.member_id, name: row.display_name ?? null, handle: row.handle ?? null, role: row.role, me: row.is_me === true })),
  invites: rows.filter(row => row.kind === 'invite').map(row => ({ email: row.email, at: row.since })),
});
const shopOf = row => row && { merchantId: row.merchant_id, role: row.role, version: row.version, ...(row.khata ? { khata: row.khata } : {}) };
const valid = khata => { try { return validateKhataState(khata); } catch { throw failure('This khata is invalid. Reload and try again.', 400); } };

// The guest session's own user, checked by Supabase Auth with the project's public key: it must be an anonymous guest.
async function guestId(token, env, fetcher) {
  const url = env.SUPABASE_URL, key = env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw failure('Moving a device khata is not configured.', 503);
  let response;
  try { response = await fetcher(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) }); }
  catch { throw Object.assign(failure('Shops are unavailable right now. Try again.', 502), { code: null }); }
  if (response.status === 401 || response.status === 403) throw failure('This device’s guest session expired. Reload the page and try again.', 401);
  if (!response.ok) throw Object.assign(failure('Shops are unavailable right now. Try again.', 502), { code: null });
  const user = await response.json().catch(() => null);
  if (!user || typeof user.id !== 'string' || user.is_anonymous !== true) throw failure('Only this device’s guest khata can be moved.', 403);
  return user.id;
}

export async function handleKhata(request, { env = process.env, fetcher = fetch, logger = defaultLogger, now = Date.now(), keys, database } = {}) {
  const { state, reply } = diagnostics('khata', logger);
  if (!['GET', 'POST'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, POST', 'Cache-Control': 'no-store' } });
  if (crossOrigin(request)) return reply({ error: 'Same-origin requests only.' }, 403);
  try {
    state.stage = 'auth';
    const session = await verifySession(request, { env, fetcher, now, ...(keys ? { keys } : {}) });
    const db = database === undefined ? serviceDatabase(env, fetcher) : database;
    if (!db) throw failure('Shops on an account are not configured.', 503);
    const user = session.userId, at = new Date(now);
    if (request.method === 'GET') {
      const query = new URL(request.url).searchParams;
      if (query.get('team') === '1') {
        state.stage = 'team';
        const current = await db.merchantFor(user, false);
        if (!current) throw failure('This account has no shop yet.', 404);
        return reply({ team: { role: current.role, ...teamOf(await db.teamFor(user)) } });
      }
      if (query.get('invites') === '1') {
        state.stage = 'invites';
        const emails = await verifiedEmails(user, { env, fetcher });
        const rows = emails.length ? await db.invitesFor(user, emails) : [];
        return reply({ invites: rows.map(row => ({ merchantId: row.merchant_id, shopName: row.shop_name ?? 'A shop' })) });
      }
      state.stage = 'read';
      return reply({ shop: shopOf(await db.merchantFor(user, query.get('head') !== '1')) });
    }
    state.stage = 'input';
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw failure('Send the request as JSON.', 415);
    const action = actionFrom(await readText(request, MAX_BODY));
    if (action.create) {
      state.stage = 'create';
      const khata = action.create === 'demo' ? seedKhata(at) : (() => {
        try { return emptyKhata({ id: `shop-${randomUUID()}`, name: action.name, isDemo: false }); }
        catch (error) { throw Object.assign(failure(error.message, 400), { field: 'name' }); }
      })();
      const row = await db.createMerchant(user, valid(khata));
      return reply({ shop: { merchantId: row.merchant_id, role: 'owner', version: row.version, khata } });
    }
    if (action.adopt) {
      state.stage = 'guest';
      const guest = await guestId(action.adopt, env, fetcher);
      state.stage = 'adopt';
      await db.adoptGuestKhata(user, guest);
      return reply({ shop: shopOf(await db.merchantFor(user, true)) });
    }
    // Staff (plan B3). The database refuses owner actions from anyone else (42501).
    if (action.invite || action.revoke || action.remove) {
      state.stage = 'team';
      if (action.invite) await db.invite(user, action.invite);
      else if (action.revoke) await db.revokeInvite(user, action.revoke);
      else await db.removeMember(user, action.remove);
      const current = await db.merchantFor(user, false);
      return reply({ team: { role: current?.role ?? null, ...teamOf(await db.teamFor(user)) } });
    }
    if (action.join) {
      state.stage = 'join';
      const emails = await verifiedEmails(user, { env, fetcher });
      if (!emails.length) throw failure('This account has no verified email address to match an invitation.', 403);
      await db.joinMerchant(user, action.join, emails);
      return reply({ shop: shopOf(await db.merchantFor(user, true)) });
    }
    if (action.leave) {
      state.stage = 'leave';
      await db.leaveMerchant(user);
      return reply({ shop: null });
    }
    if (action.approve) {
      state.stage = 'approve';
      for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
        const current = await db.merchantFor(user, true);
        if (!current) throw failure('This account has no shop yet.', 404);
        if (current.role !== 'owner') throw failure('Only the shop owner can approve payouts.', 403);
        if (!freshSignIn(session.factorAge)) return reply({ error: 'Confirm it’s you with a new email code, then approve.', code: 'reauth' }, 403);
        const before = valid(upgradeKhata(current.khata, at));
        let next;
        try { next = commitKhata(before, approvePayouts(before, action.approve, { now: at, newId: randomUUID })); }
        catch (error) { throw failure(error.message || 'These payouts can’t be approved.', 409); }
        try {
          const saved = await db.saveMerchant(user, current.version, valid(next));
          return reply({ shop: { merchantId: saved.merchant_id, role: current.role, version: saved.version }, approved: action.approve.length });
        } catch (error) { if (error.code !== '40001' || attempt === ATTEMPTS - 1) throw error; }
      }
    }
    state.stage = 'check';
    const next = valid(action.save);
    const current = await db.merchantFor(user, true);
    if (!current) throw failure('This account has no shop yet.', 404);
    if (current.version !== action.version) return reply({ error: 'This khata changed somewhere else. Review again.', code: '40001' }, 409);
    const problem = khataChangeProblem(upgradeKhata(current.khata, at), next, { role: current.role });
    if (problem) return reply({ error: CHANGE_MESSAGES[problem], code: problem }, 403);
    state.stage = 'save';
    const saved = await db.saveMerchant(user, action.version, next);
    return reply({ shop: { merchantId: saved.merchant_id, role: current.role, version: saved.version } });
  } catch (error) {
    if (error.code === '40001') return reply({ error: 'This khata changed somewhere else. Review again.', code: '40001' }, 409);
    if (error.code === '23505') return reply({ error: state.stage === 'join' ? 'This account already belongs to a shop. Leave it first.' : state.stage === 'create' || state.stage === 'adopt' ? 'This account already has a shop, or a pay link in it belongs to another khata.' : 'A pay link in this khata belongs to another khata.' }, 409);
    if (error.code === 'P0002') return reply({ error: state.stage === 'join' ? 'That invitation is no longer open. Ask the shop owner to invite this email again.' : state.stage === 'team' ? 'That person is no longer on the team.' : 'There is no khata on this device to move. Start a shop instead.' }, 404);
    if (error.code === '54000') return reply({ error: 'Up to 10 invitations can be open at a time. Withdraw one first.' }, 409);
    if (error.code === '42501') return reply({ error: state.stage === 'team' ? 'Only the shop owner can change the team.' : state.stage === 'leave' ? 'The owner can’t leave their own shop.' : 'This account can’t change that shop.' }, 403);
    if (error.status === 502 && 'code' in error) return reply({ error: 'Shops are unavailable right now. Try again.' }, 502);
    if (error.status) return reply({ error: error.message, ...(error.field ? { field: error.field } : {}) }, error.status);
    return reply({ error: 'The shop could not be saved. Try again.' }, 500);
  }
}
