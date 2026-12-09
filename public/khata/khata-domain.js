import { MAX_AMOUNT, canonicalJson, validDate, money } from '../domain.js';
import { GST_TYPES, gstinProblem, hsnValid, rateValid, splitGst } from './gst.js';

// Business Khata ledger (plan section 5.6): pure functions over a JSON snapshot. Amounts are integer paise.
// Sign convention: a party's balance > 0 means they owe the merchant (Lena hai); < 0 means the merchant owes them (Dena hai).
// Entries are append-only. A reversal entry voids its original; history is never edited.
// Allocations record which payment or discount settled which udhaar entry. They are derived, stored, and re-checked on load.
export const KHATA_SCHEMA = 1;
export const ENTRY_TYPES = ['credit_sale', 'payment_received', 'purchase_credit', 'payment_made', 'expense', 'adjustment', 'reversal'];
export const METHODS = ['cash', 'upi', 'bank', 'cheque', 'card'];
export const SOURCES = ['voice', 'manual', 'webhook', 'simulation'];
export const PARTY_KINDS = ['customer', 'vendor', 'both'];
// Payouts (plan sections 6.5 and 8.4). Voice only queues one (pending_approval). Only the Payouts screen, after the app
// PIN, approves it; the rail then takes it to processing and on to processed (which saves a payment_made entry) or
// failed (no ledger change). A processed payout the bank reverses gets a reversal entry. Cancelling is allowed before approval.
export const PAYOUT_STATUSES = ['pending_approval', 'cancelled', 'approved', 'processing', 'processed', 'failed', 'reversed'];
export const PAYOUT_MODES = ['upi', 'imps', 'neft'];
// Saved bank or UPI details (a payee) are typed by the merchant, kept only masked with the rail's token, and wait
// 24 hours before their first payout. A payout is paid to the payee chosen at approval, never to details in a sentence.
export const PAYEE_KINDS = ['upi', 'bank'];
export const COOLOFF_HOURS = 24;
export const UPI_PAYOUT_MAX = 10_000_000; // ₹1,00,000 per UPI payout
export const IMPS_PAYOUT_MAX = 50_000_000; // ₹5,00,000 per IMPS payout; larger amounts go by NEFT
export const DAILY_PAYOUT_CAP = 20_000_000; // ₹2,00,000 approved per India day
const MOVES = { cancelled: ['pending_approval'], approved: ['pending_approval'], processing: ['approved'], processed: ['processing'], failed: ['approved', 'processing'], reversed: ['processed'] };
const APPROVAL = ['mode', 'payeeId', 'payeeLabel', 'approvedAt'];
// What each status carries beyond the queued request; [required, optional].
const PAYOUT_FIELDS = {
  pending_approval: [[], []], cancelled: [['closedAt'], []],
  approved: [APPROVAL, ['batchId']], processing: [[...APPROVAL, 'providerPayoutId'], ['batchId']],
  processed: [[...APPROVAL, 'providerPayoutId', 'utr', 'entryId', 'closedAt'], ['batchId']],
  failed: [[...APPROVAL, 'failureReason', 'closedAt'], ['batchId', 'providerPayoutId']],
  reversed: [[...APPROVAL, 'providerPayoutId', 'utr', 'entryId', 'closedAt'], ['batchId']],
};
const PAYEE_LABEL = { bank: /^A\/c ••\d{4} · [A-Z]{4}0[A-Z0-9]{6}$/u, upi: /^[A-Za-z0-9._-]{2}\*{2,6}@[A-Za-z][A-Za-z0-9]{1,63}$/u };
const PAYEE_REF = /^ben_mock_[A-Za-z0-9]{6,40}$/;
const PROVIDER_PAYOUT = /^mpo_[A-Za-z0-9:_-]{1,76}$/;
const HOUR_MS = 3_600_000;
const indiaDay = instant => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
// The way a payout of this amount can go to this payee, or null when it can't (UPI above ₹1 lakh).
export const payoutMode = (payee, amount) => payee.kind === 'upi' ? (amount <= UPI_PAYOUT_MAX ? 'upi' : null) : amount <= IMPS_PAYOUT_MAX ? 'imps' : 'neft';
// The payee a vendor is paid to: the details saved most recently.
export const payeeFor = (state, partyId) => [...(state.payees ?? [])].reverse().find(p => p.partyId === partyId) ?? null;
// Collections (plan sections 6.3 and 6.6). A payment request asks a customer to pay open udhaar through a link or QR.
// A payment event is one provider notification, kept so a repeat changes nothing and unclear money waits in an inbox.
export const EVENT_TYPES = ['payment.captured', 'link.paid', 'payment.failed', 'refund.processed'];
export const EVENT_STATUSES = ['applied', 'attached', 'duplicate', 'suggested', 'unmatched', 'ignored'];
export const PROVIDERS = ['mock'];
const REFERENCE = /^KH[A-Z0-9]{8,30}$/;
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;
const UTR = /^[A-Z0-9]{6,35}$/;
const DEBT = { receivable: 'credit_sale', payable: 'purchase_credit' };
const SIDES = { credit_sale: 'receivable', payment_received: 'receivable', purchase_credit: 'payable', payment_made: 'payable' };
const KINDS = { receivable: ['customer', 'both'], payable: ['vendor', 'both'] };
const TEXT = { description: [120, 'Description'], item: [60, 'Item'], quantity: [40, 'Quantity'], reference: [40, 'Reference'] };
const ID = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,79}$/;
const INSTANT = /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/;
const ROLE = /^[a-z][a-z-]{1,30}$/;

export class KhataError extends Error {
  constructor(code, message, info = {}) { super(message); this.code = code; Object.assign(this, info); }
}
const fail = (code, message, info) => { throw new KhataError(code, message, info); };

// Which side of the khata an entry settles or adds to. Expenses have none; a reversal takes its original's side.
export const sideOf = entry => entry.type === 'adjustment' ? entry.side : SIDES[entry.type] ?? null;
export const isDebt = entry => entry.type === 'credit_sale' || entry.type === 'purchase_credit';
const isSource = entry => entry.type === 'payment_received' || entry.type === 'payment_made' || entry.type === 'adjustment';

function cleanText(value, max, label) {
  if (value == null) return undefined;
  if (typeof value !== 'string') fail('invalid', `${label} must be text.`);
  const text = value.replace(/\s+/gu, ' ').trim();
  if (!text) return undefined;
  if (text.length > max || /\p{Cc}/u.test(text)) fail('invalid', `${label} must be 1–${max} characters.`);
  return text;
}

