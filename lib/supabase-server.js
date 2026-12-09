// Server-only database calls for the webhook, demo and profile handlers (plan decision 7). The service-role key comes from the
// server environment and is never imported by public/ files, written to the build or logged.
const PROJECT = 'https://jedpanaruusromvzvuzv.supabase.co';

// Null when the server khata is not configured (local and Docker runs keep the browser-only khata).
export function serviceDatabase(env = process.env, fetcher = fetch) {
  const url = env.SUPABASE_URL, key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  if (url !== PROJECT) throw Object.assign(new Error('Server khata is not configured.'), { status: 503 });
  // Legacy service-role JWTs also go in Authorization; newer secret keys travel only as the apikey header.
  const headers = { apikey: key, 'Content-Type': 'application/json', ...(key.split('.').length === 3 ? { Authorization: `Bearer ${key}` } : {}) };
  async function rpc(name, args) {
    const response = await fetcher(`${url}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args), signal: AbortSignal.timeout(5000) });
    if (response.ok) return response.json();
    let code = null;
    try { code = (await response.json())?.code ?? null; } catch { /* The status is enough. */ }
    throw Object.assign(new Error('The khata database did not answer.'), { code, status: 502 });
  }
  return {
    // The one khata holding this pay link. Two khatas holding it (a link disputed before the link-claims migration) is
    // refused rather than guessed, with 409 so a provider retries once the owner settles which khata it belongs to.
    async find({ reference = null, token = null }) {
      const rows = await rpc('khata_service_find', { reference, link_token: token });
      if (Array.isArray(rows) && rows.length > 1) throw Object.assign(new Error('This pay link is held by two khatas, so nothing was applied. It waits until the owner settles which one it belongs to.'), { code: 'ambiguous', status: 409 });
      return Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    },
    // Voice Split profiles (lib/profile-endpoint.js): found or created by the verified Clerk user id only.
    async profileFor(clerkUserId) {
      const rows = await rpc('profile_for_clerk', { clerk_user: clerkUserId });
      if (!Array.isArray(rows) || rows.length !== 1) throw Object.assign(new Error('The profile database did not answer.'), { code: null, status: 502 });
      return rows[0];
    },
    // Sets the fields given (creating the profile if needed); a taken username fails with code 23505.
    async updateProfile(clerkUserId, { displayName = null, handle = null }) {
      const rows = await rpc('profile_update', { clerk_user: clerkUserId, new_display_name: displayName, new_handle: handle });
      if (!Array.isArray(rows) || rows.length !== 1) throw Object.assign(new Error('The profile database did not answer.'), { code: null, status: 502 });
      return rows[0];
    },
    // The encrypted UPI ID of the profile for this verified Clerk user (lib/upi-endpoint.js); creates the profile if needed.
    async upiFor(clerkUserId) {
      const rows = await rpc('profile_upi_get', { clerk_user: clerkUserId });
      if (!Array.isArray(rows) || rows.length !== 1) throw Object.assign(new Error('The profile database did not answer.'), { code: null, status: 502 });
      return rows[0];
    },
    async setUpi(clerkUserId, profileId, { ciphertext, iv, keyVersion }) {
      const rows = await rpc('profile_upi_set', { clerk_user: clerkUserId, expected_profile: profileId, ciphertext, iv, key_version: keyVersion });
      if (!Array.isArray(rows) || rows.length !== 1) throw Object.assign(new Error('The profile database did not answer.'), { code: null, status: 502 });
    },
    async clearUpi(clerkUserId) { await rpc('profile_upi_clear', { clerk_user: clerkUserId }); },
    // Shops on a Voice Split account (lib/khata-endpoint.js), always found by the verified Clerk user id.
    async merchantFor(clerkUserId, withKhata = true) {
      const rows = await rpc('merchant_khata_get', { clerk_user: clerkUserId, with_khata: withKhata });
      return Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    },
    // 23505 when the account already has a shop, or the khata holds another khata's pay link.
    async createMerchant(clerkUserId, khata) { return (await rpc('merchant_khata_create', { clerk_user: clerkUserId, new_khata: khata }))[0]; },
    // P0002 when the guest has no khata; 42501 when the id is not an anonymous guest.
    async adoptGuestKhata(clerkUserId, guestId) { return (await rpc('merchant_khata_adopt', { clerk_user: clerkUserId, guest: guestId }))[0]; },
    // Compare-and-swap; 40001 when it changed, 42501 when the account has no shop.
    async saveMerchant(clerkUserId, version, khata) { return (await rpc('merchant_khata_save', { clerk_user: clerkUserId, expected_version: version, new_khata: khata }))[0]; },
    // Compare-and-swap save; a changed khata fails with code 40001.
    async save(merchantId, version, khata) {
      const rows = await rpc('khata_service_save', { target_merchant: merchantId, expected_version: version, new_khata: khata });
      return rows[0].version;
    },
  };
}
