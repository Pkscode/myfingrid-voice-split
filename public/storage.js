import { seedState, validateState } from './domain.js';
export const STORAGE_KEY = 'myfingrid-voice-split:v1';
export function load(storage) {
  let raw;
  try {
    raw = storage.getItem(STORAGE_KEY);
    return { state: raw === null ? seedState() : validateState(JSON.parse(raw)), raw, error: null };
  } catch {
    return { state: seedState(), raw: undefined, recoveryRaw: raw, error: 'Saved data could not be opened. Your existing data has been preserved. Export it for recovery, or reset only this demo.' };
  }
}
export function persist(storage, state, expectedRaw) {
  validateState(state);
  if (expectedRaw === undefined) throw new Error('Saving is blocked until the storage problem is resolved.');
  let current;
  try { current = storage.getItem(STORAGE_KEY); }
  catch { throw new Error('Storage is blocked. Your preview has been kept.'); }
  if (current !== expectedRaw) throw new Error('This demo changed in another tab. Reload before saving. Your preview has been kept.');
  const raw = JSON.stringify(state);
  try { storage.setItem(STORAGE_KEY, raw); }
  catch { throw new Error('Could not save on this device. Storage may be full or blocked. Your preview is still here; nothing was saved.'); }
  return raw;
}

export function reset(storage, expectedRaw) {
  const current = load(storage);
  const next = seedState();
  next.revision = current.error ? 0 : current.state.revision + 1;
  return { state: next, raw: persist(storage, next, expectedRaw), error: null };
}
