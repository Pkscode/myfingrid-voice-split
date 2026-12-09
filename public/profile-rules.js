// Voice Split @username and display name rules, shared by the browser (early hints) and the server (the real check).
// A handle is chosen by the person: never made from an email, phone number or UPI ID, and never used to link accounts
// (links use the profile's stable id). Uniqueness ignores case and is enforced by the database.
export const HANDLE_PATTERN = /^[a-z0-9_]{3,20}$/;
const RESERVED = new Set(['admin', 'administrator', 'support', 'help', 'root', 'system', 'staff', 'team', 'official', 'security', 'billing',
  'voicesplit', 'voice_split', 'myfingrid', 'fingrid', 'clerk', 'upi', 'splitwise', 'everyone', 'everybody', 'me', 'you', 'null', 'undefined', 'anonymous', 'guest']);
export const normalizeHandle = value => String(value ?? '').trim().replace(/^@/u, '').toLowerCase();
// A short reason the handle can't be used, or null.
export function handleProblem(handle) {
  if (!handle) return 'Choose a username.';
  if (handle.length < 3 || handle.length > 20) return 'Use 3 to 20 characters.';
  if (!HANDLE_PATTERN.test(handle)) return 'Use only lowercase letters, numbers and underscores.';
  if (/^\d+$/u.test(handle)) return 'Include at least one letter, so it doesn’t look like a phone number.';
  if (RESERVED.has(handle)) return 'That username is reserved. Try another.';
  return null;
}
export const normalizeDisplayName = value => String(value ?? '').trim().replace(/\s+/gu, ' ');
export function displayNameProblem(name) {
  if (!name) return 'Enter your name.';
  if ([...name].length > 60) return 'Use up to 60 characters.';
  if (/[\p{Cc}\p{Cf}<>]/u.test(name)) return 'Use letters, spaces and common punctuation.';
  return null;
}
