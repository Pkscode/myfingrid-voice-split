import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sealChain, restartChain, verifyChain, signerFrom } from '../public/ledger-chain.js';
import { seedState, commitDraft, commitGroup, commitMembers, validateState } from '../public/domain.js';
import { commitWorkspaceExpense } from '../public/workspace-voice.js';
import { createCloudSync } from '../public/cloud-sync.js';

const { subtle } = globalThis.crypto;
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };
const newSigner = async () => signerFrom(await subtle.generateKey(ECDSA, false, ['sign', 'verify']), subtle);
const tea = (requestId, extra = {}) => ({ requestId, groupId: 'flat', description: 'Tea', amount: 1000, paidById: 'priya', participants: ['priya', 'rahul-s'], date: '2026-12-01', actorId: 'priya', ...extra });
const seal = (before, after, kind, signer) => sealChain(before, after, { kind, signer, now: Date.UTC(2026, 11, 10) });

test('a first save starts with a checkpoint, then records only what changed', async () => {
  const signer = await newSigner(), seed = seedState();
  const one = await seal(seed, commitDraft(seed, tea('t1')), 'expense', signer);
  assert.deepEqual(one.chain.map(b => b.kind), ['checkpoint', 'expense']);
  assert.equal(one.chain[0].items.length, seed.groups.length + seed.expenses.length);
  assert.deepEqual(one.chain[1].items.map(i => i.id), ['e:t1']);
  assert.equal(one.chain[1].prev, one.chain[0].hash);
  assert.ok(one.chain[0].pub && !one.chain[1].pub, 'the public key is written once');
  const report = await verifyChain(one, { deviceKeyId: signer.keyId });
  assert.deepEqual([report.status, report.blocks, report.signedHere, report.unsigned], ['ok', 2, 2, 0]);
  validateState(one);
  // A correction is its own block for just that expense; a repeated save adds nothing.
  const edited = await seal(one, commitDraft(one, tea('t1-edit', { editId: 't1', baseVersion: 1, amount: 1200 })), 'edit', signer);
  assert.deepEqual(edited.chain.at(-1).items.map(i => i.id), ['e:t1']);
  assert.equal(edited.chain.at(-1).rev, edited.revision);
  assert.equal(await seal(edited, edited, 'edit', signer), edited);
  assert.equal((await verifyChain(edited)).status, 'ok');
});

test('groups, members (with the schema upgrade), a group with its first expense, and a reset are all recorded', async () => {
  const signer = await newSigner();
  let state = seedState();
  const group = commitGroup(state, { requestId: 'g1', name: 'Hostel', memberNames: ['Asha Rao', 'Kabir Das'] });
  state = await seal(state, group, 'group', signer);
  assert.deepEqual(state.chain.at(-1).items.map(i => i.id), ['g:group-g1']);
  // Adding members upgrades every group with a version, so every group is recorded, not only the edited one.
  const members = commitMembers(state, { requestId: 'm1', groupId: 'flat', baseVersion: 1, memberNames: ['Neha Iyer'] });
  state = await seal(state, members, 'members', signer);
  assert.equal(state.chain.at(-1).items.length, state.groups.length);
  const operation = { kind: 'group', requestId: 'g2', name: 'Trip', memberNames: ['Asha Rao', 'Kabir Das'] };
  const first = { requestId: 'g2-expense', groupId: 'group-g2', description: 'Cab', amount: 600, paidById: 'member-g2-0', participants: ['member-g2-0', 'member-g2-1'], date: '2026-12-02' };
  state = await seal(state, commitWorkspaceExpense(state, operation, first), 'group+expense', signer);
  assert.deepEqual(state.chain.at(-1).items.map(i => i.id).sort(), ['e:g2-expense', 'g:group-g2']);
  assert.equal((await verifyChain(state, { deviceKeyId: signer.keyId })).status, 'ok');
  const before = state.chain.length;
  state = await seal(state, { ...seedState(), revision: state.revision + 1, chain: state.chain }, 'reset', signer);
  assert.equal(state.chain.length, before + 1, 'a reset keeps the history and adds one block');
  assert.equal(state.chain.at(-1).kind, 'reset');
  assert.equal((await verifyChain(state)).status, 'ok');
});

