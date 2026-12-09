import { commitKhata, validateKhataState, KhataError } from './khata-domain.js';
import { seedKhata, demoPayees } from './khata-seed.js';

// LocalKhataStore: the Business khata on this device (plan section 5.7, step 6).
// Like the personal ledger, the fictional demo is not written until the first save.
// A save re-reads storage first. If another tab saved meanwhile, the save still goes ahead when the customers and
// vendors it touches are unchanged (their versions match the preview); otherwise it stops with fresh data to review.
export const KHATA_KEY = 'myfingrid-voice-split:khata:v1';
const STORAGE_FAILED = 'Could not save on this device. Storage may be full or blocked. Your preview is still here; nothing was saved.';
// Khatas saved before a list existed gain it empty; nothing else changes. The demo shop also gains its vendors' saved
// payout details (Phase 6), so the payout demo works without resetting.
const LISTS = ['payouts', 'paymentRequests', 'paymentEvents', 'payees'];
const upgrade = (state, now) => {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return state;
  const next = { ...state, ...Object.fromEntries(LISTS.filter(key => !(key in state)).map(key => [key, []])) };
  if (!('payees' in state) && state.merchant?.isDemo === true && Array.isArray(state.parties)) next.payees = demoPayees(state.parties, now);
  return next;
};

export class LocalKhataStore {
  constructor(storage, now = () => new Date()) {
    this.storage = storage; this.now = now;
    this.state = null; this.raw = undefined; this.recoveryRaw = undefined; this.error = null;
  }
  load() {
    let raw;
    try {
      raw = this.storage.getItem(KHATA_KEY);
      this.state = raw === null ? seedKhata(this.now()) : validateKhataState(upgrade(JSON.parse(raw), this.now()));
      this.raw = raw; this.recoveryRaw = undefined; this.error = null;
    } catch {
      // The saved copy stays untouched for recovery; saving is paused until it is reset.
      this.state = seedKhata(this.now()); this.raw = undefined; this.recoveryRaw = raw;
      this.error = 'Saved khata could not be opened. It has been kept unchanged, and saving is paused.';
    }
    return this.state;
  }
  read() {
    try { return this.storage.getItem(KHATA_KEY); }
    catch { throw new KhataError('storage', 'Storage is blocked. Your preview has been kept.'); }
  }
  write(state) {
    validateKhataState(state);
    const raw = JSON.stringify(state);
    try { this.storage.setItem(KHATA_KEY, raw); }
    catch { throw new KhataError('storage', STORAGE_FAILED); }
    this.state = state; this.raw = raw; this.recoveryRaw = undefined; this.error = null;
    return state;
  }
  commit(request) {
    if (this.raw === undefined) throw new KhataError('blocked', 'Saving is paused until the saved khata is reset.');
    if (this.read() !== this.raw) {
      const unsaved = this.raw === null;
      this.load();
      if (this.raw === undefined) throw new KhataError('blocked', this.error);
      // The preview was built on demo data that was never saved, so it can't be compared by version.
      if (unsaved) throw new KhataError('conflict', 'This khata changed in another tab. Review again.', { state: this.state });
    }
    let next;
    try { next = commitKhata(this.state, request); }
    catch (error) { if (error.code === 'conflict') error.state = this.state; throw error; }
    return next === this.state ? next : this.write(next);
  }
  // Replaces this device’s khata with fresh fictional demo data. Also the way out of a khata that can’t be opened.
  reset() {
    if (this.read() !== (this.raw === undefined ? this.recoveryRaw : this.raw)) throw new KhataError('conflict', 'This khata changed in another tab. Reload before resetting.');
    return this.write(seedKhata(this.now()));
  }
}
