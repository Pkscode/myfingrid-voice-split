import { money } from '../domain.js';
import { khataTotals, partyRows, partyLedger, khataSummary, summarySentence, remindersDue } from './summary.js';
import { ENTRY_LABELS, METHOD_LABELS } from './khata-words.js';
import { rateText } from './gst.js';

// Business screens: the Khata home (totals, Aaj Ka Hisaab, customers and vendors) and one party's ledger.
const KIND = { customer: 'Customer', vendor: 'Vendor', both: 'Customer & vendor' };
const DIRECTION = { lena: 'लेना है', dena: 'देना है', clear: 'Settled' };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const shortDate = date => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

export function dueLabel(due) {
  if (due.state === 'overdue') return `Overdue · ${plural(-due.days, 'day')}`;
  if (due.state === 'today') return 'Due today';
  if (due.state === 'soon') return `Due in ${plural(due.days, 'day')}`;
  return `Due ${shortDate(due.dueOn)}`;
}

const helpers = doc => ({
  $: id => doc.getElementById(id),
  element(tag, text, className) {
    const node = doc.createElement(tag); node.textContent = text;
    if (className) node.className = className;
    return node;
  },
});

export function renderKhataHome(doc, store, day) {
  const { $, element } = helpers(doc);
  const { state } = store, totals = khataTotals(state), rows = partyRows(state, day);
  $('khataMerchant').textContent = state.merchant.isDemo ? `${state.merchant.name} · fictional demo data` : state.merchant.name;
  $('khataReceivable').textContent = money(totals.receivable);
  $('khataPayable').textContent = money(totals.payable);
  $('khataPartyCount').textContent = plural(rows.length, 'party', 'parties');
  $('khataParties').replaceChildren(...rows.map(row => {
    const holder = element('div', '');
    holder.setAttribute('role', 'listitem');
    // The whole row opens this party's ledger.
    const item = element('button', '', 'khata-party');
    item.type = 'button'; item.dataset.party = row.id;
    item.setAttribute('aria-label', `${row.displayName}, ${DIRECTION[row.direction]} ${money(Math.abs(row.balance))}. Open ledger`);
    holder.append(item);
    const info = element('div', '', 'khata-party-info');
    info.append(element('strong', row.displayName), element('small', `${KIND[row.kind]}${row.openCount ? ` · ${row.openCount} unpaid` : ''}`));
    const chip = row.nextDue ? element('span', dueLabel(row.nextDue), `due-chip ${row.nextDue.state}`) : element('span', '');
    const balance = element('div', '', `khata-party-balance ${row.direction}`);
    balance.append(element('strong', money(Math.abs(row.balance))), element('small', DIRECTION[row.direction]));
    const initials = row.displayName.split(/\s+/u).slice(0, 2).map(word => [...word][0]).join('').toUpperCase();
    item.append(element('span', initials, 'avatar'), info, chip, balance);
    return holder;
  }));
  const today = khataSummary(state, day);
  $('khataTodaySentence').textContent = summarySentence(today);
  $('todayGiven').textContent = money(today.udhaarGiven.amount);
  $('todayReceived').textContent = money(today.received.amount);
  $('todaySettled').textContent = money(today.settled.amount);
  $('todayExpenses').textContent = money(today.expenses.amount);
  // Reminders for today (Phase 11): each row opens Collect, where the merchant sends the WhatsApp or SMS link themselves.
  const reminders = remindersDue(state, day);
  $('khataReminders').hidden = !reminders.length;
  $('khataRemindersCount').textContent = reminders.length ? plural(reminders.length, 'customer') : '';
  $('khataRemindersList').replaceChildren(...reminders.map(reminder => {
    const row = element('li', ''), item = element('button', '', 'khata-party khata-reminder');
    item.type = 'button'; item.dataset.remind = reminder.partyId;
    item.setAttribute('aria-label', `${reminder.displayName}, ${reminder.label}, ${money(reminder.amount)}. Open Collect to send a reminder`);
    const info = element('div', '', 'khata-party-info');
    info.append(element('strong', reminder.displayName), element('small', `${money(reminder.amount)} · due ${shortDate(reminder.dueOn)}`));
    item.append(info, element('span', reminder.label, `due-chip ${reminder.label.startsWith('Overdue') ? 'overdue' : 'today'}`));
    row.append(item);
    return row;
  }));
  $('khataStatus').hidden = !store.error;
  $('khataStatus').textContent = store.error ?? '';
}

const STATUS = { open: 'Unpaid', partially_settled: 'Part paid', void: 'Reversed' };
// One party's ledger, newest first: what happened, how much, what is still open, and the balance after it.
export function renderPartyLedger(doc, state, partyId) {
  const { $, element } = helpers(doc);
  const party = state.parties.find(p => p.id === partyId);
  if (!party) return false;
  $('khataLedgerKind').textContent = `${KIND[party.kind].toUpperCase()} LEDGER`;
  $('khataLedgerHeading').textContent = party.displayName;
  $('khataLedgerBalance').textContent = party.balance > 0 ? `लेना है ${money(party.balance)}` : party.balance < 0 ? `देना है ${money(-party.balance)}` : 'Hisaab clear · nothing due';
  const rows = partyLedger(state, partyId);
  $('khataLedgerRows').replaceChildren(...(rows.length ? rows.map(entry => {
    const row = element('li', '', `khata-ledger-row${entry.status === 'void' ? ' void' : ''}`);
    const what = [ENTRY_LABELS[entry.type], entry.item, entry.description, entry.method && METHOD_LABELS[entry.method], entry.tax && `GST ${rateText(entry.tax.rateBp)}`].filter(Boolean).join(' · ');
    // Money that already moved reads Received / Paid, so it is not mistaken for an open balance.
    const status = entry.type === 'payment_received' ? 'Received' : entry.type === 'payment_made' ? 'Paid' : entry.status === 'settled' ? `Settled ${shortDate(entry.settledOn)}` : STATUS[entry.status] ? `${STATUS[entry.status]}${entry.open && entry.status !== 'void' ? ` · ${money(entry.open)} open` : ''}` : '';
    const due = entry.dueOn && entry.status !== 'settled' && entry.status !== 'void' ? ` · due ${shortDate(entry.dueOn)}` : '';
    const info = element('div', '');
    info.append(element('strong', what), element('small', `${shortDate(entry.occurredOn)}${due}${status ? ` · ${status}` : ''}`));
    const amount = element('div', '', 'khata-ledger-amount');
    const after = entry.balanceAfter === null ? '' : entry.balanceAfter > 0 ? `Lena ${money(entry.balanceAfter)}` : entry.balanceAfter < 0 ? `Dena ${money(-entry.balanceAfter)}` : 'Clear';
    amount.append(element('strong', money(entry.amount)), element('small', after));
    row.append(info, amount);
    return row;
  }) : [element('li', 'No entries yet.', 'list-note')]));
  return true;
}
