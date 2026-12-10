import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { failure } from './http.js';

// UPI IDs are encrypted on the server before they reach the database (owner request, 9 December 2026): AES-256-GCM
// (authenticated) with UPI_ENCRYPTION_KEY, a separate 32-byte server key given as base64. The profile id is bound in
// as associated data, so a ciphertext copied onto another profile fails to open. The plaintext is never logged.
// shortcut: one key version; add UPI_ENCRYPTION_KEY_PREVIOUS and re-encrypt on read before rotating the key.
export const UPI_KEY_VERSION = 1;
export function upiKey(env = process.env) {
  if (!env.UPI_ENCRYPTION_KEY) return null;
  const key = Buffer.from(env.UPI_ENCRYPTION_KEY, 'base64');
  if (key.length !== 32) throw failure('UPI IDs are not configured.', 503);
  return key;
}
const context = (profileId, version) => Buffer.from(`voice-split:upi:v${version}:${profileId}`, 'utf8');
export function sealUpi(plain, profileId, key) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(context(profileId, UPI_KEY_VERSION));
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return { ciphertext: body.toString('base64'), iv: iv.toString('base64'), keyVersion: UPI_KEY_VERSION };
}
// Throws when the key, profile or bytes don't match: the caller treats that as “saved but unreadable”.
export function openUpi({ ciphertext, iv, keyVersion }, profileId, key) {
  if (keyVersion !== UPI_KEY_VERSION) throw Error('Unknown UPI key version.');
  const data = Buffer.from(ciphertext, 'base64');
  if (data.length < 17) throw Error('UPI ciphertext is too short.');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  decipher.setAAD(context(profileId, keyVersion));
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]).toString('utf8');
}
// Shown by default: the first one or two characters, dots, and the handle after the @.
export function maskUpi(id) {
  const at = id.lastIndexOf('@'), name = id.slice(0, at), keep = name.length > 4 ? 2 : 1;
  return `${name.slice(0, keep)}${'•'.repeat(4)}${id.slice(at)}`;
}
