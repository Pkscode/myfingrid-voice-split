import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GST_RATES, DEMO_GSTIN, splitGst, rateProblem, rateValid, ratesOn, gstinProblem, gstinCheckChar, normalGstin, hsnValid, gstIn, rateAnswer, inclusiveAnswer, gstSummary } from '../public/khata/gst.js';
import { khataAmounts, parseKhata, isCompleteKhata, prepareKhataText } from '../public/khata/khata-parse.js';
import { validateKhataInterpretation } from '../public/khata/khata-fields.js';
import { commitKhata, emptyKhata, validateKhataState } from '../public/khata/khata-domain.js';
import { LocalKhataStore } from '../public/khata/khata-store.js';
import { KhataFlow } from '../public/khata/khata-flow.js';

const NOW = new Date('2026-12-08T06:30:00Z');
function memory() { const values = new Map(); return { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) }; }
function setup({ gst = true } = {}) {
  const store = new LocalKhataStore(memory(), () => NOW);
  store.load();
  if (gst) store.commit({ requestId: 'gst-on', merchant: { gstin: DEMO_GSTIN } });
  let n = 0;
  return { store, flow: new KhataFlow({ store, now: () => NOW, newId: () => `t${++n}` }) };
}
const words = text => gstIn(prepareKhataText(text));
const save = ({ flow, store }) => { const action = flow.confirm(true); assert.equal(action.save, true); store.commit(action.request); flow.saved(); return store.state.entries.at(-1); };
const labels = flow => flow.choices.map(c => c.label);

test('GST split: taxable plus taxes is always the entry amount, for every rate, both ways, both treatments', () => {
  const amounts = [...Array.from({ length: 3000 }, (_, i) => i + 1), 99_999, 1_180_000, 1_500_000, 123_456_789, 999_999_999, 1_000_000_000];
  for (const { rateBp } of GST_RATES) for (const amount of amounts) for (const inclusive of [true, false]) for (const interState of [false, true]) {
    const s = splitGst({ amount, rateBp, inclusive, interState }), tax = s.cgst + s.sgst + s.igst;
    assert.equal(s.taxable + tax, s.total);
    assert.ok(s.taxable >= 0 && s.cgst >= 0 && s.sgst >= 0 && s.igst >= 0 && Number.isSafeInteger(s.total));
    if (inclusive) assert.equal(s.total, amount); else { assert.equal(s.taxable, amount); assert.equal(tax, Math.floor((2 * amount * rateBp + 10000) / 20000)); }
    if (interState) assert.equal(s.cgst + s.sgst, 0); else { assert.equal(s.igst, 0); assert.equal(s.cgst, Math.floor(tax / 2)); assert.ok(s.sgst - s.cgst <= 1); }
  }
  assert.deepEqual(splitGst({ amount: 1_180_000, rateBp: 1800, inclusive: true }), { total: 1_180_000, taxable: 1_000_000, cgst: 90_000, sgst: 90_000, igst: 0 }, 'GST milake ₹11,800 at 18%');
  assert.deepEqual(splitGst({ amount: 1_500_000, rateBp: 1800, inclusive: false }), { total: 1_770_000, taxable: 1_500_000, cgst: 135_000, sgst: 135_000, igst: 0 }, '₹15,000 plus 18%');
  assert.deepEqual(splitGst({ amount: 101, rateBp: 500, inclusive: false }), { total: 106, taxable: 101, cgst: 2, sgst: 3, igst: 0 }, '5.05 paise rounds half up to 5; the odd paisa goes to SGST');
  assert.deepEqual(splitGst({ amount: 101, rateBp: 500, inclusive: false, interState: true }), { total: 106, taxable: 101, cgst: 0, sgst: 0, igst: 5 });
});

test('GST rates by date: 0/5/18/40 now, 12% and 28% only before 22 Sep 2025', () => {
  assert.deepEqual(ratesOn('2026-12-08'), [0, 500, 1800, 4000]);
  assert.deepEqual(ratesOn('2025-09-21'), [0, 500, 1200, 1800, 2800]);
  assert.equal(rateValid(1200, '2025-09-21'), true);
  assert.equal(rateValid(1200, '2025-09-22'), false);
  assert.equal(rateValid(4000, '2025-09-21'), false);
  assert.equal(rateValid(300, '2026-12-08'), true, 'the special 3% rate is in the config');
  assert.deepEqual(rateProblem(1200, '2026-12-08'), { message: '12% was removed on 22 Sep 2025. 5% or 18%?', choices: [500, 1800] });
  assert.deepEqual(rateProblem(2800, '2026-12-08'), { message: '28% was removed on 22 Sep 2025. 18% or 40%?', choices: [1800, 4000] });
  assert.match(rateProblem(4000, '2025-01-01').message, /did not apply/);
  assert.match(rateProblem(250, '2026-12-08').message, /2.5% is not a GST rate/);
  assert.equal(rateProblem(1200, '2025-01-01'), null);
  assert.equal(rateProblem(1800, '2016-01-01').choices.length, 0);
});

