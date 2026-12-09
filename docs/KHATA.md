# Business Khata: ledger rules

How the Business mode ledger calculates. The code is in `public/khata/`; the design is section 5 of [ENGINEERING_PLAN.md](ENGINEERING_PLAN.md). Phase 3 built the engine and the Khata home screen. Voice entries arrive in Phase 4.

## Who owes whom

- Every customer or vendor (a "party") has one balance, in integer paise.
- **Above zero:** they owe the shop. It is counted under **Lena hai**.
- **Below zero:** the shop owes them. It is counted under **Dena hai**.
- The balance is always the sum of the effects of that party's entries. Every load checks this again.

| Entry | Effect on the party's balance | Starting status |
|---|---|---|
| `credit_sale` (udhaar given) | + amount | open |
| `payment_received` (jama) | − amount | posted |
| `purchase_credit` (udhaar taken) | − amount | open |
| `payment_made` | + amount | posted |
| `expense` | none (a vendor tag is optional) | posted |
| `adjustment` (discount or write-off) | towards zero, on the side named | posted |
| `reversal` | minus the original's effect | posted; the original becomes `void` |

## Settling udhaar

- **Allocations:** each record says how much of a payment or discount went to which udhaar entry.
- **Each payment settles only its own side:**
  - Money received settles credit sales.
  - Money paid settles credit purchases.
  - A party marked "both" keeps the two sides separate.
- **Order:**
  - Entries tied to the payment (`targets`, used by payment requests from Phase 5) come first.
  - Then oldest due date first. Udhaar without a due date counts as due on the day it was given.
  - Ties go to the older entry.
- **Statuses:**
  - `open`: nothing paid yet.
  - `partially_settled`: some of it is paid.
  - `settled`: fully paid. `settledOn` records the date.
- **Advances:**
  - Money beyond what is owed stays unapplied and counts as an advance. The balance goes past zero.
  - The next udhaar on that side uses the advance up automatically.
  - So a side never has both open udhaar and unapplied money.
- **Discounts:** a discount can be at most what is still due, so it never becomes an advance. "Purana hisaab clear" with a shortfall is a payment plus a discount, saved together.
- **Limits:** an allocation never exceeds its payment or its udhaar. The randomised tests check this and the balance rule after every save.

## Reversals

- History is never edited. A reversal is a new entry that names the original.
- It must have the same party and amount as the original.
- Saving it:
  - marks the original `void`;
  - removes that entry's allocations;
  - settles again, so freed money moves to other open udhaar or becomes an advance.
- A reversal can't be reversed.
- Udhaar that has a discount on it is reversed only after the discount.

## Saving

- One save holds 1–5 entries, plus up to 5 new customers or vendors, applied together.
- The request id makes a retry harmless: the same request never posts twice.
- **Preview:** `previewKhata` shows exactly what a save would store, with balances before and after.
- **Version check:** each party has a version. A save names the versions its preview saw. If a touched party changed in between (for example a payment arrived), the save stops: "Balance changed since preview. Review again."
- **LocalKhataStore:**
  - Keeps the khata in `localStorage` under `myfingrid-voice-split:khata:v1`, separate from the personal ledger.
  - Re-reads storage before every save. Another tab's change blocks the save only if it touched the same party.
  - A saved khata that can't be opened is kept unchanged, and saving pauses until it is reset.
- **Loading:** replays every entry from zero. Balances, statuses, settlements and settlement dates must all match what was stored.

## Due dates

All in India time. The app works out the date; the AI only quotes the phrase (`due-dates.js`).

