import { money } from '../domain.js';
import { khataTotals, partyRows } from './summary.js';

// Business screens. Phase 3 draws the Khata home: Lena hai / Dena hai totals and the customer/vendor list.
const KIND = { customer: 'Customer', vendor: 'Vendor', both: 'Customer & vendor' };
const DIRECTION = { lena: 'Lena hai', dena: 'Dena hai', clear: 'Settled' };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const shortDate = date => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

export function dueLabel(due) {
  if (due.state === 'overdue') return `Overdue · ${plural(-due.days, 'day')}`;
  if (due.state === 'today') return 'Due today';
  if (due.state === 'soon') return `Due in ${plural(due.days, 'day')}`;
  return `Due ${shortDate(due.dueOn)}`;
}

export function renderKhataHome(doc, store, day) {
  const $ = id => doc.getElementById(id);
  const element = (tag, text, className) => {
    const node = doc.createElement(tag); node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const { state } = store, totals = khataTotals(state), rows = partyRows(state, day);
  $('khataMerchant').textContent = state.merchant.isDemo ? `${state.merchant.name} · fictional demo data` : state.merchant.name;
  $('khataReceivable').textContent = money(totals.receivable);
  $('khataPayable').textContent = money(totals.payable);
  $('khataPartyCount').textContent = plural(rows.length, 'party', 'parties');
  $('khataParties').replaceChildren(...rows.map(row => {
    const item = element('div', '', 'khata-party');
    item.setAttribute('role', 'listitem');
    const info = element('div', '', 'khata-party-info');
    info.append(element('strong', row.displayName), element('small', `${KIND[row.kind]}${row.openCount ? ` · ${row.openCount} unpaid` : ''}`));
    const chip = row.nextDue ? element('span', dueLabel(row.nextDue), `due-chip ${row.nextDue.state}`) : element('span', '');
    const balance = element('div', '', `khata-party-balance ${row.direction}`);
    balance.append(element('strong', money(Math.abs(row.balance))), element('small', DIRECTION[row.direction]));
    const initials = row.displayName.split(/\s+/u).slice(0, 2).map(word => [...word][0]).join('').toUpperCase();
    item.append(element('span', initials, 'avatar'), info, chip, balance);
    return item;
  }));
  $('khataStatus').hidden = !store.error;
  $('khataStatus').textContent = store.error ?? '';
}