export function emptyKhata(merchant) {
  return { schema: KHATA_SCHEMA, revision: 0, applied: [], merchant: merchantInput(merchant), parties: [], entries: [], allocations: [], payouts: [], payees: [], paymentRequests: [], paymentEvents: [], mandates: [] };
}
function merchantInput(merchant) {
  if (!merchant || typeof merchant.id !== 'string' || !ID.test(merchant.id) || typeof merchant.isDemo !== 'boolean') fail('invalid', 'Invalid business details.');
  const name = cleanText(merchant.name, 80, 'Business name');
  if (!name) fail('invalid', 'Name the business (1–80 characters).');
  const input = { id: merchant.id, name, isDemo: merchant.isDemo };
  // GST is on only while a valid GSTIN is saved (plan section 5.5).
  if (merchant.gstin != null) {
    const problem = gstinProblem(merchant.gstin);
    if (problem) fail('gstin', problem);
    input.gstin = merchant.gstin;
  }
  return input;
}

function partyInput(party) {
  if (!party || typeof party !== 'object' || typeof party.id !== 'string' || !ID.test(party.id)) fail('invalid', 'Invalid customer or vendor identifier.');
  const displayName = cleanText(party.displayName, 80, 'Name');
  if (!displayName) fail('invalid', 'Name the customer or vendor (1–80 characters).');
  if (!PARTY_KINDS.includes(party.kind)) fail('invalid', 'Choose customer, vendor or both.');
  const aliases = party.aliases ?? [], roleTags = party.roleTags ?? [];
  if (!Array.isArray(aliases) || aliases.length > 10 || !Array.isArray(roleTags) || roleTags.length > 5) fail('invalid', 'Too many aliases or role tags.');
  const names = aliases.map(alias => cleanText(alias, 80, 'Alias'));
  const lower = [displayName, ...names].map(name => name?.toLocaleLowerCase('en-IN'));
  if (names.some(name => !name) || new Set(lower).size !== lower.length) fail('invalid', 'Aliases must be different from each other and from the name.');
  if (!roleTags.every(tag => typeof tag === 'string' && ROLE.test(tag)) || new Set(roleTags).size !== roleTags.length) fail('invalid', 'Role tags are short lowercase words, such as transport.');
  return { id: party.id, displayName, kind: party.kind, aliases: names, roleTags: [...roleTags] };
}

// Only the fields a person or webhook supplies. Effect, balance, status and settlement date are always recalculated.
function entryInput(draft) {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) fail('invalid', 'Invalid khata entry.');
  const { id, type, amount, occurredOn, createdAt, source } = draft;
  if (typeof id !== 'string' || !ID.test(id)) fail('invalid', 'Invalid entry identifier.');
  if (!ENTRY_TYPES.includes(type)) fail('invalid', 'Unknown entry type.');
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_AMOUNT) fail('amount', 'Enter an amount from ₹0.01 to ₹1,00,00,000.');
  if (!validDate(occurredOn)) fail('invalid', 'Choose a valid date from 2000–2099.');
  if (typeof createdAt !== 'string' || !INSTANT.test(createdAt) || !Number.isFinite(Date.parse(createdAt))) fail('invalid', 'Invalid entry time.');
  if (!SOURCES.includes(source)) fail('invalid', 'Invalid entry source.');
  const partyId = draft.partyId ?? null;
  if (partyId !== null && (typeof partyId !== 'string' || !ID.test(partyId))) fail('party', 'Choose a saved customer or vendor.');
  const input = { id, type, partyId, amount, occurredOn, createdAt, source };
  const paymentLike = type === 'payment_received' || type === 'payment_made';
  if (draft.method != null) {
    if (!METHODS.includes(draft.method) || !(paymentLike || type === 'expense')) fail('invalid', 'A payment method applies only to payments and expenses.');
    input.method = draft.method;
  }
  if (draft.dueOn != null) {
    if (!isDebt(input)) fail('due', 'Only udhaar entries have a due date.');
    if (!validDate(draft.dueOn) || draft.dueOn < occurredOn) fail('due', 'The due date must be on or after the entry date.');
    input.dueOn = draft.dueOn;
  }
  for (const [key, [max, label]] of Object.entries(TEXT)) {
    const text = cleanText(draft[key], max, label);
    if (text !== undefined) input[key] = text;
  }
  if (draft.utr != null) {
    if (!paymentLike || typeof draft.utr !== 'string' || !/^[A-Z0-9]{6,35}$/.test(draft.utr)) fail('invalid', 'A UTR is 6–35 capital letters or digits, on a payment.');
    input.utr = draft.utr;
  }
  if (type === 'adjustment') {
    if (draft.side !== 'receivable' && draft.side !== 'payable') fail('invalid', 'Say whether the discount is on money owed to you or by you.');
    input.side = draft.side;
  } else if (draft.side != null) fail('invalid', 'Only a discount or write-off has a side.');
  if (type === 'reversal') {
    if (typeof draft.reversesId !== 'string' || !ID.test(draft.reversesId)) fail('reversal', 'Choose an entry to reverse.');
    input.reversesId = draft.reversesId;
  } else if (draft.reversesId != null) fail('invalid', 'Only a reversal names an entry to reverse.');
  if (draft.targets != null) {
    const t = draft.targets;
    if (!paymentLike || !Array.isArray(t) || !t.length || t.length > 20 || new Set(t).size !== t.length || !t.every(x => typeof x === 'string' && ID.test(x))) fail('targets', 'A payment can name 1–20 udhaar entries to settle.');
    input.targets = [...t];
  }
  if (draft.tax != null) input.tax = taxInput(draft.tax, input);
  return input;
}
// GST on a sale, purchase or expense: a rate valid on the entry's date, split exactly as gst.js splits it, adding
// back to the entry amount. An exclusive entry's amount is its taxable value plus the tax.
const TAX_KEYS = ['cgst', 'hsn', 'igst', 'inclusive', 'rateBp', 'sgst', 'taxable', 'treatment'];
function taxInput(tax, entry) {
  if (!GST_TYPES.includes(entry.type)) fail('gst', 'GST is recorded on sales, purchases and expenses, not on payments.');
  if (typeof tax !== 'object' || Array.isArray(tax) || Object.keys(tax).some(key => !TAX_KEYS.includes(key))) fail('gst', 'Invalid GST details.');
  const { rateBp, inclusive, taxable, cgst, sgst, igst, treatment, hsn } = tax;
  if (!Number.isSafeInteger(rateBp) || !rateValid(rateBp, entry.occurredOn)) fail('gst-rate', 'This GST rate does not apply on the entry’s date.');
  if (typeof inclusive !== 'boolean' || !['intra_state', 'inter_state'].includes(treatment) || !Number.isSafeInteger(taxable) || taxable < 0) fail('gst', 'Invalid GST details.');
  if (hsn !== undefined && !hsnValid(hsn)) fail('gst', 'An HSN code has 4, 6 or 8 digits.');
  const split = splitGst({ amount: inclusive ? entry.amount : taxable, rateBp, inclusive, interState: treatment === 'inter_state' });
  if (split.total !== entry.amount || split.taxable !== taxable || split.cgst !== cgst || split.sgst !== sgst || split.igst !== igst) fail('gst', 'GST must add back to the entry amount.');
  return { rateBp, inclusive, taxable, cgst, sgst, igst, treatment, ...(hsn === undefined ? {} : { hsn }) };
}

