import { crossOrigin, defaultLogger, diagnostics, failure, readText } from './http.js';
import { verifySession } from './clerk-auth.js';
import { serviceDatabase } from './supabase-server.js';
import { normalizeHandle, handleProblem, normalizeDisplayName, displayNameProblem } from '../public/profile-rules.js';

// /api/profile (owner request, 9 December 2026). GET finds or creates the signed-in person's Voice Split profile by the
// verified Clerk user id; POST sets the display name and/or @username. The profile id is the stable link for every
// record; the reply never includes the Clerk id, email or anything else. Logs keep only request id, status, stage and
// time.
const shape = row => ({ id: row.id, handle: row.handle ?? null, displayName: row.display_name ?? null });
function fieldsFrom(text) {
  let body;
  try { body = JSON.parse(text); } catch { throw failure('Send the profile as JSON.', 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['handle', 'displayName'].includes(key)) || !Object.keys(body).length)
    throw failure('Send a display name, a username or both.', 400);
  const fields = {};
  if ('handle' in body) {
    if (typeof body.handle !== 'string') throw Object.assign(failure('Choose a username.', 400), { field: 'handle' });
    const handle = normalizeHandle(body.handle), problem = handleProblem(handle);
    if (problem) throw Object.assign(failure(problem, 400), { field: 'handle' });
    fields.handle = handle;
  }
  if ('displayName' in body) {
    if (typeof body.displayName !== 'string') throw Object.assign(failure('Enter your name.', 400), { field: 'displayName' });
    const name = normalizeDisplayName(body.displayName), problem = displayNameProblem(name);
    if (problem) throw Object.assign(failure(problem, 400), { field: 'displayName' });
    fields.displayName = name;
  }
  return fields;
}
export async function handleProfile(request, { env = process.env, fetcher = fetch, logger = defaultLogger, now = Date.now(), keys, database } = {}) {
  const { state, reply } = diagnostics('profile', logger);
  if (!['GET', 'POST'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, POST', 'Cache-Control': 'no-store' } });
  if (crossOrigin(request)) return reply({ error: 'Same-origin requests only.' }, 403);
  try {
    state.stage = 'auth';
    const session = await verifySession(request, { env, fetcher, now, ...(keys ? { keys } : {}) });
    const db = database === undefined ? serviceDatabase(env, fetcher) : database;
    if (!db) throw failure('Profiles are not configured.', 503);
    if (request.method === 'GET') {
      state.stage = 'find';
      return reply({ profile: shape(await db.profileFor(session.userId)) });
    }
    state.stage = 'input';
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw failure('Send the profile as JSON.', 415);
    const fields = fieldsFrom(await readText(request, 4000));
    state.stage = 'save';
    try {
      return reply({ profile: shape(await db.updateProfile(session.userId, fields)) });
    } catch (error) {
      if (error.code === '23505') throw Object.assign(failure('That username is taken. Try another.', 409), { field: 'handle' });
      throw error;
    }
  } catch (error) {
    // A database failure says only that profiles are unavailable (its own message was written for the khata).
    if (error.status === 502 && 'code' in error) return reply({ error: 'Profiles are unavailable right now. Try again.' }, 502);
    if (error.status) return reply({ error: error.message, ...(error.field ? { field: error.field } : {}) }, error.status);
    return reply({ error: 'Your profile could not be loaded. Try again.' }, 500);
  }
}
