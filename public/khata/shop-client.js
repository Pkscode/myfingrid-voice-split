// A shop on a Voice Split account (plan B1′, 10 December 2026), through /api/khata with the Clerk session token.
// `remote` has the same read/save/subscribe as the guest cloud khata, so CloudKhataStore works unchanged.
// These shops have no Realtime (the browser has no database session): a small version check runs every 30 seconds
// while the page is visible, and when it comes back into view.
// shortcut: polling; move to a server-sent stream if shops need instant updates across devices.
export const SHOP_CHECK_MS = 30_000;

export function createShopClient({ getToken, fetcher = fetch, doc = globalThis.document, every = setInterval, stopEvery = clearInterval }) {
  async function call(method, body = null, query = '') {
    const token = await getToken();
    if (!token) throw Object.assign(new Error('Sign in again to open your shop.'), { status: 401, code: null });
    const response = await fetcher(`/api/khata${query}`, { method, cache: 'no-store', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    let value = {};
    try { value = await response.json(); } catch { /* The status says enough. */ }
    if (!response.ok) throw Object.assign(new Error(value.error || 'Your shop could not be reached. Try again.'), { status: response.status, code: value.code ?? null, field: value.field ?? null });
    return value.shop ?? null;
  }
  return {
    shop: () => call('GET'),
    create: (start, name) => call('POST', start === 'demo' ? { action: 'create', start } : { action: 'create', start, name }),
    adopt: guestToken => call('POST', { action: 'adopt', guestToken }),
    // Plan B2′: the server approves, with its own time, for the owner after a recent email code (403 code 'reauth').
    approve: payoutIds => call('POST', { action: 'approve', payoutIds }),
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
          try { const shop = await call('GET', null, '?head=1'); if (shop?.merchantId === merchantId) onVersion(shop.version); }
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
