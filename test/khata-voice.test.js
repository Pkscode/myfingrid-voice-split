import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KhataFlow } from '../public/khata/khata-flow.js';
import { LocalKhataStore } from '../public/khata/khata-store.js';
import { validateKhataInterpretation, khataSchema } from '../public/khata/khata-fields.js';
import { interpretWithGroq } from '../lib/groq.js';
import { createAIRunner } from '../public/ai-runner.js';

const NOW = new Date('2026-12-08T06:30:00Z');
function memory() { const values = new Map(); return { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) }; }
function setup(now = () => NOW) {
  const storage = memory(), store = new LocalKhataStore(storage, now);
  store.load();
  let n = 0;
  return { storage, store, flow: new KhataFlow({ store, now, newId: () => `t${++n}` }) };
}
const party = (store, id) => store.state.parties.find(p => p.id === id);
function save(flow, store, fromButton = true) {
  const action = flow.confirm(fromButton);
  assert.equal(action.save, true, flow.message);
  store.commit(action.request);
  flow.saved();
  return action.request;
}
// One model entry with every schema key; tests override what they need.
const entry = values => ({ sourceText: '', intent: 'unknown', partyText: null, partyRoleText: null, amountText: null, method: null, itemText: null, quantityText: null,
  due: { phraseText: null, kind: null, n: null }, settlesAll: false, referenceText: null, period: null, dateText: null, uncertain: [], ...values });

test('typed: the four Hinglish sentences save the right entries, with the hisaab-clear question', () => {
  const { flow, store } = setup();
  assert.deepEqual(flow.submit('Sharma Traders ko 15,000 ka maal udhaar diya, 15 din baad due'), { preview: true });
  assert.equal(flow.preview.amountWords, 'पंद्रह हज़ार');
  assert.equal(flow.preview.due, '23 Dec 2026');
  let request = save(flow, store);
  assert.equal(request.entries[0].dueOn, '2026-12-23');
  assert.equal(party(store, 'sharma-traders').balance, 4700000);

  assert.deepEqual(flow.submit('Ramesh se 4,500 UPI pe aa gaye, purana hisaab clear'), { question: true });
  assert.match(flow.message, /owes ₹5,200/);
  assert.deepEqual(flow.choices.map(c => c.label), ['Discount ₹700', 'Keep ₹700 due', 'Edit amount']);
  assert.deepEqual(flow.choose('__k:settle:keep'), { preview: true });
  request = save(flow, store);
  assert.deepEqual(request.entries.map(e => [e.type, e.method]), [['payment_received', 'upi']]);
  assert.equal(party(store, 'ramesh').balance, 70000);

  assert.deepEqual(flow.submit('Transport wale ko 1,200 cash diya'), { preview: true });
  assert.equal(flow.preview.party, 'Raju Transport');
  request = save(flow, store);
  assert.deepEqual(pickEntry(request.entries[0]), { type: 'expense', partyId: 'raju-transport', amount: 120000, method: 'cash' });

  assert.deepEqual(flow.submit('Distributor ko 25,000 settle karna hai'), { preview: true });
  assert.equal(flow.preview.payout, true);
  request = save(flow, store);
  assert.deepEqual(request.entries, []);
  assert.deepEqual(store.state.payouts.map(p => [p.partyId, p.amount, p.status]), [['abc-distributors', 2500000, 'pending_approval']]);
  assert.equal(party(store, 'abc-distributors').balance, -3000000, 'a queued payout never changes the ledger');
  assert.match(flow.message, /queued for approval\. No money was sent/);

  assert.deepEqual(flow.submit('Aaj kitna udhaar baaki hai aur kitna settle hua?'), { summary: 'today' });
  assert.match(flow.message, /^आज ₹23,500 उधार दिया, ₹8,500 वापस आए \(UPI\)।/);
});
const pickEntry = e => ({ type: e.type, partyId: e.partyId, amount: e.amount, method: e.method });

test('a discount clears the rest; a repeat within ten minutes asks first', () => {
  const { flow, store } = setup();
  flow.submit('Ramesh se 4,000 aaye, hisaab clear');
  flow.choose('__k:settle:discount');
  assert.equal(flow.preview.discount, '₹1,200');
  const request = save(flow, store);
  assert.deepEqual(request.entries.map(e => [e.type, e.amount]), [['payment_received', 400000], ['adjustment', 120000]]);
  assert.equal(party(store, 'ramesh').balance, 0);
  assert.deepEqual(flow.submit('Ramesh se 4,000 aaye'), { question: true });
  assert.match(flow.message, /repeat/);
  assert.deepEqual(flow.choose('__k:repeat:no'), { cancel: true });
  assert.equal(store.state.entries.filter(e => e.partyId === 'ramesh' && e.amount === 400000).length, 1);
});

