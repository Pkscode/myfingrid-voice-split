// UPI ID format (owner request, 9 December 2026), shared by the browser (early hints) and the server (the real check).
// Any handle after the @ is accepted (okaxis, ybl, a bank's own…); nothing here means the ID was verified.
export const UPI_EXAMPLE = 'username@okaxis';
export const UPI_PATTERN = /^[a-z0-9._-]{2,256}@[a-z][a-z0-9]{1,63}$/;
export const normalizeUpi = value => String(value ?? '').trim().toLowerCase();
export function upiProblem(id) {
  if (!id) return 'Enter your UPI ID.';
  if (id.length > 255) return 'That UPI ID is too long.';
  if (!UPI_PATTERN.test(id)) return `Enter a UPI ID like ${UPI_EXAMPLE}.`;
  return null;
}