function payoutInput(payout) {
  if (!payout || typeof payout !== 'object' || typeof payout.id !== 'string' || !ID.test(payout.id)) fail('invalid', 'Invalid payout identifier.');
  if (typeof payout.partyId !== 'string' || !ID.test(payout.partyId)) fail('party', 'Choose a saved vendor.');
  if (!Number.isSafeInteger(payout.amount) || payout.amount < 1 || payout.amount > MAX_AMOUNT) fail('amount', 'Enter an amount from ₹0.01 to ₹1,00,00,000.');
  if (!validDate(payout.requestedOn)) fail('invalid', 'Choose a valid date from 2000–2099.');
  if (typeof payout.createdAt !== 'string' || !INSTANT.test(payout.createdAt) || !Number.isFinite(Date.parse(payout.createdAt))) fail('invalid', 'Invalid payout time.');
  if (!SOURCES.includes(payout.source)) fail('invalid', 'Invalid payout source.');
  const { id, partyId, amount, requestedOn, createdAt, source } = payout;
  return { id, partyId, amount, requestedOn, createdAt, source };
}
const instant = value => typeof value === 'string' && INSTANT.test(value) && Number.isFinite(Date.parse(value));
const PAYOUT_CHECKS = {
  mode: v => PAYOUT_MODES.includes(v), payeeId: v => typeof v === 'string' && ID.test(v), approvedAt: instant, closedAt: instant, batchId: v => typeof v === 'string' && ID.test(v),
  payeeLabel: v => typeof v === 'string' && (PAYEE_LABEL.bank.test(v) || PAYEE_LABEL.upi.test(v)), providerPayoutId: v => typeof v === 'string' && PROVIDER_PAYOUT.test(v),
  utr: v => typeof v === 'string' && UTR.test(v), entryId: v => typeof v === 'string' && ID.test(v),
  failureReason: v => typeof v === 'string' && v.length >= 1 && v.length <= 120 && !/\p{Cc}/u.test(v),
};
// A payout as stored: the queued request, its status, and exactly the fields that status carries.
function payoutRecord(payout, status) {
  if (!PAYOUT_STATUSES.includes(status)) fail('format', 'Invalid payout status.');
  const [required, optional] = PAYOUT_FIELDS[status], record = { ...payoutInput(payout), status };
  const extra = Object.keys(payout).filter(key => !(key in record));
  if (extra.some(key => !required.includes(key) && !optional.includes(key)) || required.some(key => payout[key] === undefined)) fail('invalid', 'Invalid payout details.');
  for (const key of [...required, ...optional]) {
    if (payout[key] === undefined) continue;
    if (!PAYOUT_CHECKS[key](payout[key])) fail('invalid', 'Invalid payout details.');
    record[key] = payout[key];
  }
  return record;
}
// Bank or UPI details are never part of a payout request; they come from the saved payee when it is approved.
function addPayout(L, payout, status = 'pending_approval') {
  const record = payoutRecord(payout, status);
  if (L.payouts.some(p => p.id === record.id) || L.at.has(record.id)) fail('invalid', 'This payout identifier already exists.');
  const party = L.parties.get(record.partyId);
  if (!party) fail('party', 'Choose a saved vendor.');
  if (!KINDS.payable.includes(party.kind)) fail('party', 'Payouts go to vendors.');
  L.payouts.push(record);
  return record;
}
// What must hold for a payout in its status: the payee it was approved for, and the entry its money became.
function checkPayout(L, p) {
  if (p.approvedAt) {
    const payee = L.payees.find(x => x.id === p.payeeId);
    if (!payee || payee.partyId !== p.partyId || payee.label !== p.payeeLabel) fail('invalid', 'A payout is paid only to its vendor’s saved details.');
    if (Date.parse(p.approvedAt) - Date.parse(payee.addedAt) < COOLOFF_HOURS * HOUR_MS) fail('cooloff', 'New bank details wait 24 hours before the first payout.');
    if (payoutMode(payee, p.amount) !== p.mode) fail('invalid', 'This payout amount cannot go by that method.');
  }
  if (p.entryId) {
    const entry = entryOf(L, p.entryId);
    if (!entry || entry.type !== 'payment_made' || entry.partyId !== p.partyId || entry.amount !== p.amount || entry.utr !== p.utr || (entry.status === 'void') !== (p.status === 'reversed')) fail('invalid', 'A paid payout must point to its own payment entry.');
  }
}
// One step of a payout's life (section 8.4). Statuses never go backwards, and approval is checked against today's cap.
function updatePayout(L, update) {
  const index = L.payouts.findIndex(p => p.id === update?.payoutId);
  if (index < 0) fail('invalid', 'Choose a queued payout.');
  const current = L.payouts[index];
  if (!MOVES[update.status]?.includes(current.status)) fail('payout-state', current.status === 'pending_approval' ? 'This payout has not been approved yet.' : `This payout is already ${current.status.replace('_', ' ')}.`);
  const { payoutId, status, ...fields } = update;
  const record = payoutRecord({ ...current, ...fields }, status);
  if (status === 'processed' && L.payouts.some(p => p.entryId === record.entryId)) fail('invalid', 'This payment entry already belongs to a payout.');
  L.payouts[index] = record;
  if (status === 'approved') {
    const payee = L.payees.find(x => x.id === record.payeeId);
    if (payee && L.payees.some(x => x.partyId === payee.partyId && L.payees.indexOf(x) > L.payees.indexOf(payee))) fail('invalid', 'These bank details were replaced. Review the payout again.');
    const day = indiaDay(record.approvedAt);
    const used = L.payouts.reduce((sum, p) => p.approvedAt && p.status !== 'failed' && indiaDay(p.approvedAt) === day ? sum + p.amount : sum, 0);
    if (used > DAILY_PAYOUT_CAP) fail('cap', `Payouts approved today would pass the daily limit of ${money(DAILY_PAYOUT_CAP)}.`);
  }
  checkPayout(L, record);
  return record;
}
function payeeInput(payee) {
  const { id, partyId, kind, label, ref, addedAt, source } = payee ?? {};
  if (typeof id !== 'string' || !ID.test(id) || typeof partyId !== 'string' || !ID.test(partyId) || !PAYEE_KINDS.includes(kind) || typeof label !== 'string' || !PAYEE_LABEL[kind].test(label)
    || typeof ref !== 'string' || !PAYEE_REF.test(ref) || !instant(addedAt)) fail('invalid', 'Invalid bank or UPI details.');
  // Only typed details: voice, webhooks and simulations can never add or change where money goes.
  if (source !== 'manual') fail('payee-source', 'Bank and UPI details can only be typed by you on the Payouts screen.');
  return { id, partyId, kind, label, ref, addedAt, source };
}
function addPayee(L, payee) {
  const input = payeeInput(payee);
  if (L.payees.some(p => p.id === input.id || p.ref === input.ref)) fail('invalid', 'These bank details are already saved.');
  const party = L.parties.get(input.partyId);
  if (!party || !KINDS.payable.includes(party.kind)) fail('party', 'Bank and UPI details are for vendors.');
  L.payees.push(input);
  return input;
}

