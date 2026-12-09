# Payments in the prototype

Every payment in this app is **simulated**. The only payment rail that runs is the mock rail ([public/khata/mock-rail.js](../public/khata/mock-rail.js)). Razorpay, Cashfree and Setu exist only as disabled stubs in [lib/payments/rail.js](../lib/payments/rail.js). The app never holds, routes or moves money, and simulated UTRs start with `SIM` so they can't pass for real ones.

The detailed rules live in [KHATA.md](KHATA.md). This page shows how the pieces fit.

## Money coming in: pay links

```
Collect ₹X ─▶ pay link (KH reference, 32-char token, 7 days) ─▶ QR / WhatsApp or SMS reminder (sent by the merchant)
   ─▶ customer pays (simulated) ─▶ signed event (HMAC, 5-minute window) ─▶ match ─▶ khata saves ─▶ screen settles
```

| Step | Browser-only khata | Server khata (Phase 9, after the owner's setup) |
|---|---|---|
| Who can open the pay page | The browser that made the link | Any phone that scans the QR |
| Where the event is signed | In the browser, with a fixed demo value (not a credential) | On the server, with `MOCK_WEBHOOK_SECRET` |
| Where it is matched | reconcile.js in the browser | The same reconcile.js on the server (`/api/webhooks/mock`) |
| How the merchant's screen updates | Browser storage event between tabs | Realtime news of a new version, then a fresh read |

**Matching:** only an exact link reference settles on its own (T1), and only while that link is open, for no more than it still has due. A repeated UTR is a duplicate (T2). A spoken payment of the same amount gets the UTR attached (T3). A single customer whose balance equals the amount is a suggestion the merchant taps (T4). Anything else waits in Unidentified receipts (T5). See [Collections and auto-settlement](KHATA.md#collections-and-auto-settlement-phase-5).

**Reminders** are WhatsApp and SMS links that open the merchant's own app. The app never sends a message.

## Money going out: payouts

```
voice or typing ─▶ "Payout queued" preview ─▶ Good to go (pending approval only)
   ─▶ Payouts screen: tick lines ─▶ app PIN ─▶ mock rail (idempotency key = payout id) ─▶ signed notice ─▶ khata saves
```

- Voice can queue a payout but never approve or send one. "Approve" spoken or typed is refused.
- A shop on a Voice Split account approves only on the server: the owner, the device PIN, and an email code from the last 5 minutes.
- Money goes only to saved payee details entered on the Payouts screen, never to details heard by voice. New or changed details wait 24 hours.
- Limits: UPI up to ₹1,00,000; IMPS up to ₹5,00,000, then NEFT; ₹2,00,000 approved per India day.

See [Payouts with two-step approval](KHATA.md#payouts-with-two-step-approval-phase-6).

## What a real rail would need (not built)

- A provider account per merchant, with KYC done by the provider, and that provider's own webhook secret and signature format in place of the mock's.
- Real UTRs and settlement reports, so the T2 duplicate check covers bank-side retries.
- A durable payout store at the provider (the mock rail forgets on reload; the khata's own status checks still stop a second payment).
- Merchant login, owner roles and a passkey instead of the device PIN (post-hackathon, decision 11).
- UPI AutoPay through the provider's mandate APIs: the customer's approval in their own UPI app, the provider's pre-debit notification, and its retry rules. Phase 11 mocks the lifecycle (₹15,000 no-PIN limit, 24-hour pre-debit notice, pay link above the limit) on the Collect screen; see [AutoPay and reminders](KHATA.md#autopay-and-reminders-phase-11).

## What is never logged

Amounts, names, VPAs, UTRs, phone numbers and GSTINs. The server handlers log only a request id, status, stage and elapsed time.
