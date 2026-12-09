import { createPublicKey, verify } from 'node:crypto';
import { failure } from './http.js';

// Clerk session tokens (owner request, 9 December 2026: Clerk is the only sign-up, sign-in and session provider).
// The browser sends its short-lived Clerk session token as a bearer token; the server checks the RS256 signature with
// Clerk's keys (fetched with CLERK_SECRET_KEY, which stays in the server environment and is never logged), then the
// issuer, expiry and authorized party. Only the verified Clerk user id is trusted, never a name, email or username.
const SKEW = 5, KEYS_FOR = 60 * 60 * 1000, REFETCH_AFTER = 60 * 1000;
const unauthorized = () => failure('Sign in again.', 401);

// The Frontend API host a publishable key names: pk_test_ / pk_live_ followed by base64 of “host$”.
export function frontendApi(publishableKey) {
  const match = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(publishableKey || '');
  if (!match) return null;
  const decoded = Buffer.from(match[1].replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('utf8');
  if (!decoded.endsWith('$')) return null;
  const host = decoded.slice(0, -1);
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) ? host : null;
}
export const clerkConfigured = (env = process.env) => Boolean(env.CLERK_SECRET_KEY && frontendApi(env.CLERK_PUBLISHABLE_KEY));

function createKeyStore() {
  let keys = new Map(), fetchedAt = -Infinity, owner = null;
  return async function keyFor(kid, { secret, fetcher, now }) {
    const stale = owner !== secret || now - fetchedAt > KEYS_FOR;
    if (!stale && (keys.has(kid) || now - fetchedAt < REFETCH_AFTER)) return keys.get(kid) ?? null;
    const response = await fetcher('https://api.clerk.com/v1/jwks', { headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw failure('Sign-in could not be checked right now.', 502);
    const body = await response.json();
    keys = new Map((Array.isArray(body?.keys) ? body.keys : []).filter(key => key?.kty === 'RSA' && typeof key.kid === 'string')
      .map(key => [key.kid, createPublicKey({ key: { kty: 'RSA', n: key.n, e: key.e }, format: 'jwk' })]));
    fetchedAt = now; owner = secret;
    return keys.get(kid) ?? null;
  };
}
const defaultKeys = createKeyStore();
export const keyStore = createKeyStore;

const part = text => JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
// Returns {userId, sessionId, factorAge} for a valid token from this site's own pages, or throws 401/502/503.
export async function verifySession(request, { env = process.env, fetcher = fetch, now = Date.now(), keys = defaultKeys } = {}) {
  const secret = env.CLERK_SECRET_KEY, host = frontendApi(env.CLERK_PUBLISHABLE_KEY);
  if (!secret || !host) throw failure('Sign-in is not configured.', 503);
  const token = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(request.headers.get('authorization') || '');
  if (!token) throw failure('Sign in first.', 401);
  const [, head, body, signature] = token;
  let header, claims;
  try { header = part(head); claims = part(body); } catch { throw unauthorized(); }
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || !claims || typeof claims !== 'object') throw unauthorized();
  const key = await keys(header.kid, { secret, fetcher, now });
  if (!key || !verify('RSA-SHA256', Buffer.from(`${head}.${body}`), key, Buffer.from(signature, 'base64url'))) throw unauthorized();
  const seconds = Math.floor(now / 1000);
  if (claims.iss !== `https://${host}` || typeof claims.sub !== 'string' || !/^user_[A-Za-z0-9]{1,64}$/.test(claims.sub)
    || !Number.isFinite(claims.exp) || claims.exp + SKEW < seconds || (claims.nbf !== undefined && !(claims.nbf - SKEW <= seconds))) throw unauthorized();
  // Clerk sets azp to the page origin that asked for the token; one from another site is refused.
  if (claims.azp !== undefined && claims.azp !== new URL(request.url).origin) throw unauthorized();
  return { userId: claims.sub, sessionId: typeof claims.sid === 'string' ? claims.sid : null, factorAge: Array.isArray(claims.fva) ? claims.fva : null };
}

// The account's verified email addresses, read from Clerk's Backend API with CLERK_SECRET_KEY (plan B3: a staff
// invitation is matched only against these, never against an address the browser sends). Never logged.
export async function verifiedEmails(userId, { env = process.env, fetcher = fetch } = {}) {
  const secret = env.CLERK_SECRET_KEY;
  if (!secret) throw failure('Sign-in is not configured.', 503);
  if (!/^user_[A-Za-z0-9]{1,64}$/.test(userId)) throw unauthorized();
  let response;
  try { response = await fetcher(`https://api.clerk.com/v1/users/${userId}`, { headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(5000) }); }
  catch { throw failure('Sign-in could not be checked right now.', 502); }
  if (!response.ok) throw failure('Sign-in could not be checked right now.', 502);
  const user = await response.json().catch(() => null);
  return (Array.isArray(user?.email_addresses) ? user.email_addresses : [])
    .filter(item => item?.verification?.status === 'verified' && typeof item.email_address === 'string')
    .map(item => item.email_address.trim().toLowerCase()).slice(0, 10);
}