// ---- UPI AutoPay mandates (plan sections 6.4 and 8.5; Phase 11 stretch, mocked). The customer approves a mandate once
// with their UPI PIN (simulated). Each debit gets a pre-debit notice and runs no sooner than 24 hours later, on the
// mandate's day of the month. A debit above the no-PIN limit (₹15,000; ₹1,00,000 only for mutual funds, insurance and
// credit-card bills) is never run: a pay link goes out instead. A debit's money becomes a payment_received entry only
// on the bank's (simulated) success notice. shortcut: a failed debit is not retried within its month (a retry would need
// its own 24-hour notice); the next month's notice is the next try. Real retry rules come from the provider.
export const MANDATE_STATUSES = ['created', 'authorized', 'paused', 'revoked', 'expired'];
export const MANDATE_CATEGORIES = ['general', 'mutual_fund', 'insurance', 'credit_card'];
export const AFA_FREE_MAX = 1_500_000; // ₹15,000
export const afaLimit = category => category === 'general' ? AFA_FREE_MAX : 10_000_000; // ₹1,00,000 for the three special categories
export const NOTICE_HOURS = 24;
const MANDATE_MOVES = { authorized: ['created', 'paused'], paused: ['authorized'], revoked: ['created', 'authorized', 'paused'], expired: ['authorized', 'paused'] };
const MANDATE_FIELDS = { created: [[], []], authorized: [['authorizedAt'], []], paused: [['authorizedAt'], []], revoked: [['closedAt'], ['authorizedAt']], expired: [['authorizedAt', 'closedAt'], []] };
const DEBIT_FIELDS = { notified: [], link: ['requestId'], success: ['entryId', 'utr', 'closedAt'], failed: ['closedAt'], withdrawn: ['closedAt'] };
const MANDATE_REF = /^MD[A-Z0-9]{10}$/u;
function mandateInput(m) {
  const { id, partyId, reference, amount, dayOfMonth, category, startsOn, endsOn, createdAt, source } = m ?? {};
  if (typeof id !== 'string' || !ID.test(id) || typeof partyId !== 'string' || !ID.test(partyId) || typeof reference !== 'string' || !MANDATE_REF.test(reference)) fail('invalid', 'Invalid AutoPay details.');
  if (!Number.isSafeInteger(amount) || amount < 100 || amount > MAX_AMOUNT) fail('amount', 'Enter an AutoPay amount from ₹1.');
  if (!Number.isSafeInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 28) fail('invalid', 'Choose a debit day from 1 to 28.');
  if (!MANDATE_CATEGORIES.includes(category) || !validDate(startsOn) || !validDate(endsOn) || endsOn < startsOn || !instant(createdAt) || source !== 'manual') fail('invalid', 'Invalid AutoPay details.');
  return { id, partyId, reference, amount, dayOfMonth, category, startsOn, endsOn, createdAt, source };
}
function debitRecord(mandate, debit) {
  const { id, dueOn, amount, notifiedAt, status } = debit ?? {};
  if (typeof id !== 'string' || !ID.test(id) || !validDate(dueOn) || amount !== mandate.amount || !instant(notifiedAt) || notifiedAt < mandate.createdAt || !(status in DEBIT_FIELDS)) fail('invalid', 'Invalid AutoPay debit.');
  const extra = Object.keys(debit).filter(key => !['id', 'dueOn', 'amount', 'notifiedAt', 'status'].includes(key));
  if (canonicalJson(extra.sort()) !== canonicalJson([...DEBIT_FIELDS[status]].sort())) fail('invalid', 'Invalid AutoPay debit.');
  // On the mandate's day, inside its dates, and at least a day after the notice was sent (India dates).
  if (Number(dueOn.slice(8)) !== mandate.dayOfMonth || dueOn < mandate.startsOn || dueOn > mandate.endsOn || dueOn <= indiaDay(notifiedAt)) fail('invalid', 'An AutoPay debit needs a notice at least a day before, on the mandate’s day.');
  if ((status === 'link') !== (amount > afaLimit(mandate.category))) fail('afa', 'A debit above the no-PIN limit needs the customer’s UPI PIN, so it goes out as a pay link.');
  if (status === 'withdrawn' && (!instant(debit.closedAt) || debit.closedAt < notifiedAt)) fail('invalid', 'Invalid AutoPay debit.');
  if (status === 'success' || status === 'failed') {
    if (!instant(debit.closedAt) || Date.parse(debit.closedAt) - Date.parse(notifiedAt) < NOTICE_HOURS * HOUR_MS || indiaDay(debit.closedAt) < dueOn) fail('notice', 'A debit runs only on its day and at least 24 hours after its notice.');
  }
  return { ...debit };
}
function mandateRecord(m, status) {
  if (!MANDATE_STATUSES.includes(status)) fail('format', 'Invalid AutoPay status.');
  const record = { ...mandateInput(m), status }, [required, optional] = MANDATE_FIELDS[status];
  const extra = Object.keys(m).filter(key => !(key in record) && key !== 'debits');
  if (extra.some(key => !required.includes(key) && !optional.includes(key)) || required.some(key => m[key] === undefined) || extra.some(key => !instant(m[key]))) fail('invalid', 'Invalid AutoPay details.');
  for (const key of extra) record[key] = m[key];
  if (!Array.isArray(m.debits) || m.debits.length > 120) fail('invalid', 'Invalid AutoPay debits.');
  record.debits = m.debits.map(d => debitRecord(record, d));
  return record;
}
// What each debit must point at: its pay link, or the payment entry its money became. One open notice at a time, and
// one debit per date (a withdrawn notice can be sent again after the AutoPay resumes).
function checkMandate(L, m) {
  const party = L.parties.get(m.partyId);
  if (!party || !KINDS.receivable.includes(party.kind)) fail('party', 'AutoPay is for customers.');
  const ids = new Set(), paid = new Set();
  m.debits.forEach((d, i) => {
    if (ids.has(d.id)) fail('invalid', 'Duplicate AutoPay debit.');
    ids.add(d.id);
    if (m.debits.slice(0, i).some(x => x.dueOn === d.dueOn && x.status !== 'withdrawn')) fail('invalid', 'This date already has an AutoPay debit.');
    if (d.status === 'link' && !L.requests.some(r => r.id === d.requestId && r.partyId === m.partyId)) fail('invalid', 'This AutoPay debit’s pay link is missing.');
    if (d.status === 'success') {
      const entry = entryOf(L, d.entryId);
      // One payment entry is one debit's money: two debits can never point at the same entry.
      if (paid.has(d.entryId)) fail('invalid', 'An AutoPay debit must match its own payment entry.');
      paid.add(d.entryId);
      if (!entry || entry.type !== 'payment_received' || entry.partyId !== m.partyId || entry.amount !== d.amount || entry.utr !== d.utr || entry.reference !== m.reference) fail('invalid', 'An AutoPay debit must match its payment entry.');
    }
  });
  if (m.debits.filter(d => d.status === 'notified').length > 1) fail('invalid', 'Only one AutoPay notice can be open at a time.');
}
function addMandate(L, m, status = 'created') {
  const record = mandateRecord(m, status);
  if (L.mandates.some(x => x.id === record.id || x.reference === record.reference)) fail('invalid', 'This AutoPay already exists.');
  if (status === 'created' && record.debits.length) fail('invalid', 'A new AutoPay has no debits yet.');
  checkMandate(L, record);
  L.mandates.push(record);
}
// A status move ({mandateId, status, authorizedAt | closedAt}), a new notice ({mandateId, debit}) or a debit result
// ({mandateId, debitId, status, …}). Status never goes backwards; debits run only while the mandate is authorized.
function updateMandate(L, update) {
  const index = L.mandates.findIndex(m => m.id === update?.mandateId);
  if (index < 0) fail('invalid', 'Choose a saved AutoPay.');
  const current = L.mandates[index];
  let next;
  if (update.debit) {
    if (current.status !== 'authorized') fail('mandate-state', 'Debits need an approved, active AutoPay.');
    next = { ...current, debits: [...current.debits, update.debit] };
    if (update.debit.status !== 'notified' && update.debit.status !== 'link') fail('invalid', 'A new debit starts with its notice.');
  } else if (update.debitId) {
    const at = current.debits.findIndex(d => d.id === update.debitId), { mandateId, debitId, ...fields } = update;
    if (at < 0 || current.debits[at].status !== 'notified' || !['success', 'failed'].includes(fields.status)) fail('invalid', 'This debit was already handled.');
    if (current.status !== 'authorized') fail('mandate-state', 'This AutoPay is not active, so the debit can’t run.');
    next = { ...current, debits: current.debits.map((d, i) => i === at ? { ...d, ...fields } : d) };
  } else {
    if (!MANDATE_MOVES[update.status]?.includes(current.status)) fail('mandate-state', `This AutoPay is already ${current.status}.`);
    const { mandateId, status, at, ...fields } = update;
    if (!instant(at)) fail('invalid', 'Invalid AutoPay change time.');
    // Pausing, cancelling or ending withdraws a debit that was noticed but not run; the notice stays on record.
    next = { ...current, ...fields, status, debits: current.debits.map(d => d.status === 'notified' && status !== 'authorized' ? { ...d, status: 'withdrawn', closedAt: at } : d) };
  }
  const record = mandateRecord(next, next.status);
  L.mandates[index] = record;
  checkMandate(L, record);
}

