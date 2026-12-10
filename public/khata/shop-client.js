// A shop on a Voice Split account (plan B1′, 10 December 2026), through /api/khata with the Clerk session token.
// `remote` has the same read/save/subscribe as the guest cloud khata, so CloudKhataStore works unchanged.
// These shops have no Realtime (the browser has no database session): a small version check runs every 30 seconds
// while the page is visible, and when it comes back into view.
// shortcut: polling; move to a server-sent stream if shops need instant updates across devices.
export const SHOP_CHECK_MS = 30_000;

// onGone runs when a check finds this account no longer reaches that shop (staff removed, or they left elsewhere).
export function createShopClient({ getToken, fetcher = fetch, doc = globalThis.document, every = setInterval, stopEvery = clearInterval, onGone = () => {} }) {
  async function send(method, body = null, query = '') {
    const token = await getToken();
    if (!token) throw Object.assign(new Error('Sign in again to open your shop.'), { status: 401, code: null });
    const response = await fetcher(`/api/khata${query}`, { method, cache: 'no-store', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    let value = {};
    try { value = await response.json(); } catch { /* The status says enough. */ }
    if (!response.ok) throw Object.assign(new Error(value.error || 'Your shop could not be reached. Try again.'), { status: response.status, code: value.code ?? null, field: value.field ?? null });
    return value;
  }
  const call = async (...args) => (await send(...args)).shop ?? null;
  const team = async (...args) => (await send(...args)).team ?? null;
  return {
    shop: () => call('GET'),
    create: (start, name) => call('POST', start === 'demo' ? { action: 'create', start } : { action: 'create', start, name }),
    adopt: guestToken => call('POST', { action: 'adopt', guestToken }),
    // Plan B2′: the server approves, with its own time, for the owner after a recent email code (403 code 'reauth').
    approve: payoutIds => call('POST', { action: 'approve', payoutIds }),
    // Staff (plan B3). Invitations are matched on the server against the account's verified addresses from Clerk.
    team: () => team('GET', null, '?team=1'),
    invite: email => team('POST', { action: 'invite', email }),
    revoke: email => team('POST', { action: 'revoke', email }),
    remove: memberId => team('POST', { action: 'remove', memberId }),
    invites: async () => (await send('GET', null, '?invites=1')).invites ?? [],
    join: merchantId => call('POST', { action: 'join', merchantId }),
    leave: () => call('POST', { action: 'leave' }),
    remote: {
      async read() {
        const shop = await call('GET');
        return shop && { merchant_id: shop.merchantId, version: shop.version, khata: shop.khata };
      },
      async save(version, khata) {
        if (version === null) throw Object.assign(new Error('Start the shop first.'), { status: 404, code: null });
        const shop = await call('POST', { action: 'save', version, khata });
        return { merchant_id: shop.merchantId, version: shop.version };
      },
      subscribe(merchantId, onVersion) {
        let checking = false;
        const check = async () => {
          if (checking || doc?.hidden) return;
          checking = true;
          try { const shop = await call('GET', null, '?head=1'); if (shop?.merchantId === merchantId) onVersion(shop.version); else onGone(); }
          catch { /* The next check tries again; saving reports its own errors. */ }
          finally { checking = false; }
        };
        const timer = every(check, SHOP_CHECK_MS), shown = () => { if (!doc?.hidden) void check(); };
        doc?.addEventListener?.('visibilitychange', shown);
        return () => { stopEvery(timer); doc?.removeEventListener?.('visibilitychange', shown); };
      },
    },
  };
}