test('questions: tense, new customer, festival due date, one amount at a time and vendor-only payouts', () => {
  const { flow, store } = setup();
  flow.submit('Sharma Traders 15000');
  assert.equal(flow.question.field, 'intent');
  assert.deepEqual(flow.submit('udhaar diya'), { preview: true });
  flow.submit('cancel');
  const next = setup();
  next.flow.submit('Naveen ko 2000 ka maal udhaar diya');
  assert.deepEqual(next.flow.choices.map(c => c.label), ['New customer: Naveen']);
  next.flow.choose(next.flow.choices[0].value);
  assert.equal(next.flow.preview.party, 'Naveen · new customer');
  save(next.flow, next.store);
  assert.equal(next.store.state.parties.find(p => p.displayName === 'Naveen').balance, 200000);
  const due = setup();
  due.flow.submit('Sharma Traders ko 2,000 ka maal udhaar diya, Diwali tak');
  assert.equal(due.flow.question.field, 'due');
  due.flow.choose('__k:due:days:15');
  assert.equal(due.flow.preview.due, '23 Dec 2026');
  const two = setup();
  two.flow.submit('Ramesh se 4500 aur Sharma se 2000 aaye');
  assert.equal(two.flow.question.field, 'amount');
  assert.equal(two.flow.choices.length, 2);
  const payout = setup();
  payout.flow.submit('Sharma ko 500 bhej do');
  assert.match(payout.flow.message, /Payouts go to vendors/);
  assert.equal(payout.flow.phase, 'clarification');
  assert.ok(store);
});

test('voice: unclear words need acceptance; stale tickets are ignored; large amounts need a tick', () => {
  const { flow, store } = setup();
  const ticket = flow.ticket();
  assert.deepEqual(flow.receiveSpeech('Ramesh se 4500 aaye', null, ticket), { preview: true });
  assert.equal(flow.unverified, true);
  assert.deepEqual(flow.receiveSpeech('good to go', 0.95, flow.ticket()), {}, 'a spoken confirm cannot accept unclear words');
  assert.equal(flow.phase, 'preview');
  save(flow, store, true);
  assert.equal(party(store, 'ramesh').balance, 70000);
  const old = flow.ticket();
  flow.invalidate();
  assert.deepEqual(flow.receiveSpeech('Sharma Traders ko 500 udhaar diya', 0.9, old), {}, 'stale words are dropped');
  const incomplete = flow.ticket();
  assert.deepEqual(flow.receiveSpeech('Sharma Traders 15000', null, incomplete), { review: true }, 'unclear and incomplete waits for the words');
  assert.deepEqual(flow.submit('Sharma Traders 15000'), { question: true }, 'the same words again accept them');
  flow.submit('cancel');
  const big = setup();
  big.flow.submit('Sharma Traders ko 1,50,000 ka maal udhaar diya');
  assert.equal(big.flow.large, true);
  assert.equal(big.flow.canConfirm, false);
  assert.deepEqual(big.flow.confirm(true), {});
  big.flow.largeOk = true;
  assert.equal(big.flow.confirm(true).save, true);
});

test('a changed balance re-previews; mode switching waits for an open entry; undo reverses the last entry', () => {
  const { flow, store, storage } = setup();
  flow.submit('Ramesh se 1000 aaye');
  const stale = flow.confirm(true);
  const other = new LocalKhataStore(storage, () => NOW);
  other.load();
  other.commit({ requestId: 'other-tab', entries: [{ id: 'other-1', type: 'credit_sale', partyId: 'ramesh', amount: 50000, occurredOn: '2026-12-08', createdAt: NOW.toISOString(), source: 'manual' }], expectedVersions: { ramesh: party(other, 'ramesh').version } });
  assert.throws(() => store.commit(stale.request), error => error.code === 'conflict');
  flow.failed({ code: 'conflict' });
  assert.equal(flow.phase, 'preview');
  assert.equal(flow.message, 'Balance changed since preview. Review again.');
  assert.equal(flow.preview.balance.before, 570000);
  save(flow, store);
  assert.deepEqual(flow.submit('Sharma ko 100 ka maal udhaar diya'), { preview: true });
  assert.match(flow.submit('personal mode').navigate ?? flow.message, /Finish or cancel/);
  flow.submit('cancel');
  const clean = setup();
  assert.deepEqual(clean.flow.submit('personal mode'), { navigate: 'mode', mode: 'personal' });
  clean.flow.submit('Ramesh se 700 aaye');
  save(clean.flow, clean.store);
  assert.deepEqual(clean.flow.submit('pichli entry galat thi'), { preview: true });
  save(clean.flow, clean.store);
  assert.equal(clean.store.state.entries.find(e => e.id === 'k-t2').status, 'void');
  assert.equal(party(clean.store, 'ramesh').balance, 520000);
});

