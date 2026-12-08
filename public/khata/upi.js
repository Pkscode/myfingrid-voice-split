// UPI deep links (plan section 6.1): upi://pay opens the customer's UPI app with the merchant, amount and note filled in.
// Money then goes straight to the merchant's bank, so no confirmation ever comes back to the app.
// Only used when a merchant has a saved VPA; the fictional demo shop has none, so its QR is the simulated pay link.
const VPA = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$/;
export const isVpa = value => typeof value === 'string' && VPA.test(value);
const encode = value => encodeURIComponent(value).replace(/[!'()*]/gu, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function upiUri({ vpa, name, amount, note, reference }) {
  if (!isVpa(vpa)) throw new Error('Save a valid UPI ID (name@bank) first.');
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Error('Enter an amount.');
  const params = [['pa', vpa], ['pn', String(name ?? '').slice(0, 50)], ['am', (amount / 100).toFixed(2)], ['cu', 'INR'], ['tn', String(note ?? '').slice(0, 80)], ['tr', reference ?? '']];
  return `upi://pay?${params.filter(([, value]) => value !== '').map(([key, value]) => `${key}=${encode(value)}`).join('&')}`;
}

// “ramesh.k@okmock” → “ra****@okmock”. Payer IDs are shown masked and never logged.
export function maskVpa(vpa) {
  if (!isVpa(vpa)) return null;
  const [user, handle] = vpa.split('@');
  return `${user.slice(0, 2)}${'*'.repeat(Math.max(2, Math.min(user.length - 2, 6)))}@${handle}`;
}