// ---- Working ledger: a mutable copy used while applying entries in order.
function working(parties, entries = [], allocations = [], payouts = [], requests = [], events = [], payees = [], mandates = []) {
  const L = { parties: new Map(parties.map(p => [p.id, { ...p, aliases: [...p.aliases], roleTags: [...p.roleTags] }])), entries: [], at: new Map(), allocations: allocations.map(a => ({ ...a })), payouts: payouts.map(p => ({ ...p })),
    requests: requests.map(r => ({ ...r, entryIds: [...r.entryIds] })), events: events.map(e => ({ ...e })), payees: payees.map(p => ({ ...p })),
    mandates: mandates.map(m => ({ ...m, debits: m.debits.map(d => ({ ...d })) })) };
  for (const e of entries) { L.at.set(e.id, L.entries.length); L.entries.push({ ...e, ...(e.targets ? { targets: [...e.targets] } : {}) }); }
  return L;
}
const entryOf = (L, id) => L.at.has(id) ? L.entries[L.at.get(id)] : undefined;
const allocated = (L, key, id) => L.allocations.reduce((sum, a) => a[key] === id ? sum + a.amount : sum, 0);
const openOf = (L, debt) => debt.status === 'void' ? 0 : debt.amount - allocated(L, 'targetId', debt.id);
const unappliedOf = (L, source) => source.status === 'void' ? 0 : source.amount - allocated(L, 'paymentId', source.id);
function allocate(L, paymentId, targetId, amount) {
  const found = L.allocations.find(a => a.paymentId === paymentId && a.targetId === targetId);
  if (found) found.amount += amount; else L.allocations.push({ paymentId, targetId, amount });
}
// Udhaar is settled oldest due date first. Udhaar with no due date is due from the day it was given; ties go to the older entry.
const dueKey = debt => debt.dueOn ?? debt.occurredOn;
const byPriority = L => (a, b) => dueKey(a).localeCompare(dueKey(b)) || a.occurredOn.localeCompare(b.occurredOn) || L.at.get(a.id) - L.at.get(b.id);

