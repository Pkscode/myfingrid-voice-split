# Personal voice and invoice splitting

The target customer is a flatmate, trip organiser or restaurant group recording a real shared cost while other people are talking. Success means reaching an accurate review with little typing, preserving every amount and participant, then showing the same saved balances on each accepted member's device. Raw speech is evidence, not authorization to save or invite.

## Release scope

1. Keep Groq whisper-large-v3 for English, Hindi and Hinglish. Supply bounded member/item vocabulary, retain the original returned words, and preserve typing, denial/outage recovery and confirmation.
2. Bring scanned and spoken itemized invoices into account-shared Personal groups. Preserve invoice evidence with the expense and verify its totals and shares on the server.
3. Reuse the integer-paise split engine for equal, exact, percentage, ratio and remainder allocations on individual invoice lines. Taxes follow the selected scope and item subtotals. An unexplained mismatch blocks confirmation.
4. Let a conversation add lines, set the bill total and payer, allocate items, and correct a named line. A failed or ambiguous clause changes none of that turn's draft. Pending invitees cannot acquire a saved share.
5. Surface microphone startup blocks in diagnostics. Unclear group introductions must not silently become a financial action in another group.

## Market edge cases and release gates

| Situation | Required behaviour | Evidence |
| --- | --- | --- |
| Several bills and changing/omitted payers | Separate expense intents, preserve each participant set, clarify missing facts | Existing independent 187-case suite plus new unseen conversations |
| Exact, equal, percent, ratio, remainder and exclusions | Reuse deterministic paise calculations, reject inconsistent or incomplete allocations | Engine tests and generated reconciliation cases |
| Similar names, unknown names, handles, same-name dishes | One focused identity/line question, no fuzzy account linking | Name and duplicate-item tests |
| Four names but “three people” | Ask which people, never remove someone silently | Existing head-count fixtures |
| Tax-inclusive total, separate taxes, tips and discounts | Avoid adding included amounts twice, show scope and reconciliation | Invoice arithmetic cases |
| OCR quantity mismatch, blurry amount, unreadable photo, multi-page PDF | Visible check/mismatch, retain manual correction, explain page limits | OCR fixtures and browser checks |
| Person paid but did not eat | Keep payer separate from item consumers | Invoice and group balance tests |
| Vegetarian/alcohol assumptions | Show and correct preferences, explicit spoken allocation wins | Existing preference tests plus line overrides |
| Follow-up replaces a field | Preserve unaffected lines and allocations, invalidate an old confirmation | Atomic correction tests |
| Hypothetical, negated, contradictory or repayment language | Ask or refuse; do not create an unintended item, member or settlement | Safety fixtures |
| Duplicate tap, timeout after commit, stale membership or second-device edit | Reuse request identity, validate group/revision version, retain failed draft | Existing SQL and browser retry tests |
| Microphone denied, no audio, service unavailable, backgrounded phone | Explain actual capture state, preserve text/draft, cancel stale responses | Speech, startup and browser fixtures |
| Shared invoice evidence changed independently of shares | Reject on client/server and retain the review | Receipt provenance tests |
| Receipt contains instructions, UPI details or payment QR | Treat OCR content as data, never execute it or auto-report payment | Existing OCR prompt/validation and payment gates |
| Foreign currency, refunds, multiple payers on an invoice, giant or combined invoices | Require an explicit supported flow or clarification; never convert, net or invent a share | Safe refusal cases, documented limits |

## What remains a measured claim

Automated transcript, OCR and synthetic-microphone tests do not measure recognition on a noisy iPhone. Report actual language/device results separately. Keep the working invitation-to-balance and recipient-confirmed settlement flows. Business/Khata development stays frozen. Do not promise universal language understanding or infer successful payment from opening a UPI app.


## Current boundaries

The unchanged independent audit passes 187/187 commands and 27/27 technical checks; that measures supplied text, not live acoustic recognition. A stronger text model must be benchmarked on the same unseen conversations before selection. Current shared routes are deterministic and bypass the legacy text-model fallback; widening that fallback is a separate architectural change, not achieved by changing a model name.

This release retains one invoice payer, INR, at most 80 item lines, bounded charges and 800 characters per turn. Read each charged line total; unit-price multiplication, refunds and currency conversion need clarification/manual supported flows. Invoice editor work is in memory until it reaches the recoverable shared review. PDF scanning reads only page 1. No new production schema or secret is required. Physical Safari/noisy multilingual measurements and the first-time voice/manual timing remain open.
