import { canonicalJson } from './domain.js';
// Tamper-evident change history for the Personal ledger (owner request, 9 December 2026).
// Every confirmed change appends a block to `state.chain`. Each block records the SHA-256 digest of every group and
// expense the change touched, the ledger revision, and the hash of the previous block. It is signed with an ECDSA
// P-256 key that this browser keeps in IndexedDB and cannot export. No cryptocurrency, no public chain, no login.
// Limits: the public key travels inside the chain, so anyone who rewrites the whole snapshot can sign it again with a
// new key. What protects the history is the non-extractable device key ("signed on this device") and the cloud
// backup's append-only rule. Edits keep only the old version's digest, not its content.
// shortcut: the chain grows with every save and counts toward the 1 MB cloud limit; compact it when a ledger nears it.
const enc = new TextEncoder();
const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
const bytes = text => Uint8Array.from(text.match(/../gu) ?? [], pair => parseInt(pair, 16));
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const sha256 = async (subtle, text) => hex(await subtle.digest('SHA-256', enc.encode(text)));
// The objects the history covers: every group, expense, recurring template and group's drinks/veg settings, keyed by
// kind and id.
const objects = state => new Map([...state.groups.map(g => [`g:${g.id}`, g]), ...state.expenses.map(e => [`e:${e.id}`, e]), ...(state.recurring ?? []).map(r => [`r:${r.id}`, r]), ...Object.entries(state.preferences ?? {}).map(([id, p]) => [`p:${id}`, p])]);
async function digests(subtle, state, only = null) {
  const items = [];
  for (const [id, value] of objects(state)) {
    const text = canonicalJson(value);
    if (!only || only(id, text)) items.push({ id, d: await sha256(subtle, text) });
  }
  return items;
}
// Objects that differ between two snapshots, found by comparing them rather than trusting the caller's list, so the
// version added to every group on a schema upgrade is recorded too.
function changedIn(before) {
  const old = new Map([...objects(before)].map(([id, value]) => [id, canonicalJson(value)]));
  return (id, text) => old.get(id) !== text;
}
const keyIdOf = async (subtle, publicJwk) => (await sha256(subtle, canonicalJson(publicJwk))).slice(0, 16);

// Appends the block(s) for one confirmed change. A repeated save (same state) adds nothing. The first sealed save
// on a ledger without history starts with a checkpoint of the state before it; history before that is not covered.
// A reset records the whole new state and restarts the comparison from there.
export async function sealChain(before, after, { kind, signer = null, now = Date.now(), subtle = globalThis.crypto?.subtle } = {}) {
  if (after === before || !subtle) return after;
  const chain = Array.isArray(before.chain) ? before.chain : [], blocks = [];
  const known = new Set(chain.filter(b => b?.pub).map(b => b.keyId));
  const add = async (blockKind, items, rev) => {
    const block = { i: chain.length + blocks.length, at: new Date(now).toISOString(), kind: blockKind, items, rev, prev: (blocks.at(-1) ?? chain.at(-1))?.hash ?? null };
    if (signer) { block.keyId = signer.keyId; if (!known.has(signer.keyId)) { block.pub = signer.publicJwk; known.add(signer.keyId); } }
    block.hash = await sha256(subtle, canonicalJson(block));
    if (signer) block.sig = await signer.sign(block.hash);
    blocks.push(block);
  };
  if (kind === 'reset') await add('reset', await digests(subtle, after), after.revision);
  else {
    if (!chain.length) await add('checkpoint', await digests(subtle, before), before.revision);
    await add(kind, await digests(subtle, after, changedIn(before)), after.revision);
  }
  return { ...after, chain: [...chain, ...blocks] };
}

// Accepts the data as it is now as a new starting point, after the owner has reviewed a failed check. Earlier blocks
// stay, so the earlier problems remain visible in the links; only the object comparison restarts here.
export const restartChain = (state, options) => sealChain({ ...state, groups: [], expenses: [], recurring: [], preferences: {} }, state, { ...options, kind: 'checkpoint' });