// Applies unapplied payments and discounts (oldest first) to open udhaar on one side of one party.
// Afterwards a side never has both open udhaar and unapplied money; leftover money is an advance for later udhaar.
function settle(L, partyId, side) {
  const mine = L.entries.filter(e => e.partyId === partyId && e.status !== 'void');
  const debts = mine.filter(e => e.type === DEBT[side]).sort(byPriority(L));
  let d = 0;
  for (const source of mine.filter(e => isSource(e) && sideOf(e) === side)) {
    let left = unappliedOf(L, source);
    while (left > 0 && d < debts.length) {
      const take = Math.min(left, openOf(L, debts[d]));
      if (take === 0) { d++; continue; }
      allocate(L, source.id, debts[d].id, take);
      left -= take;
    }
    if (d >= debts.length) break;
  }
}
function restatus(L, partyId, side, on) {
  for (const debt of L.entries) {
    if (debt.partyId !== partyId || debt.type !== DEBT[side] || debt.status === 'void') continue;
    const paid = allocated(L, 'targetId', debt.id);
    const status = paid === 0 ? 'open' : paid < debt.amount ? 'partially_settled' : 'settled';
    if (status !== 'settled') delete debt.settledOn;
    else if (debt.status !== 'settled') debt.settledOn = on > debt.occurredOn ? on : debt.occurredOn;
    debt.status = status;
  }
}
function outstandingIn(L, partyId, side) {
  return L.entries.reduce((sum, e) => e.partyId === partyId && e.type === DEBT[side] ? sum + openOf(L, e) : sum, 0);
}

function applyEntry(L, draft) {
  const input = entryInput(draft);
  if (L.at.has(input.id)) fail('invalid', 'This entry identifier already exists.');
  const party = input.partyId === null ? null : L.parties.get(input.partyId);
  if (input.partyId !== null && !party) fail('party', 'Choose a saved customer or vendor.');
  if (input.utr && L.entries.some(e => e.utr === input.utr)) fail('duplicate-utr', 'This UTR is already recorded.');
  let side = sideOf(input), original = null, effect;
  switch (input.type) {
    case 'credit_sale': case 'payment_made': effect = input.amount; break;
    case 'payment_received': case 'purchase_credit': effect = -input.amount; break;
    case 'expense': effect = 0; break;
    case 'adjustment': effect = input.side === 'receivable' ? -input.amount : input.amount; break;
    case 'reversal':
      original = entryOf(L, input.reversesId);
      if (!original) fail('reversal', 'Choose an entry to reverse.');
      if (original.type === 'reversal') fail('reversal', 'A reversal cannot be reversed. Record a new entry instead.');
      if (original.status === 'void') fail('reversal', 'This entry is already reversed.');
      if (original.partyId !== input.partyId || original.amount !== input.amount) fail('reversal', 'A reversal must match the original entry’s party and amount.');
      if (isDebt(original) && L.allocations.some(a => a.targetId === original.id && entryOf(L, a.paymentId).type === 'adjustment')) fail('reversal', 'Reverse the discount on this entry first.');
      effect = -original.effect; side = sideOf(original);
      break;
  }
  if (input.type !== 'reversal') {
    if (!party && input.type !== 'expense') fail('party', 'Choose a customer or vendor.');
    const kinds = input.type === 'expense' ? KINDS.payable : KINDS[side];
    if (party && !kinds.includes(party.kind)) fail('party', side === 'receivable' ? 'Udhaar and payments from a party need a customer.' : 'Purchases, payments and expenses need a vendor.');
  }
  if (input.type === 'adjustment') {
    const owed = outstandingIn(L, party.id, side);
    if (input.amount > owed) fail('adjustment-over', owed ? `A discount can be at most the ${money(owed)} still due.` : 'Nothing is due, so there is nothing to discount.', { owed });
  }
  if (input.targets) for (const id of input.targets) {
    const target = entryOf(L, id);
    if (!target || target.partyId !== input.partyId || target.type !== DEBT[side] || target.status === 'void') fail('targets', 'A payment can only settle this party’s own udhaar.');
  }
  let balanceAfter = null;
  if (party) {
    const next = party.balance + effect;
    if (!Number.isSafeInteger(next)) fail('limit', 'Balance exceeds the safe money limit. Export your data for recovery.');
    party.balance = balanceAfter = next;
  }
  const entry = { ...input, effect, balanceAfter, status: isDebt(input) ? 'open' : 'posted' };
  L.at.set(entry.id, L.entries.length);
  L.entries.push(entry);
  if (original) {
    original.status = 'void';
    delete original.settledOn;
    L.allocations = L.allocations.filter(a => a.paymentId !== original.id && a.targetId !== original.id);
  } else if (input.targets) {
    // Money tied to particular udhaar (a payment request) settles those first, then the usual order.
    let left = input.amount;
    for (const target of input.targets.map(id => entryOf(L, id)).sort(byPriority(L))) {
      const take = Math.min(left, openOf(L, target));
      if (take > 0) { allocate(L, entry.id, target.id, take); left -= take; }
    }
  }
  if (side && entry.partyId !== null) { settle(L, entry.partyId, side); restatus(L, entry.partyId, side, entry.occurredOn); }
  return entry;
}