| Said | Due |
|---|---|
| "15 din baad", "pandrah din mein", "in 15 days" | today + 15 |
| "agle hafte", "2 weeks" | + 7 days per week |
| "do mahine baad", "agle mahine" | same day, months later (31 Jan + 1 month → end of Feb) |
| "mahine ke end tak", "end of the month" | last day of this month ("agle mahine ke end" → next month's) |
| "5 tareekh", "by the 5th" | the next 5th |
| "23 Dec", "23/12" | that date, next year if it has passed |
| "kal tak", "parso tak" | + 1, + 2 |
| "Diwali tak", "Holi se pehle" | the app asks |

## Demo data

**Demo Kirana Store** is fictional. Its dates are set relative to the day the demo is first shown. The data is not saved until the first entry.

| Party | Balance | Why |
|---|---|---|
| Sharma Traders | ₹32,000 lena hai, overdue | "+₹15,000 udhaar" shows ₹47,000 after, as in the plan |
| Ramesh | ₹5,200 lena hai, overdue | "4,500 aaye, purana hisaab clear" asks about the ₹700 left |
| Pooja Stores | ₹4,500 lena hai | today's udhaar and UPI payment, for Aaj Ka Hisaab |
| ABC Distributors (distributor) | ₹30,000 dena hai, due in 5 days | covers "Distributor ko 25,000 settle karna hai" |
| Raju Transport (transport) | settled | "Transport wale ko 1,200 cash diya" is an expense |

## Voice and typed entries (Phase 4)

One sentence becomes one proposed entry. The rule parser (khata-parse.js) runs first; Groq is asked only when the rules can't produce a complete entry and AI is configured. Both paths give the same draft, so the same questions and checks apply.

Tense decides the intent:

| Words | Entry |
|---|---|
| "X ko … udhaar diya", "maal diya", "gave on credit" | Udhaar diya (credit sale) |
| "X se … aaye / mile / jama", "X ne … diye", "received from" | Jama (payment received) |
| "X se … maal liya", "bought on credit" | Udhaar liya (purchase on credit) |
| "X ko … diya" with no "udhaar" | Customer: udhaar diya. Vendor: paid against dues if you owe them at least that much; an expense if you owe them nothing; otherwise the app asks |
| "kiraya", "bijli", "chai-paani", "salary" with an amount | Expense |
| "X ko … dena hai / karna hai / bhej do", "need to pay" | Payout request (queued for approval; no ledger change, vendors only) |
| A name and an amount, no verb | The app asks: diya, liya, aaya ya dena hai? |

Who it is for, in this order: exact name or alias (honorifics such as ji or bhai removed), a vendor role tag ("transport wale", "distributor"), sound-alike suggestions you must tap, then **New customer: X** or **New vendor: X**.

Questions the app may ask before the preview:

- **Hisaab clear mismatch:** "purana hisaab clear" when the amount is less than what's due offers Discount ₹X, Keep ₹X due or Edit amount. A discount is saved as a separate adjustment entry. More than what's due offers keeping the extra as an advance.
- **Due date:** festivals ("Diwali tak") and unreadable phrases ask for a date (7 days, 15 days, end of month, or no due date).
- **One amount at a time:** two amounts in one sentence ask which one this entry is.
- **Repeat:** the same party, amount and type within 10 minutes asks "Add again?".
- **AI doubt:** a field the model marked uncertain is asked about, never assumed.

The preview shows the amount in figures and Hinglish words ("₹15,000 · pandrah hazaar"), the party, method, due date, discount, what it settles, any advance, and the balance before and after. Entries of ₹1 lakh or more need an extra tick. Unclear speech gives a tentative preview whose button reads **Words are correct · Good to go**; a spoken "good to go" can't accept unclear words. If the balance changed in another tab, the preview is rebuilt with "Balance changed since preview. Review again."

"Pichli entry galat thi" previews a reversal of the latest voice or manual entry; saving marks the original void and undoes its settlements. QR codes, payment links and reminders reply that they come in the next update.

What the AI receives in Business mode: the words and today's India date only. No customer names, balances or merchant details are sent. The model's due date, amount and method are not trusted: the app reads them again from the words (K error codes in docs/COMMANDS.md).