// Checks links, hashes, signatures and that every current group and expense matches its latest recorded digest.
// Returns problem codes only (never names or amounts) and never repairs anything.
export async function verifyChain(state, { subtle = globalThis.crypto?.subtle, deviceKeyId = null } = {}) {
  const chain = state.chain;
  if (chain === undefined) return { status: 'none', blocks: 0, signedHere: 0, unsigned: 0, problems: [] };
  if (!Array.isArray(chain)) return { status: 'broken', blocks: 0, signedHere: 0, unsigned: 0, problems: ['format'] };
  const problems = [], keys = new Map(), latest = new Map();
  let prev = null, rev = -Infinity, signedHere = 0, unsigned = 0;
  for (const [n, block] of chain.entries()) {
    if (!block || typeof block !== 'object' || block.i !== n || !Array.isArray(block.items)) { problems.push(`order:${n}`); break; }
    const { hash, sig, ...body } = block;
    if (block.prev !== prev) problems.push(`link:${n}`);
    if (await sha256(subtle, canonicalJson(body)) !== hash) problems.push(`hash:${n}`);
    if (!Number.isSafeInteger(block.rev) || block.rev < rev) problems.push(`rev:${n}`);
    prev = hash; rev = block.rev;
    if (block.pub) {
      try {
        if (keys.has(block.keyId) || await keyIdOf(subtle, block.pub) !== block.keyId) throw Error('key');
        keys.set(block.keyId, await subtle.importKey('jwk', block.pub, ECDSA, true, ['verify']));
      } catch { problems.push(`key:${n}`); }
    }
    if (block.keyId === undefined) unsigned++;
    else {
      const key = keys.get(block.keyId);
      let good = false;
      try { good = Boolean(key && typeof sig === 'string' && await subtle.verify(SIGN, key, bytes(sig), enc.encode(hash))); } catch { good = false; }
      if (!good) problems.push(`sig:${n}`);
      else if (block.keyId === deviceKeyId) signedHere++;
    }
    if (block.kind === 'checkpoint' || block.kind === 'reset') latest.clear();
    for (const item of block.items) latest.set(item.id, item.d);
  }
  if (chain.length && chain.at(-1).rev !== state.revision) problems.push('unrecorded-save');
  const now = objects(state);
  for (const [id, value] of now) {
    const d = latest.get(id);
    if (d === undefined) problems.push(`unrecorded:${id}`);
    else if (d !== await sha256(subtle, canonicalJson(value))) problems.push(`changed:${id}`);
  }
  for (const id of latest.keys()) if (!now.has(id)) problems.push(`missing:${id}`);
  return { status: problems.length ? 'broken' : 'ok', blocks: chain.length, signedHere, unsigned, problems };
}

// A signer around an existing key pair (tests pass one built on Node's WebCrypto).
export async function signerFrom(pair, subtle = globalThis.crypto?.subtle) {
  const { crv, kty, x, y } = await subtle.exportKey('jwk', pair.publicKey), publicJwk = { crv, kty, x, y };
  return { keyId: await keyIdOf(subtle, publicJwk), publicJwk, sign: async hash => hex(await subtle.sign(SIGN, pair.privateKey, enc.encode(hash))) };
}
const request = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
// This browser's signing key: created once, private half not extractable, kept in IndexedDB. Null when IndexedDB
// or WebCrypto is unavailable; blocks are then linked and hashed but unsigned.
export async function deviceSigner({ indexedDB = globalThis.indexedDB, subtle = globalThis.crypto?.subtle } = {}) {
  try {
    if (!indexedDB || !subtle) return null;
    const open = indexedDB.open('myfingrid-voice-split:history', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    const db = await request(open);
    const read = () => request(db.transaction('keys').objectStore('keys').get('device'));
    let pair = await read();
    if (!pair) {
      const made = await subtle.generateKey(ECDSA, false, ['sign', 'verify']);
      // Another tab may have stored its key first; `add` refuses to overwrite, and the stored key wins.
      try { await request(db.transaction('keys', 'readwrite').objectStore('keys').add(made, 'device')); } catch { /* keep the stored one */ }
      pair = await read();
    }
    return pair ? await signerFrom(pair, subtle) : null;
  } catch { return null; }
}
