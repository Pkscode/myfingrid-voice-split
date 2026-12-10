import { randomUUID } from 'node:crypto';

// Small helpers shared by the khata API handlers: JSON replies, a 16 KB body limit, same-origin checks and logs that
// record only a request id, status, stage and time (never amounts, names, VPAs, UTRs, phone numbers or GSTINs).
export const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
export const failure = (message, status) => Object.assign(new Error(message), { status });

export async function readText(request, limit = 16000) {
  if (Number(request.headers.get('content-length') || 0) > limit) throw failure('Request is too large.', 413);
  let size = 0; const parts = [];
  for await (const part of request.body || []) { size += part.length; if (size > limit) throw failure('Request is too large.', 413); parts.push(part); }
  return Buffer.concat(parts).toString('utf8');
}

export const crossOrigin = request => Boolean(request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin || request.headers.get('sec-fetch-site') === 'cross-site');

export function diagnostics(event, logger) {
  const requestId = randomUUID(), started = Date.now();
  const state = { stage: 'input' };
  return {
    state,
    reply(value, status = 200) {
      // provider: an AI provider's HTTP status and short error code when it refused (never its message text).
      try { logger({ event, requestId, status, stage: state.stage, ...(state.provider ? { provider: state.provider } : {}), elapsedMs: Date.now() - started }); } catch { /* Logging never breaks a reply. */ }
      const response = json(value, status); response.headers.set('X-Request-ID', requestId); return response;
    },
  };
}
export const defaultLogger = record => console.info(JSON.stringify(record));