test('GSTIN: format, state code and the mod-36 check character catch typing mistakes', () => {
  assert.equal(gstinProblem('27AAPFU0939F1ZV'), null, 'a published sample GSTIN');
  assert.equal(gstinCheckChar('27AAPFU0939F1Z'), 'V');
  assert.equal(gstinProblem(DEMO_GSTIN), null);
  assert.match(DEMO_GSTIN, /^27ZZZZZ9999Z1Z.$/, 'the demo GSTIN uses a PAN no one can hold');
  assert.equal(normalGstin(' 27aapfu0939f1zv '), '27AAPFU0939F1ZV');
  for (const bad of ['', '27AAPFU0939F1Z', '27AAPFU0939F1ZVX', '27aapfu0939f1zv', '27AAPFU0939F0ZV', '27AAPFU0939F1YV', 'A7AAPFU0939F1ZV']) assert.match(gstinProblem(bad), /15 characters/, bad);
  assert.match(gstinProblem('99AAPFU0939F1ZV'), /state code/);
  assert.match(gstinProblem('00AAPFU0939F1ZV'), /state code/);
  // Every single-character change that keeps the format is caught by the check character.
  const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', good = '27AAPFU0939F1ZV';
  let tried = 0;
  for (let i = 0; i < 15; i++) for (const c of ALNUM) {
    const changed = good.slice(0, i) + c + good.slice(i + 1);
    if (c === good[i] || /15 characters|state code/.test(gstinProblem(changed) ?? '')) continue;
    assert.ok(gstinProblem(changed), changed); tried++;
  }
  assert.ok(tried > 150);
  assert.equal(hsnValid('1006'), true); assert.equal(hsnValid('100630'), true); assert.equal(hsnValid('10063010'), true);
  for (const bad of ['10', '10063', '1006301', '100630101', '10a6', 1006]) assert.equal(hsnValid(bad), false, String(bad));
});

test('GST words: rate, inside or on top, IGST and HSN are read; rates and HSN codes are never amounts', () => {
  assert.equal(words('Sharma ko 15,000 ka maal udhaar diya'), null);
  assert.deepEqual(words('Sharma ko 15,000 ka maal udhaar diya plus 18% GST'), { rateBp: 1800, inclusive: false, interState: null, hsn: null });
  assert.deepEqual(words('GST milake 11,800 Sharma ko udhaar, HSN 1006'), { rateBp: null, inclusive: true, interState: null, hsn: '1006' });
  assert.deepEqual(words('ABC se 50,000 ka maal liya 12% GST alag'), { rateBp: 1200, inclusive: false, interState: null, hsn: null });
  assert.deepEqual(words('जीएसटी मिलाके 18 प्रतिशत'), { rateBp: 1800, inclusive: true, interState: null, hsn: null });
  assert.deepEqual(words('Transport 2,000 GST 5% included IGST'), { rateBp: 500, inclusive: true, interState: true, hsn: null });
  assert.deepEqual(words('5,000 ka maal, 0.25% GST, dusre state'), { rateBp: 25, inclusive: null, interState: true, hsn: null });
  assert.equal(words('10% discount, 18% GST plus 5,000').rateBp, 1800, 'the rate next to GST wins');
  assert.equal(rateAnswer('18'), 1800); assert.equal(rateAnswer('5 percent'), 500); assert.equal(rateAnswer('18% gst'), 1800); assert.equal(rateAnswer('Sharma'), null);
  assert.equal(inclusiveAnswer('GST milake'), true); assert.equal(inclusiveAnswer('upar se'), false); assert.equal(inclusiveAnswer('pata nahi'), null);
  for (const text of ['Sharma ko 15,000 ka maal udhaar diya plus 18% GST', 'GST milake 11,800 Sharma ko udhaar, HSN 1006', 'ABC se 50,000 ka maal liya 12 percent GST alag']) {
    assert.equal(khataAmounts(prepareKhataText(text)).length, 1, text);
    assert.ok(isCompleteKhata(parseKhata(text)), text);
  }
  // The AI can't turn “18%” into an amount either: its amount is checked against the same reading of the words.
  const said = 'Sharma ko 15,000 ka maal udhaar diya plus 18% GST';
  const ai = amountText => ({ entries: [{ sourceText: said, intent: 'credit_sale', partyText: 'Sharma', partyRoleText: null, amountText, method: null, itemText: null, quantityText: null,
    due: { phraseText: null, kind: null, n: null }, settlesAll: false, referenceText: null, period: null, dateText: null, uncertain: [] }] });
  assert.equal(validateKhataInterpretation(ai('15000'), said).entries[0].amount, 1_500_000);
  assert.throws(() => validateKhataInterpretation(ai('18'), said), /amount/);
});

