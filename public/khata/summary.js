import { openAmounts, sideOf, isDebt } from './khata-domain.js';
import { addDays, dueState } from './due-dates.js';

// Numbers for the Khata home and Aaj Ka Hisaab (plan section 7.2). Every figure comes from saved entries; no AI.
const total = list => list.reduce((sum, e) => sum + e.amount, 0);
const tally = list => ({ amount: total(list), count: list.length });
function byMethod(list) {
  const out = {};
  for (const e of list) out[e.method ?? 'other'] = (out[e.method ?? 'other'] ?? 0) + e.amount;
  return out;
}

export function khataTotals(state) {
  let receivable = 0, payable = 0;
  for (const party of state.parties) {
    if (party.balance > 0) receivable += party.balance;
    else payable -= party.balance;
  }
  return { receivable, payable };
}

export function khataSummary(state, day) {
  const live = state.entries.filter(e => e.status !== 'void' && e.type !== 'reversal');
  const on = type => live.filter(e => e.type === type && e.occurredOn === day);
  const sales = on('credit_sale'), received = on('payment_received'), paid = on('payment_made'), expenses = on('expense');
  const byId = new Map(state.entries.map(e => [e.id, e]));
  // Settled today: money dated today (payments and discounts) applied to customers’ udhaar, and the udhaar entries it finished.
  const settledAmount = state.allocations.reduce((sum, a) => {
    const source = byId.get(a.paymentId);
    return source.occurredOn === day && sideOf(source) === 'receivable' ? sum + a.amount : sum;
  }, 0);
  const settledCount = state.entries.filter(e => e.type === 'credit_sale' && e.status === 'settled' && e.settledOn === day).length;
  const open = openAmounts(state), week = addDays(day, 7);
  const due = (type, test) => {
    const list = state.entries.filter(e => e.type === type && e.dueOn && (open.get(e.id) ?? 0) > 0 && test(e.dueOn));
    return { amount: list.reduce((sum, e) => sum + open.get(e.id), 0), count: list.length };
  };
  const cash = list => total(list.filter(e => e.method === 'cash'));
  return {
    day,
    udhaarGiven: tally(sales),
    received: { ...tally(received), byMethod: byMethod(received) },
    settled: { amount: settledAmount, count: settledCount },
    expenses: tally(expenses),
    paidToSuppliers: { ...tally(paid), byMethod: byMethod(paid) },
    net: total(received) - total(paid) - total(expenses),
    cashInHand: cash(received) - cash(paid) - cash(expenses),
    ...khataTotals(state),
    overdue: due('credit_sale', date => date < day),
    dueNext7: due('credit_sale', date => date >= day && date <= week),
    overduePayable: due('purchase_credit', date => date < day),
  };
}

// Khata home list: overdue first (oldest due date first), then due within a week, then the largest balances.
export function partyRows(state, day) {
  const open = openAmounts(state);
  const rows = state.parties.map(party => {
    const unpaid = state.entries.filter(e => e.partyId === party.id && isDebt(e) && (open.get(e.id) ?? 0) > 0);
    const dated = unpaid.filter(e => e.dueOn).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
    const nextDue = dated[0] ? { dueOn: dated[0].dueOn, amount: open.get(dated[0].id), ...dueState(dated[0].dueOn, day) } : null;
    const overdue = dated.filter(e => e.dueOn < day).reduce((sum, e) => sum + open.get(e.id), 0);
    const rank = overdue > 0 ? 0 : nextDue && nextDue.days <= 7 ? 1 : party.balance !== 0 ? 2 : 3;
    return {
      id: party.id, displayName: party.displayName, kind: party.kind, balance: party.balance,
      direction: party.balance > 0 ? 'lena' : party.balance < 0 ? 'dena' : 'clear',
      openCount: unpaid.length, nextDue, overdue, rank,
    };
  });
  return rows.sort((a, b) => a.rank - b.rank
    || (a.rank < 2 ? a.nextDue.dueOn.localeCompare(b.nextDue.dueOn) : 0)
    || Math.abs(b.balance) - Math.abs(a.balance)
    || a.displayName.localeCompare(b.displayName, 'en-IN'));
}
