import { KhataError } from './khata-domain.js';

// The app PIN that approves payouts (decision 10): a fresh check of the person at the screen, separate from voice.
// Only a salted PBKDF2 hash is stored. Five wrong tries lock approval for five minutes, across reloads.
// shortcut: a device-local check, not a server-verified factor; upgrade to a passkey checked by the server once
// real merchant login exists (post-hackathon).
export const PIN_KEY = 'myfingrid-voice-split:khata-pin:v1';
const ITERATIONS = 100_000, MAX_TRIES = 5, LOCK_MS = 5 * 60_000;
const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = text => Uint8Array.from(text.match(/../gu), pair => parseInt(pair, 16));

// 4–6 digits, not one digit repeated and not a straight run such as 1234 or 9876.
export function pinProblem(pin) {
  if (typeof pin !== 'string' || !/^\d{4,6}$/u.test(pin)) return 'A PIN is 4–6 digits.';
  const steps = [...pin].slice(1).map((d, i) => Number(d) - Number(pin[i]));
  if (steps.every(step => step === steps[0]) && Math.abs(steps[0]) <= 1) return 'Choose a PIN that is harder to guess than a repeated digit or a run like 1234.';
  return null;
}

export class PinStore {
  constructor(storage, now = () => Date.now(), crypto = globalThis.crypto) { Object.assign(this, { storage, now, crypto }); }
  read() {
    try {
      const value = JSON.parse(this.storage.getItem(PIN_KEY) ?? 'null');
      return value && /^[0-9a-f]{32}$/u.test(value.salt) && /^[0-9a-f]{64}$/u.test(value.hash) && Number.isSafeInteger(value.iterations) ? value : null;
    } catch { return null; }
  }
  get isSet() { return this.read() !== null; }
  write(value) {
    try { this.storage.setItem(PIN_KEY, JSON.stringify(value)); }
    catch { throw new KhataError('storage', 'Could not save the PIN on this device.'); }
  }
  async derive(pin, salt, iterations) {
    const key = await this.crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return hex(await this.crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
  }
  // Setting the PIN the first time. Changing it is not offered in the demo; clearing site data removes it.
  async set(pin, repeat) {
    if (this.isSet) throw new KhataError('pin', 'An app PIN is already set on this device.');
    const problem = pinProblem(pin);
    if (problem) throw new KhataError('pin', problem);
    if (pin !== repeat) throw new KhataError('pin', 'The two PINs are different. Enter the same PIN twice.');
    const salt = this.crypto.getRandomValues(new Uint8Array(16));
    this.write({ salt: hex(salt), hash: await this.derive(pin, salt, ITERATIONS), iterations: ITERATIONS, failures: 0, lockedUntil: 0 });
  }
  // True for the right PIN. A wrong one throws with the tries left; too many lock approval for a while.
  async verify(pin) {
    const saved = this.read();
    if (!saved) throw new KhataError('pin-unset', 'Set an app PIN first.');
    const now = this.now();
    if (saved.lockedUntil > now) throw new KhataError('pin-locked', `Too many wrong PINs. Try again in ${Math.ceil((saved.lockedUntil - now) / 60_000)} min.`);
    const hash = typeof pin === 'string' && /^\d{4,6}$/u.test(pin) ? await this.derive(pin, unhex(saved.salt), saved.iterations) : '';
    let difference = hash.length ^ saved.hash.length;
    for (let i = 0; i < saved.hash.length; i++) difference |= (hash.charCodeAt(i) || 0) ^ saved.hash.charCodeAt(i);
    if (difference === 0) { this.write({ ...saved, failures: 0, lockedUntil: 0 }); return true; }
    const failures = (saved.failures ?? 0) + 1;
    if (failures >= MAX_TRIES) {
      this.write({ ...saved, failures: 0, lockedUntil: now + LOCK_MS });
      throw new KhataError('pin-locked', 'Too many wrong PINs. Approval is locked for 5 minutes.');
    }
    this.write({ ...saved, failures, lockedUntil: 0 });
    throw new KhataError('pin', `Wrong PIN. ${MAX_TRIES - failures} ${MAX_TRIES - failures === 1 ? 'try' : 'tries'} left.`);
  }
}