test('AI fields: words must appear; amounts, methods and dates are read again by the app', () => {
  const words = 'Sharma Traders ka 15000 ka bill, agle mahine tak';
  const good = { entries: [entry({ sourceText: words, intent: 'credit_sale', partyText: 'Sharma Traders', amountText: '15000', due: { phraseText: 'agle mahine tak', kind: 'relative_months', n: 3 } })] };
  const result = validateKhataInterpretation(good, words);
  assert.equal(result.kind, 'khata');
  assert.deepEqual(result.entries[0].due, { phraseText: 'agle mahine tak', kind: 'relative_months', n: 1 }, 'the app reads the due phrase, not the model');
  const bad = [
    [{ partyText: 'Gupta Stores' }, /name or role/],
    [{ amountText: '50000' }, /amount/],
    [{ method: 'upi' }, /payment method/],
    [{ sourceText: 'Sharma Traders ka 15,000 ka bill' }, /unchanged words/],
    [{ due: { phraseText: 'Diwali tak', kind: null, n: null } }, /due phrase/],
  ];
  for (const [change, reason] of bad) assert.throws(() => validateKhataInterpretation({ entries: [{ ...good.entries[0], ...change }] }, words), reason, JSON.stringify(change));
  assert.throws(() => validateKhataInterpretation({ entries: [{ ...good.entries[0], extra: 1 }] }, words), /format/);
  assert.equal(validateKhataInterpretation({ entries: [] }, words).kind, 'unknown');
  assert.equal(khataSchema.properties.entries.maxItems, 5);
});

test('Groq khata pack: best-effort schema, words and date only, K error codes', async () => {
  const words = 'Sharma Traders ka 15000 ka bill';
  let sent;
  const reply = value => async (_url, options) => { sent = JSON.parse(options.body); return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }); };
  const result = await interpretWithGroq({ mode: 'khata', transcript: words, today: '2026-12-08', groups: [{ id: 'x', name: 'ignored' }] }, { apiKey: 'k', fetcher: reply({ entries: [entry({ sourceText: words, intent: 'credit_sale', partyText: 'Sharma Traders', amountText: '15000' })] }) });
  assert.equal(result.entries[0].amount, 1500000);
  assert.equal(sent.response_format.json_schema.name, 'khata_command');
  assert.equal(sent.response_format.json_schema.strict, false, 'Groq refused every strict Business request on the live site');
  assert.deepEqual(JSON.parse(sent.messages[1].content), { transcript: words, today: '2026-12-08' }, 'no names, groups or balances go to the model');
  await assert.rejects(interpretWithGroq({ mode: 'khata', transcript: words, today: '2026-12-08' }, { apiKey: 'k', fetcher: reply({ entries: [entry({ sourceText: words, intent: 'credit_sale', amountText: '51000' })] }) }),
    error => error.status === 422 && /\(K4-entry1-amount\)/.test(error.message));
});

test('AI on and off: the same words reach the same flow; the AI is used only when the rules are incomplete', async () => {
  const words = 'Sharma Traders ka 15000 ka bill, agle mahine tak';
  const model = { entries: [entry({ sourceText: words, intent: 'credit_sale', partyText: 'Sharma Traders', amountText: '15000', due: { phraseText: 'agle mahine tak', kind: 'relative_months', n: 1 } })] };
  const run = async (client, text) => {
    const { flow, store } = setup();
    const actions = [], notices = [];
    const runner = createAIRunner({ client, currentFlow: () => flow, onAction: action => actions.push(action), onNotice: m => notices.push(m), onBusy() {} });
    const ticket = { generation: flow.generation, phase: flow.phase, revision: flow.revision };
    await runner.run(flow, text, ticket, { fallback: () => actions.push(flow.submit(text, ticket)) });
    return { flow, store, actions, notices };
  };
  let calls = 0;
  const on = { async interpret(context) { calls++; assert.equal(context.mode, 'khata'); return { result: await interpretWithGroq(context, { apiKey: 'k', fetcher: async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(model) } }] }) }) }; } };
  const ai = await run(on, words);
  assert.deepEqual(ai.actions, [{ preview: true }]);
  assert.equal(ai.flow.preview.due, '8 Jan 2027');
  assert.equal(calls, 1);
  const off = await run({ async interpret() { return { disabled: true }; } }, words);
  assert.equal(off.flow.question.field, 'intent', 'without AI the rules ask what happened');
  assert.match(off.notices[0], /Rule-based/);
  await run(on, 'Sharma Traders ko 15,000 ka maal udhaar diya');
  assert.equal(calls, 1, 'a complete rule parse never calls the AI');
});