test('ledger: tax is checked on save and on load, and needs a GSTIN only for new entries', () => {
  let s = emptyKhata({ id: 'm1', name: 'Demo', isDemo: true });
  s = commitKhata(s, { requestId: 'r1', newParties: [{ id: 'p1', displayName: 'Sharma', kind: 'customer' }, { id: 'v1', displayName: 'ABC', kind: 'vendor' }] });
  const sale = (id, extra) => ({ requestId: `q-${id}`, entries: [{ id, type: 'credit_sale', partyId: 'p1', amount: 1_180_000, occurredOn: '2026-12-08', createdAt: '2026-12-08T05:00:00.000Z', source: 'voice', ...extra }], expectedVersions: { p1: s.parties[0].version } });
  const tax = { rateBp: 1800, inclusive: true, taxable: 1_000_000, cgst: 90_000, sgst: 90_000, igst: 0, treatment: 'intra_state' };
  assert.throws(() => commitKhata(s, sale('e1', { tax })), { code: 'gst-off' });
  assert.throws(() => commitKhata(s, { requestId: 'g0', merchant: { gstin: '27ZZZZZ9999Z1Z0' } }), { code: 'gstin' });
  assert.throws(() => commitKhata(s, { requestId: 'g0', merchant: { gstin: DEMO_GSTIN, name: 'Other' } }), /Only the GSTIN/);
  s = commitKhata(s, { requestId: 'g1', merchant: { gstin: DEMO_GSTIN } });
  assert.equal(s.merchant.gstin, DEMO_GSTIN);
  for (const [change, code] of [[{ cgst: 90_001, sgst: 89_999 }, 'gst'], [{ taxable: 1_000_001 }, 'gst'], [{ rateBp: 1200 }, 'gst-rate'], [{ hsn: '12345' }, 'gst'], [{ treatment: 'exempt' }, 'gst'], [{ note: 'x' }, 'gst'], [{ igst: 180_000, cgst: 0, sgst: 0 }, 'gst']]) {
    assert.throws(() => commitKhata(s, sale('bad', { tax: { ...tax, ...change } })), { code }, JSON.stringify(change));
  }
  assert.throws(() => commitKhata(s, { requestId: 'q-pay', entries: [{ id: 'pay', type: 'payment_received', partyId: 'p1', amount: 1_180_000, occurredOn: '2026-12-08', createdAt: '2026-12-08T05:00:00.000Z', source: 'voice', tax }], expectedVersions: { p1: s.parties[0].version } }), { code: 'gst' });
  s = commitKhata(s, sale('e1', { tax: { ...tax, hsn: '1006' } }));
  // An older purchase at the old 12% slab, IGST, added on top of ₹10,000.
  s = commitKhata(s, { requestId: 'q-old', entries: [{ id: 'old', type: 'purchase_credit', partyId: 'v1', amount: 1_120_000, occurredOn: '2025-09-01', createdAt: '2026-12-08T05:00:00.000Z', source: 'manual',
    tax: { rateBp: 1200, inclusive: false, taxable: 1_000_000, cgst: 0, sgst: 0, igst: 120_000, treatment: 'inter_state' } }], expectedVersions: { v1: 1 } });
  s = commitKhata(s, { requestId: 'g2', merchant: { gstin: null } });
  assert.equal('gstin' in s.merchant, false);
  assert.doesNotThrow(() => validateKhataState(structuredClone(s)), 'turning GST off keeps saved tax valid');
  const tampered = structuredClone(s); tampered.entries[0].tax.cgst += 1;
  assert.throws(() => validateKhataState(tampered), /GST must add back/);
  const summary = gstSummary(s.entries, '2025-01-01', '2026-12-31');
  assert.deepEqual(summary.sales, { count: 1, taxable: 1_000_000, cgst: 90_000, sgst: 90_000, igst: 0 });
  assert.deepEqual(summary.purchases, { count: 1, taxable: 1_000_000, cgst: 0, sgst: 0, igst: 120_000 });
  assert.equal(gstSummary(s.entries, '2026-12-01', '2026-12-31').purchases.count, 0);
});