test('changes made outside the app are reported by code, without names or amounts', async () => {
  const signer = await newSigner(), seed = seedState();
  const state = await seal(seed, commitDraft(seed, tea('t1')), 'expense', signer);
  const copy = () => structuredClone(state);
  // An edited amount.
  const amount = copy(); amount.expenses.at(-1).amount = 9900;
  assert.deepEqual((await verifyChain(amount)).problems, ['changed:e:t1']);
  // An edited block, a swapped order, a forged signature.
  const block = copy(); block.chain[1].items[0].d = '00';
  assert.ok((await verifyChain(block)).problems.includes('hash:1'));
  const order = copy(); order.chain.reverse();
  assert.ok((await verifyChain(order)).problems.includes('order:0'));
  const sig = copy(); sig.chain[1].sig = sig.chain[0].sig;
  assert.ok((await verifyChain(sig)).problems.includes('sig:1'));
  // A save written without a block (an older tab): the revision and the new expense are unrecorded.
  const unsealed = commitDraft(state, tea('t2'));
  assert.deepEqual((await verifyChain(unsealed)).problems.sort(), ['unrecorded-save', 'unrecorded:e:t2']);
  for (const report of [await verifyChain(amount), await verifyChain(unsealed)]) assert.doesNotMatch(JSON.stringify(report), /Tea|Priya|9900|1000/u);
  // Accepting the data as a new starting point clears the comparison; a broken link further back stays reported.
  const restarted = await restartChain({ ...unsealed, revision: unsealed.revision + 1 }, { signer });
  assert.equal((await verifyChain(restarted)).status, 'ok');
  const tamperedThenRestarted = await restartChain({ ...block, revision: block.revision + 1 }, { signer });
  assert.ok((await verifyChain(tamperedThenRestarted)).problems.includes('hash:1'));
});

test('the history survives a cloud round trip with keys reordered, unsigned blocks and a second device key', async () => {
  const seed = seedState();
  const unsigned = await seal(seed, commitDraft(seed, tea('t1')), 'expense', null);
  const plain = await verifyChain(unsigned);
  assert.deepEqual([plain.status, plain.unsigned, plain.signedHere], ['ok', 2, 0]);
  const phone = await newSigner(), laptop = await newSigner();
  const a = await seal(unsigned, commitDraft(unsigned, tea('t2')), 'expense', phone);
  const b = await seal(a, commitDraft(a, tea('t3')), 'expense', laptop);
  assert.ok(b.chain.at(-1).pub, 'a new device adds its own public key');
  // jsonb stores object keys in its own order; the hashes use sorted keys, so the history still verifies.
  const shuffle = value => Array.isArray(value) ? value.map(shuffle) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, shuffle(v)])) : value;
  const report = await verifyChain(JSON.parse(JSON.stringify(shuffle(b))), { deviceKeyId: laptop.keyId });
  assert.deepEqual([report.status, report.signedHere, report.unsigned], ['ok', 1, 2]);
  assert.equal((await verifyChain(seed)).status, 'none');
});

test('a backup refused for rewriting history is a conflict to review, not an error or an overwrite', async () => {
  const seed = seedState(), raw = JSON.stringify(seed), statuses = [];
  let written = false;
  const sync = createCloudSync({
    remote: { read: async () => null, save: async () => { throw Object.assign(new Error('history'), { code: 'VSH01' }); } },
    userId: 'u1', readLocal: () => ({ state: seed, raw, error: null }), writeLocal: () => { written = true; },
    readMeta: () => null, writeMeta: () => {}, onStatus: status => statuses.push(status), onRestore: () => {},
  });
  await sync.sync();
  assert.deepEqual(statuses, ['conflict']);
  assert.ok(sync.conflict);
  assert.equal(written, false);
});