// A payment request names the customer's udhaar it collects; the link token and KH reference are unique.
function requestInput(request) {
  if (!request || typeof request !== 'object' || typeof request.id !== 'string' || !ID.test(request.id)) fail('invalid', 'Invalid payment request.');
  const { id, partyId, amount, referenceId, entryIds, token, createdAt, expiresOn, source } = request;
  if (typeof partyId !== 'string' || !ID.test(partyId)) fail('party', 'Choose a saved customer.');
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_AMOUNT) fail('amount', 'Enter an amount from ₹0.01 to ₹1,00,00,000.');
  if (typeof referenceId !== 'string' || !REFERENCE.test(referenceId) || typeof token !== 'string' || !TOKEN.test(token)) fail('invalid', 'Invalid payment reference.');
  if (!Array.isArray(entryIds) || !entryIds.length || entryIds.length > 20 || new Set(entryIds).size !== entryIds.length || !entryIds.every(x => typeof x === 'string' && ID.test(x))) fail('targets', 'A payment request covers 1–20 udhaar entries.');
  if (typeof createdAt !== 'string' || !INSTANT.test(createdAt) || !Number.isFinite(Date.parse(createdAt)) || !validDate(expiresOn) || expiresOn < createdAt.slice(0, 10)) fail('invalid', 'Invalid payment request dates.');
  if (!SOURCES.includes(source)) fail('invalid', 'Invalid payment request source.');
  return { id, partyId, amount, referenceId, entryIds: [...entryIds], token, createdAt, expiresOn, source };
}
function addRequest(L, request) {
  const input = requestInput(request);
  if (L.requests.some(r => r.id === input.id || r.referenceId === input.referenceId || r.token === input.token)) fail('invalid', 'This payment request already exists.');
  const party = L.parties.get(input.partyId);
  if (!party || !KINDS.receivable.includes(party.kind)) fail('party', 'Payment links are for customers.');
  for (const id of input.entryIds) {
    const debt = entryOf(L, id);
    if (!debt || debt.type !== 'credit_sale' || debt.partyId !== input.partyId) fail('targets', 'A payment link can only collect this customer’s own udhaar.');
  }
  L.requests.push(input);
  return input;
}
// A provider event, as received, with what the app did about it. Only the status, entry and party may change later.
function eventInput(event) {
  if (!event || typeof event !== 'object') fail('invalid', 'Invalid payment event.');
  const { eventId, provider, type, referenceId, utr, amount, payerVpaMasked, occurredAt, receivedAt, status, tier, entryId, partyId } = event;
  if (typeof eventId !== 'string' || !ID.test(eventId) || !PROVIDERS.includes(provider) || !EVENT_TYPES.includes(type) || !EVENT_STATUSES.includes(status)
    || !(referenceId === null || (typeof referenceId === 'string' && REFERENCE.test(referenceId))) || !(utr === null || (typeof utr === 'string' && UTR.test(utr)))
    || !Number.isSafeInteger(amount) || amount < 1 || amount > MAX_AMOUNT || !(payerVpaMasked === null || (typeof payerVpaMasked === 'string' && payerVpaMasked.length <= 60 && !/\p{Cc}/u.test(payerVpaMasked)))
    || !instant(occurredAt) || !instant(receivedAt) || !(tier === null || /^T[1-5]$/.test(tier))
    || !(entryId === null || (typeof entryId === 'string' && ID.test(entryId))) || !(partyId === null || (typeof partyId === 'string' && ID.test(partyId)))) fail('invalid', 'Invalid payment event.');
  return { eventId, provider, type, referenceId, utr, amount, payerVpaMasked, occurredAt, receivedAt, status, tier, entryId, partyId };
}
// Applied money must be a matching payment with the same UTR; attached money is a spoken payment of the same amount.
function checkEvent(L, event) {
  const entry = event.entryId === null ? null : entryOf(L, event.entryId);
  if (event.status === 'applied' || event.status === 'attached') {
    const reversing = event.type === 'payment.failed' || event.type === 'refund.processed';
    if (!entry || entry.type !== (reversing ? 'reversal' : 'payment_received') || (!reversing && entry.amount !== event.amount)) fail('invalid', 'A payment event must point to its payment entry.');
    if (event.status === 'applied' && !reversing && (entry.utr ?? null) !== event.utr) fail('invalid', 'An applied payment must carry its UTR.');
    if (event.status === 'attached' && (entry.utr || L.events.some(e => e !== event && e.status === 'attached' && e.entryId === entry.id))) fail('invalid', 'A spoken payment can be matched to one event only.');
  } else if (entry) fail('invalid', 'Only applied payment events point to an entry.');
  if (event.status === 'suggested' && !L.parties.has(event.partyId)) fail('invalid', 'A suggested payment needs a customer.');
}
function addEvent(L, event) {
  const input = eventInput(event);
  if (L.events.some(e => e.eventId === input.eventId)) fail('duplicate-event', 'This payment event was already received.');
  L.events.push(input);
  checkEvent(L, input);
  return input;
}
// The merchant accepts or assigns a suggested or unmatched payment, or ignores it.
function updateEvent(L, update) {
  const event = L.events.find(e => e.eventId === update?.eventId);
  if (!event || !['suggested', 'unmatched'].includes(event.status) || !['applied', 'ignored'].includes(update.status)) fail('invalid', 'This payment was already handled.');
  Object.assign(event, { status: update.status, entryId: update.status === 'applied' ? update.entryId ?? null : null, partyId: update.status === 'applied' ? entryOf(L, update.entryId)?.partyId ?? null : event.partyId });
  checkEvent(L, event);
  return event;
}

function addParty(L, input, version = 1) {
  if (L.parties.has(input.id)) fail('invalid', 'This customer or vendor identifier already exists.');
  const name = input.displayName.toLocaleLowerCase('en-IN');
  for (const p of L.parties.values()) if (p.displayName.toLocaleLowerCase('en-IN') === name) fail('party-exists', `${input.displayName} is already in your khata.`);
  L.parties.set(input.id, { ...input, balance: 0, version });
}

// One save: an optional GSTIN change, 0–5 new customers/vendors, then up to 5 entries, payouts, payees, payment
// requests, events, event updates and payout updates, applied atomically in that order.
function run(state, request, checkVersions) {
  if (!request || typeof request.requestId !== 'string' || !ID.test(request.requestId)) fail('expired', 'This preview expired. Please start again.');
  const drafts = request.entries ?? [], newParties = request.newParties ?? [], payouts = request.payouts ?? [];
  const asks = request.paymentRequests ?? [], events = request.events ?? [], updates = request.eventUpdates ?? [];
  const payees = request.payees ?? [], moves = request.payoutUpdates ?? [];
  const mandates = request.mandates ?? [], mandateUpdates = request.mandateUpdates ?? [];
  const lists = [drafts, newParties, payouts, asks, events, updates, payees, moves, mandates, mandateUpdates];
  if (!lists.every(list => Array.isArray(list) && list.length <= 5) || (lists.every(list => !list.length) && request.merchant === undefined)) fail('invalid', 'A khata save has 1–5 entries.');
  if (!Number.isSafeInteger(state.revision + 1)) fail('limit', 'Khata revision limit reached. Export your data.');
  const L = working(state.parties, state.entries, state.allocations, state.payouts, state.paymentRequests ?? [], state.paymentEvents ?? [], state.payees ?? [], state.mandates ?? []);
  // Turning GST on saves a GSTIN; null turns it off. Entries already saved keep their tax.
  let merchant = state.merchant;
  if (request.merchant !== undefined) {
    const change = request.merchant;
    if (!change || typeof change !== 'object' || canonicalJson(Object.keys(change)) !== '["gstin"]') fail('invalid', 'Only the GSTIN can be changed here.');
    const { gstin: _old, ...rest } = state.merchant;
    merchant = merchantInput(change.gstin === null ? rest : { ...rest, gstin: change.gstin });
  }
  const before = new Map(state.parties.map(p => [p.id, p]));
  for (const party of newParties) addParty(L, partyInput(party));
  const touched = [...new Set(drafts.map(d => d?.partyId).filter(id => before.has(id)))];
  const expectedVersions = Object.fromEntries(touched.map(id => [id, before.get(id).version]));
  if (checkVersions) for (const id of touched) if (request.expectedVersions?.[id] !== before.get(id).version) fail('conflict', 'Balance changed since preview. Review again.');
  const created = drafts.map(draft => applyEntry(L, draft));
  const queued = payouts.map(payout => addPayout(L, payout));
  for (const payee of payees) addPayee(L, payee);
  for (const ask of asks) addRequest(L, ask);
  for (const event of events) addEvent(L, event);
  for (const update of updates) updateEvent(L, update);
  for (const move of moves) updatePayout(L, move);
  for (const mandate of mandates) addMandate(L, mandate);
  for (const change of mandateUpdates) updateMandate(L, change);
  // A payout's payment is undone only by the bank's reversal notice, which updates the payout in the same save.
  for (const entry of created) if (entry.type === 'reversal' && L.payouts.some(p => p.entryId === entry.reversesId && p.status !== 'reversed')) fail('reversal', 'This payment came from a payout. Only the bank’s reversal notice can undo it.');
  if (created.some(e => e.tax) && !merchant.gstin) fail('gst-off', 'GST is off. Add your GSTIN under GST settings first.');
  for (const id of touched) L.parties.get(id).version += 1;
  return { L, merchant, created, queued, touched, expectedVersions, before };
}