test('voice: GST off says so and keeps the spoken amount; on, “plus 18% GST” adds tax on top', () => {
  const off = setup({ gst: false });
  assert.deepEqual(off.flow.submit('Sharma Traders ko 15,000 ka maal udhaar diya plus 18% GST'), { preview: true });
  assert.equal(off.flow.preview.amount, 1_500_000);
  assert.match(off.flow.preview.gst, /Not recorded: GST is off/);
  assert.equal(save(off).tax, undefined);

  const on = setup();
  assert.deepEqual(on.flow.submit('Sharma Traders ko 15,000 ka maal udhaar diya plus 18% GST'), { preview: true });
  const p = on.flow.preview;
  assert.equal(p.amountText, '₹17,700');
  assert.equal(p.gst, '18% added · taxable ₹15,000 · CGST ₹1,350 + SGST ₹1,350');
  assert.match(p.placeOfSupply, /Not known, so CGST \+ SGST/);
  const before = on.store.state.parties.find(x => x.id === 'sharma-traders').balance;
  const saved = save(on);
  assert.equal(saved.amount, 1_770_000);
  assert.deepEqual(saved.tax, { rateBp: 1800, inclusive: false, taxable: 1_500_000, cgst: 135_000, sgst: 135_000, igst: 0, treatment: 'intra_state' });
  assert.equal(on.store.state.parties.find(x => x.id === 'sharma-traders').balance, before + 1_770_000);
  validateKhataState(structuredClone(on.store.state));
});

test('voice: GST questions — rate, “12% was removed”, inside or on top, HSN length — and the way out', () => {
  const { flow, store } = setup();
  assert.deepEqual(flow.submit('Sharma Traders ko 11,800 ka maal udhaar diya GST milake'), { question: true });
  assert.equal(flow.message, 'Which GST rate?');
  assert.deepEqual(labels(flow), ['0%', '5%', '18%', '40%', 'Without GST']);
  assert.deepEqual(flow.submit('18%'), { preview: true });
  assert.equal(flow.preview.gst, '18% included · taxable ₹10,000 · CGST ₹900 + SGST ₹900');
  assert.equal(flow.preview.amountText, '₹11,800');
  save({ flow, store });

  assert.deepEqual(flow.submit('ABC Distributors se 10,000 ka maal liya 12% GST'), { question: true });
  assert.equal(flow.message, '12% was removed on 22 Sep 2025. 5% or 18%?');
  assert.deepEqual(labels(flow), ['5%', '18%', 'Without GST']);
  assert.deepEqual(flow.choose('__k:gst:rate:1200'), {}, 'only the offered rates can be tapped');
  assert.deepEqual(flow.submit('12'), { question: true }, 'saying 12 again asks again');
  assert.deepEqual(flow.choose('__k:gst:rate:1800'), { question: true });
  assert.equal(flow.message, 'Is GST inside ₹10,000, or added on top?');
  assert.deepEqual(flow.submit('upar se'), { preview: true });
  assert.equal(flow.preview.amountText, '₹11,800');
  assert.equal(save({ flow, store }).tax.inclusive, false);

  assert.deepEqual(flow.submit('Sharma Traders ko 5,000 udhaar 5% GST alag HSN 12345'), { question: true });
  assert.match(flow.message, /4, 6 or 8 digits/);
  assert.deepEqual(flow.submit('1006'), { preview: true });
  assert.match(flow.preview.gst, /HSN 1006/);
  flow.reset();

  assert.deepEqual(flow.submit('Sharma Traders ko 5,000 udhaar GST 5% alag IGST'), { preview: true });
  assert.equal(flow.preview.gst, '5% added · taxable ₹5,000 · IGST ₹250');
  assert.equal(flow.preview.placeOfSupply, null);
  flow.reset();

  assert.deepEqual(flow.submit('Sharma Traders ko 5,000 udhaar GST'), { question: true });
  assert.deepEqual(flow.submit('without gst'), { preview: true });
  assert.equal(flow.preview.gst, null);
  assert.equal(flow.preview.amountText, '₹5,000');
  flow.reset();

  // GST goes on the sale, not the payment that settles it.
  assert.deepEqual(flow.submit('Ramesh se 4,500 UPI pe aaye 18% GST ke saath'), { preview: true });
  assert.match(flow.preview.gst, /not the payment/);
  assert.equal(save({ flow, store }).tax, undefined);
  validateKhataState(structuredClone(store.state));
});
