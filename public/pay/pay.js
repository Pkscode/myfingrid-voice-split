import { money } from '../domain.js';
import { LocalKhataStore, KHATA_KEY, KHATA_CLOUD_KEY } from '../khata/khata-store.js';
import { requestStatus, receiveWebhook } from '../khata/reconcile.js';
import { simulateEvent, signEvent, OFFLINE_DEMO_SECRET } from '../khata/mock-rail.js';
import { amountWords } from '../khata/khata-words.js';

// The mock checkout page a pay link opens (plan section 7.1). With the server demo on (Phase 9), any phone that scans
// the QR pays through the server: a signed SIMULATED event goes through the real webhook path and the merchant's screen
// settles live. Without it, the link works only in the browser that created it, through the same reconciliation.
const $ = id => document.getElementById(id);
const storage = { getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value), removeItem: key => localStorage.removeItem(key) };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const token = new URLSearchParams(location.search).get('t') ?? '';
const LIVE = ['open', 'partially_paid'];
const ENDED = { paid: 'Already paid in full.', cleared: 'Nothing is due on this link.', expired: 'This link expired.' };

function render({ merchant, party, referenceId, due, status }) {
  $('payMerchant').textContent = merchant;
  $('payParty').textContent = `For ${party} · reference ${referenceId}`;
  $('payAmount').textContent = money(due);
  $('payWords').textContent = due ? `· ${amountWords(due)}` : '';
  const live = LIVE.includes(status);
  $('payStatus').textContent = live ? 'Ready to pay.' : ENDED[status];
  $('payButton').hidden = !live;
  $('payButton').textContent = `Pay ${money(due)} (simulated)`;
}

// ---- Server demo: null when it is off or unreachable, so the page can fall back.
async function server(action) {
  try {
    const response = await fetch(`/api/demo?action=${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    const body = await response.json().catch(() => ({}));
    if (response.status === 404 && body.error === 'Not found.' || response.status === 503 || response.status === 405) return null;
    return { ok: response.ok, status: response.status, body };
  } catch { return null; }
}

// ---- Same-browser fallback (the Phase 5 behaviour). Not used on a device whose khata lives in the cloud.
const store = new LocalKhataStore(storage);
function localLink() {
  store.load();
  const request = store.state.paymentRequests.find(r => r.token === token);
  if (!request) return null;
  const party = store.state.parties.find(p => p.id === request.partyId), status = requestStatus(store.state, request, today());
  return { request, status, view: { merchant: store.state.merchant.name, party: party.displayName, referenceId: request.referenceId, due: status.due, status: status.status } };
}
async function payLocally() {
  const current = localLink();
  if (!current) return;
  const now = new Date();
  const event = simulateEvent({ preset: 'full', referenceId: current.request.referenceId, due: current.status.due, now });
  const signed = await signEvent(event, OFFLINE_DEMO_SECRET, Math.floor(now.getTime() / 1000));
  const pay = async () => {
    const result = await receiveWebhook(store.state, signed.rawBody, signed.headers, { secret: OFFLINE_DEMO_SECRET, now });
    if (result.save) store.commit(result.save);
  };
  await (navigator.locks ? navigator.locks.request(KHATA_KEY, pay) : pay());
  render(localLink().view);
  $('payStatus').textContent = `Paid ${money(event.amountPaise)} (simulated) · UTR ${event.utr.slice(0, 7)}…`;
}

let mode = null;
async function start() {
  const checkout = await server('checkout');
  if (checkout?.ok) { mode = 'server'; render(checkout.body); return; }
  // A link made on a device that never used the cloud khata can still be paid in that browser.
  const local = storage.getItem(KHATA_CLOUD_KEY) === null ? localLink() : null;
  if (local) { mode = 'local'; render(local.view); return; }
  $('payStatus').textContent = checkout?.body.error ?? 'This simulated pay link needs the server demo, or the browser that created it. Nothing was paid.';
  $('payButton').hidden = true;
}

$('payButton').addEventListener('click', async () => {
  $('payButton').disabled = true;
  try {
    if (mode === 'local') { await payLocally(); return; }
    const paid = await server('mock-pay');
    if (!paid) { $('payStatus').textContent = 'The server demo is not reachable. Nothing was paid.'; return; }
    if (!paid.ok) { if (paid.body.merchant) render(paid.body); $('payStatus').textContent = `Not paid: ${paid.body.error ?? 'try again.'}`; return; }
    const after = await server('checkout');
    if (after?.ok) render(after.body);
    $('payStatus').textContent = `Paid ${money(paid.body.paid)} (simulated) · UTR ${paid.body.utrStart}…`;
  } catch (error) { $('payStatus').textContent = `Not paid: ${error.message}`; }
  finally { $('payButton').disabled = false; }
});
start();