export function commitKhata(state, request) {
  if (Array.isArray(state.applied) && state.applied.includes(request?.requestId)) return state; // a retried save does not post twice
  const { L, merchant } = run(state, request, true);
  return { ...state, revision: state.revision + 1, applied: [...state.applied, request.requestId], merchant, parties: [...L.parties.values()], entries: L.entries, allocations: L.allocations, payouts: L.payouts, payees: L.payees, paymentRequests: L.requests, paymentEvents: L.events, mandates: L.mandates };
}

// What a save would do, without saving: the entries as they would be stored, their settlements, balances before
// and after, unapplied money (an advance), and the versions the save must still match.
export function previewKhata(state, request) {
  const { L, created, queued, touched, expectedVersions, before } = run(state, request, false);
  const ids = new Set(created.map(e => e.id));
  const partyIds = [...new Set([...touched, ...(request.newParties ?? []).map(p => p.id), ...queued.map(p => p.partyId)])];
  return {
    entries: created.map(e => entryOf(L, e.id)),
    payouts: queued,
    allocations: L.allocations.filter(a => ids.has(a.paymentId) || ids.has(a.targetId)),
    advance: Object.fromEntries(created.filter(isSource).map(e => [e.id, unappliedOf(L, entryOf(L, e.id))])),
    parties: partyIds.map(id => ({ id, displayName: L.parties.get(id).displayName, before: before.get(id)?.balance ?? 0, after: L.parties.get(id).balance })),
    expectedVersions,
  };
}

// Saved values must be reproducible: replay every entry from zero and compare with what was stored.
export function validateKhataState(state) {
  const keys = ['allocations', 'applied', 'entries', 'mandates', 'merchant', 'parties', 'payees', 'paymentEvents', 'paymentRequests', 'payouts', 'revision', 'schema'];
  if (!state || typeof state !== 'object' || canonicalJson(Object.keys(state).sort()) !== canonicalJson(keys) || state.schema !== KHATA_SCHEMA || !Number.isSafeInteger(state.revision) || state.revision < 0
    || !Array.isArray(state.applied) || !state.applied.every(id => typeof id === 'string' && ID.test(id)) || new Set(state.applied).size !== state.applied.length
    || !Array.isArray(state.parties) || state.parties.length > 1000 || !Array.isArray(state.entries) || state.entries.length > 20000 || !Array.isArray(state.allocations) || !Array.isArray(state.payouts) || state.payouts.length > 5000
    || !Array.isArray(state.payees) || state.payees.length > 1000 || !Array.isArray(state.paymentRequests) || state.paymentRequests.length > 5000 || !Array.isArray(state.paymentEvents) || state.paymentEvents.length > 20000 || !Array.isArray(state.mandates) || state.mandates.length > 1000) fail('format', 'Saved khata has an unsupported format.');
  if (canonicalJson(merchantInput(state.merchant)) !== canonicalJson(state.merchant)) fail('format', 'Saved business details are invalid.');
  const L = working([]);
  for (const party of state.parties) {
    const input = partyInput(party);
    if (!Number.isSafeInteger(party.version) || party.version < 1 || !Number.isSafeInteger(party.balance) || canonicalJson({ ...input, balance: party.balance, version: party.version }) !== canonicalJson(party)) fail('format', 'Saved customers and vendors are invalid.');
    addParty(L, input, party.version);
  }
  for (const entry of state.entries) applyEntry(L, entry);
  for (const payee of state.payees) addPayee(L, payee);
  for (const payout of state.payouts) addPayout(L, payout, payout?.status);
  for (const payout of L.payouts) checkPayout(L, payout);
  const paid = L.payouts.filter(p => p.entryId).map(p => p.entryId);
  if (new Set(paid).size !== paid.length) fail('format', 'Two payouts point to the same payment.');
  for (const request of state.paymentRequests) addRequest(L, request);
  for (const event of state.paymentEvents) addEvent(L, event);
  for (const mandate of state.mandates) addMandate(L, mandate, mandate?.status);
  if (canonicalJson(L.entries) !== canonicalJson(state.entries) || canonicalJson(L.allocations) !== canonicalJson(state.allocations) || canonicalJson(L.payouts) !== canonicalJson(state.payouts) || canonicalJson(L.payees) !== canonicalJson(state.payees)
    || canonicalJson(L.requests) !== canonicalJson(state.paymentRequests) || canonicalJson(L.events) !== canonicalJson(state.paymentEvents) || canonicalJson(L.mandates) !== canonicalJson(state.mandates)) fail('format', 'Saved khata entries do not match their amounts.');
  for (const party of state.parties) if (L.parties.get(party.id).balance !== party.balance) fail('format', 'Saved balances do not match the entries.');
  return state;
}

// ---- Read-only helpers for screens and summaries.
export function openAmounts(state) {
  const paid = new Map();
  for (const a of state.allocations) paid.set(a.targetId, (paid.get(a.targetId) ?? 0) + a.amount);
  return new Map(state.entries.filter(e => isDebt(e) && e.status !== 'void').map(e => [e.id, e.amount - (paid.get(e.id) ?? 0)]));
}
export function outstanding(state, partyId, side) {
  const open = openAmounts(state);
  return state.entries.reduce((sum, e) => e.partyId === partyId && e.type === DEBT[side] ? sum + (open.get(e.id) ?? 0) : sum, 0);
}
export function partyVersions(state, partyIds) {
  return Object.fromEntries(partyIds.map(id => [id, state.parties.find(p => p.id === id)?.version]));
}
