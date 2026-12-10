// What a save from the browser may change in a shop on a Voice Split account (plan B1′, 10 December 2026).
// /api/khata runs this on every save, comparing the stored khata with the new one before its compare-and-swap write,
// so a changed browser can't rewrite history, swap payout details or approve a payout. Answers are codes and plain
// messages, never names or amounts. Payout approval for these shops happens only on the server (plan B2′,
// /api/khata action 'approve'), so a browser save that approves is always refused.
import { canonicalJson } from '../domain.js';

const same = (a, b) => (a === undefined) === (b === undefined) && (a === undefined || canonicalJson(a) === canonicalJson(b));
const withoutGstin = ({ gstin: _gstin, ...rest } = {}) => rest;
// Set only by approval; a later bank update never changes them.
const APPROVAL = ['approvedAt', 'payeeId', 'payeeLabel', 'mode', 'batchId'];
const FIXED_ENTRY = ['id', 'type', 'amount', 'partyId'];

export const CHANGE_MESSAGES = {
  merchant: 'Only the GST number of the business can change here.',
  payees: 'Saved payout details can be added, not changed or removed.',
  payouts: 'A payout can’t be removed.',
  newPayout: 'A new payout must wait for approval.',
  approval: 'Payouts for a shop on your account are approved on the server, with your PIN and a recent email code.',
  entries: 'Saved entries can’t be changed or removed. Add a correcting entry instead.',
  staffMerchant: 'Only the shop owner can change the business details.',
  staffPayees: 'Only the shop owner can add vendor bank and UPI details.',
  staffMandates: 'Only the shop owner can set up or change AutoPay.',
};

// Staff (plan B3) also leave the business, vendor details and AutoPay exactly as they are.
export function khataChangeProblem(before, after, { role = 'owner' } = {}) {
  if (role !== 'owner') {
    if (!same(before.merchant, after.merchant)) return 'staffMerchant';
    if (!same(before.payees, after.payees)) return 'staffPayees';
    if (!same(before.mandates ?? [], after.mandates ?? [])) return 'staffMandates';
  }
  if (!same(withoutGstin(before.merchant), withoutGstin(after.merchant))) return 'merchant';
  if (after.payees.length < before.payees.length || before.payees.some((payee, i) => !same(payee, after.payees[i]))) return 'payees';
  const next = new Map(after.payouts.map(payout => [payout.id, payout]));
  for (const old of before.payouts) {
    const now = next.get(old.id);
    if (!now) return 'payouts';
    if (APPROVAL.some(key => !same(old[key], now[key])) || (now.status === 'approved' && old.status !== 'approved')) return 'approval';
  }
  const known = new Set(before.payouts.map(payout => payout.id));
  for (const payout of after.payouts) {
    if (!known.has(payout.id) && (payout.status !== 'pending_approval' || APPROVAL.some(key => payout[key] !== undefined))) return 'newPayout';
  }
  if (after.entries.length < before.entries.length || before.entries.some((entry, i) => FIXED_ENTRY.some(key => !same(entry[key], after.entries[i]?.[key])))) return 'entries';
  return null;
}
