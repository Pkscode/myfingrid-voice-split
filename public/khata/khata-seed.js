import { today } from '../domain.js';
import { commitKhata, emptyKhata, partyVersions } from './khata-domain.js';
import { addDays } from './due-dates.js';

// A fictional demo shop. Names, amounts and dates are invented; dates are relative to the day the demo is created.
// Sharma Traders owes ₹32,000, so the plan’s first example (+₹15,000 udhaar) shows ₹47,000 after.
// Ramesh owes ₹5,200, so “Ramesh se 4,500 aaye, purana hisaab clear” asks about the ₹700 left.
// Raju Transport has nothing due, so “Transport wale ko 1,200 cash diya” is an expense.
// ABC Distributors is owed ₹30,000, enough for “Distributor ko 25,000 settle karna hai”.
export const DEMO_MERCHANT = { id: 'demo-merchant', name: 'Demo Kirana Store', isDemo: true };
const PARTIES = [
  { id: 'sharma-traders', displayName: 'Sharma Traders', kind: 'customer', aliases: ['Sharma'], roleTags: [] },
  { id: 'ramesh', displayName: 'Ramesh', kind: 'customer', aliases: [], roleTags: [] },
  { id: 'pooja-stores', displayName: 'Pooja Stores', kind: 'customer', aliases: ['Pooja'], roleTags: [] },
  { id: 'abc-distributors', displayName: 'ABC Distributors', kind: 'vendor', aliases: ['ABC'], roleTags: ['distributor'] },
  { id: 'raju-transport', displayName: 'Raju Transport', kind: 'vendor', aliases: ['Raju'], roleTags: ['transport'] },
];
// Saved payout details for the demo vendors: masked labels and mock rail tokens only, added 30 days ago so the
// 24-hour wait for new details has passed. Invented; no real account or UPI ID.
const PAYEES = [
  { id: 'payee-abc', partyId: 'abc-distributors', kind: 'bank', label: 'A/c ••4321 · DEMO0000001', ref: 'ben_mock_abc4321demo' },
  { id: 'payee-raju', partyId: 'raju-transport', kind: 'upi', label: 'ra****@okmock', ref: 'ben_mock_raju0001demo' },
];
export const demoPayees = (parties, now = new Date()) => PAYEES.filter(p => parties.some(party => party.id === p.partyId && party.kind !== 'customer'))
  .map(p => ({ ...p, addedAt: new Date(now.valueOf() - 30 * 86_400_000).toISOString(), source: 'manual' }));
// [party, type, rupees, days ago, details]; dueIn counts days from today.
const ENTRIES = [
  ['sharma-traders', 'credit_sale', 20000, 40, { dueIn: -10, item: 'maal' }],
  ['ramesh', 'credit_sale', 3000, 20, { dueIn: -7, item: 'maal' }],
  ['sharma-traders', 'credit_sale', 18000, 12, { dueIn: 3, item: 'maal' }],
  ['abc-distributors', 'purchase_credit', 40000, 10, { dueIn: 5, item: 'stock' }],
  ['raju-transport', 'purchase_credit', 1800, 9, { description: 'Delivery charges' }],
  ['raju-transport', 'payment_made', 1800, 7, { method: 'cash' }],
  ['sharma-traders', 'payment_received', 6000, 5, { method: 'upi' }],
  ['abc-distributors', 'payment_made', 10000, 4, { method: 'bank' }],
  ['ramesh', 'credit_sale', 2200, 3, { item: 'maal' }],
  ['pooja-stores', 'credit_sale', 8500, 0, { dueIn: 15, item: 'maal' }],
  ['pooja-stores', 'payment_received', 4000, 0, { method: 'upi' }],
  [null, 'expense', 120, 0, { method: 'cash', description: 'Chai-paani' }],
];

export function seedKhata(now = new Date()) {
  const day = today(now);
  let state = commitKhata(emptyKhata(DEMO_MERCHANT), { requestId: 'seed-parties', newParties: PARTIES });
  state = commitKhata(state, { requestId: 'seed-payees', payees: demoPayees(state.parties, now) });
  for (const [index, [partyId, type, rupees, ago, { dueIn, ...details }]] of ENTRIES.entries()) {
    const entry = {
      id: `seed-entry-${index + 1}`, type, partyId, amount: rupees * 100,
      occurredOn: addDays(day, -ago), createdAt: new Date(now.valueOf() - ago * 86_400_000).toISOString(), source: 'manual',
      ...(dueIn === undefined ? {} : { dueOn: addDays(day, dueIn) }), ...details,
    };
    state = commitKhata(state, { requestId: `seed-${index + 1}`, entries: [entry], expectedVersions: partyVersions(state, partyId ? [partyId] : []) });
  }
  return state;
}
