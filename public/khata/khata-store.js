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
const LISTS = ['payouts', 'paymentRequests', 'paymentEvents', 'payees', 'mandates'];
export const upgradeKhata = (state, now) => {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return state;
  const next = { ...state, ...Object.fromEntries(LISTS.filter(key => !(key in state)).map(key => [key, []])) };
  if (!('payees' in state) && state.merchant?.isDemo === true && Array.isArray(state.parties)) next.payees = demoPayees(state.parties, now);
  return next;
};

export class LocalKhataStore {
  // `key` keeps each shop on a Voice Split account in its own copy on this device (plan B1′); the guest khata keeps KHATA_KEY.
  constructor(storage, now = () => new Date(), { key = KHATA_KEY } = {}) {
    this.storage = storage; this.now = now; this.key = key;
    this.state = null; this.raw = undefined; this.recoveryRaw = undefined; this.error = null;
  }
  load() {
    let raw;
    try {
      raw = this.storage.getItem(this.key);
      this.state = raw === null ? seedKhata(this.now()) : validateKhataState(upgradeKhata(JSON.parse(raw), this.now()));
      this.raw = raw; this.recoveryRaw = undefined; this.error = null;
    } catch {
      // The saved copy stays untouched for recovery; saving is paused until it is reset.
      this.state = seedKhata(this.now()); this.raw = undefined; this.recoveryRaw = raw;
      this.error = 'Saved khata could not be opened. It has been kept unchanged, and saving is paused.';
    }
    return this.state;
  }
  read() {
    try { return this.storage.getItem(this.key); }
    catch { throw new KhataError('storage', 'Storage is blocked. Your preview has been kept.'); }
  }
  write(state) {
    validateKhataState(state);
    const raw = JSON.stringify(state);
    try { this.storage.setItem(this.key, raw); }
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

// CloudKhataStore (plan Phase 9): the same khata in the dedicated Mumbai project, one per signed-in owner. The copy on
// this device is a cache, so the screen opens at once; saves go to the cloud by compare-and-swap, and Realtime brings
// in changes made elsewhere (a phone paying a link). Until this device has connected once it behaves like the local
// store; after that, a lost connection pauses saving rather than letting two copies drift apart.
export const KHATA_CLOUD_KEY = 'myfingrid-voice-split:khata-cloud';
const CLOUD_FAILED = 'Could not save to the cloud khata. Your preview is still here; nothing was saved.';
const CLOUD_PAUSED = 'Could not reach the cloud khata. Showing the copy on this device; saving is paused.';
const ATTEMPTS = 3;
export class CloudKhataStore extends LocalKhataStore {
  constructor(storage, now = () => new Date(), { key = KHATA_KEY, cloudKey = KHATA_CLOUD_KEY } = {}) {
    super(storage, now, { key });
    this.cloudKey = cloudKey; this.remote = null; this.version = null; this.merchantId = null; this.paused = false; this.stop = null;
  }
  meta() { try { return JSON.parse(this.storage.getItem(this.cloudKey)); } catch { return null; } }
  load() {
    super.load();
    // Another tab may have saved to the cloud and updated the cache; its version came with it.
    const meta = this.meta();
    if (this.remote && meta?.merchantId === this.merchantId) this.version = meta.version;
    return this.state;
  }
  // `remote` (or a promise of it) reads the owner's row, saves by version and reports new versions from Realtime.
  // A shop on an account passes create: false; its first copy is made on the server, never from this device.
  async connect(remote, onChange = () => {}, { create = true } = {}) {
    try {
      const cloud = await remote;
      if (!cloud) return false;
      const row = await cloud.read();
      if (row) this.adopt(row);
      else if (!create) return false;
      else {
        // First connection: this device's khata (or the fictional demo) becomes the cloud copy.
        if (this.raw === undefined) throw new KhataError('blocked', this.error);
        this.adopt({ ...await cloud.save(null, this.state), khata: this.state });
      }
      this.remote = cloud; this.paused = false;
      const stop = cloud.subscribe(this.merchantId, version => { if (version > this.version) this.pull().then(onChange, () => {}); });
      this.stop = typeof stop === 'function' ? stop : null;
      return true;
    } catch {
      if (this.meta()) { this.paused = true; this.error = CLOUD_PAUSED; }
      return false;
    }
  }
  adopt(row) {
    this.write(upgradeKhata(row.khata, this.now()));
    this.version = row.version; this.merchantId = row.merchant_id;
    this.storage.setItem(this.cloudKey, JSON.stringify({ merchantId: row.merchant_id, version: row.version }));
  }
  // Stops listening for changes; with forget, also removes this copy from the device (signing out of a shop).
  dispose({ forget = false } = {}) {
    this.stop?.(); this.stop = null; this.remote = null;
    if (forget) for (const key of [this.key, this.cloudKey]) try { this.storage.removeItem(key); } catch { /* Nothing more to do. */ }
  }
  async pull() {
    const row = await this.remote.read();
    if (row && row.version !== this.version) this.adopt(row);
    return this.state;
  }
  async commit(request) {
    if (!this.remote) {
      if (this.paused) throw new KhataError('blocked', CLOUD_PAUSED);
      return super.commit(request);
    }
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      let next;
      try { next = commitKhata(this.state, request); }
      catch (error) { if (error.code === 'conflict') error.state = this.state; throw error; }
      if (next === this.state) return next;
      let saved;
      try { saved = await this.remote.save(this.version, next); }
      catch (error) {
        // A shop's server refuses some changes with its own reason (khata-rules.js); show that, not a general failure.
        if (error?.code !== '40001') throw new KhataError(error?.status === 403 ? 'refused' : 'storage', error?.status === 403 && error.message ? error.message : CLOUD_FAILED);
        // Changed elsewhere (say, a payment landed): re-read and redo the save, which re-checks the parties it touches.
        try { await this.pull(); } catch { throw new KhataError('storage', CLOUD_FAILED); }
        continue;
      }
      this.adopt({ ...saved, khata: next });
      return this.state;
    }
    throw new KhataError('conflict', 'This khata changed somewhere else. Review again.', { state: this.state });
  }
}
