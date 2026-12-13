# Shared groups and username invitations — verification

## Finale reliability branch · 12 December 2026

The baseline was production commit `9f85596` from PR #51. The verification below covers the proposed branch. The production deployment was inspected read-only at 1440×900 and 390×844. On desktop, the sidebar showed three fictional device groups while the directory listed two account groups. Activity showed four device expenses under a description that implied all groups. The signed-in phone layout also displayed a fictional-data notice above real groups.

| Reproduced before | Cause | Verified on the branch |
| --- | --- | --- |
| ₹900 dinner plus ₹500 snacks became one ₹900 expense. A leading purpose or “yesterday” created an extra row. | A payer token could create a boundary by itself, while a second amount with an omitted payer could remain in the description. | Independent bill clauses retain amounts and roles. A date or purpose prefix stays with the bill. Ambiguous contributions need clarification. |
| 70% + 50%, or ₹500 + ₹700 on a ₹900 bill, could yield a confirmable equal split. | The shared adapter lost the attempted allocation. General edits also cleared an error. | Invalid allocations remain editable and block the entire submission. Correcting 70/50 to 70/30 yields ₹630 and ₹270. |
| “Piyush owes 500 and Shivam owes the rest” opened balances inside an Uber expense. | Routing relied on “owes” regardless of its role. | Both Uber phrasings open an ₹850 expense split ₹500/₹350. A balance question opens balances. A direct payment to a person asks which flow to use. |
| A spoken correction, exclusion or bare Hinglish amount could be lost. | The parser expected rigid cue words, order and currency markers. | The fixtures cover numeric and spoken rupees, yesterday in IST, named exclusions, conflicting instructions, tips, ratios and corrections. Contradictions block confirmation. |
| Different account handles and spoken names made errors hard to remedy. | Group identity could be unresolved with limited in-place recovery. | Display names and @handles resolve to membership IDs. Unknown names and duplicate names require a joined-account choice. Pending invitees can stay in a draft. |
| Reviewing again could discard a manual change. The review lacked a batch balance preview. | The screen rebuilt a financial form without retaining the active transcript and its edits. | What I heard, Edit words, Update review and Speak again work in one group. A correction updates its row. The summary shows shares, signed impact and available current/projected balances. |
| Failed voice capability checks persisted until reload. Main voice could start before groups loaded. A failed balance refresh hid a successful write. | Rejected configuration promises were cached, and a missing group list looked like an empty directory. | Explicit retries probe again, and a delayed shared directory blocks Home capture. Acknowledged writes and failed reads have separate messages. Lost responses reuse the original request. |
| Device balances and activity appeared to belong to the signed-in account. | Sidebar and Activity read a different ledger from the shared directory. | One membership-scoped list response supplies account group positions, pending confirmations and recent activity. Local groups and expenses are labelled and collapsed. |
| Negative Business receipts could be confirmed, a ₹1,000 request could become ₹32,000, and yesterday’s report could include today. | Non-entry speech reached financial parsing, explicit collection amounts were dropped and the summary defaulted to today. | The Business suite checks both parser and AI entry guards, amount-specific simulated collection and IST reporting windows. |

### Reproduce the checks

Run `npm run check`, `npm test` and `npm run build`. The isolated Postgres command below exercises permissions, idempotency, concurrent writes, report/confirm transitions and the new account overview. From the repository root, the optional `node scripts/verify-finale-browser.mjs` uses an installed Chrome and Playwright. If Playwright is installed outside the project, set `PLAYWRIGHT_MODULE` to its absolute module entry. The script starts its own loopback server and uses fictional accounts and intercepted service responses.

Chrome passed the English, Hindi and Hinglish review at 1440×900 and 390×844 using its synthetic microphone and controlled transcription. The harness checks the exact group, two-expense review, second-bill correction, denied microphone fallback, zero writes on invalid splits, lost save acknowledgement and successful retry. It checks both document and dialog width. A separate two-session rehearsal verified that ₹50 reported stays pending, receipt confirmation changes both ledgers once, and a failed refresh gives a read retry after an acknowledged write. The QR opt-out disclosed no payment details.

The new build still needs physical iPhone Safari and desktop microphone testing with unfamiliar voices, a fresh two-account live read after rollout, and a first-time voice versus manual timing. Historical production checks below apply to their recorded releases.

### Release and rollback

1. Review the branch, database permissions and CI before owner approval. The new migration installs one read-only SQL function. Existing financial tables and stored entries need no conversion.
2. With approval, apply `supabase/migrations/20261212090000_personal_account_overview.sql` to the intended project, then release the tested commit. The older app can use its existing list RPC throughout.
3. On two consenting accounts, check the joined group list, run the dinner/repair scenario in a fresh group and confirm the fictional ₹50 report. Verify an unjoined account cannot see the group's activity. Run physical microphone and timing checks.
4. To roll back, restore the previous app release. The owner can then run `drop function if exists public.personal_account_overview(text);`. With a missing overview RPC the new server can also fall back to the original group directory, where individual groups expose their activity.

## Finale release evidence · 12 December 2026

Shared expenses and recipient-confirmed settlement are live on [Voice Split](https://voicesplit.myfingrid.com/). Both migrations were applied to the Mumbai database. GitHub ran the database and Docker checks for the [expense release](https://github.com/priyanshty19/myfingrid-voice-split/actions/runs/48948639411) and the [settlement release](https://github.com/priyanshty19/myfingrid-voice-split/actions/runs/48948856450).

| Check | Observed result |
| --- | --- |
| Invitation | A signed-in desktop account invited an exact username. The iPhone account accepted. Both showed two joined members after reload. |
| Editable live batch | Typed words produced two expense rows in the shared practice group. Switching the ₹500 repair between two participants showed ₹250 each. Switching it back showed one ₹500 share. |
| Confirm and reload | One confirmation saved the ₹900 dinner and ₹500 repair. The desktop still showed both entries and a ₹50 debt after a fresh page load. |
| Payment report | The debtor reported ₹50 in the practice group. The report became pending and the ₹50 debt remained visible. |
| Three-member example | Isolated PostgreSQL verified +₹600, −₹50 and −₹550. After the recipient confirmed ₹50, the nets were +₹550, ₹0 and −₹550. |
| Retry | Two overlapping database connections submitting the same batch wrote it once. A controlled UI check lost the reply, reopened the review and retried the exact same request. |
| Voice | Controlled English, Hindi and Hinglish words reached the correct two-bill review. The live desktop batch used the typing alternative. Physical microphone and first-time timing results are recorded separately when observed. |

The practice group used two consenting accounts. The three-member fixture uses fictional test identities. No funds were transferred.

## Original invitation rollout

## Implemented story

Signed-in, onboarded account → group/create or captured/typed command → exact @username lookup → editable group/invitation review → Good to go → Clerk-verifying API → transactional Postgres RPC → group/invitation list. The invitee explicitly accepts before membership or group access. Every voiced username stays in review until resolved or explicitly removed, including when one lookup fails; a late result cannot restore a removed person. Active members can invite; inviter/owner can revoke. Membership keys are profile UUIDs, not mutable usernames. No expenses or UPI fields are stored in these group records.

## Automated checks

- `npm test`: full suite, including shared rules/voice/client, strict Clerk-bound endpoint, DOM-controlled review and account-switch tests.
- `npm run check`, `npm run build`: all JavaScript syntax and static asset build, including existing secret-output scanning.
- `npm run owner-sql`: generated owner migration/check files stay synchronized; unit tests enforce placement and byte parity.
- Isolated local Postgres 17: installed the existing profile migration and `20261211192312_shared_personal_groups.sql` into a fresh local-only database, then ran `npm run test:groups:db`.
- Real SQL checks cover exact lookup shape, pending/incoming visibility, active-member invite permission, stranger rejection, accept/decline, repeat request receipts, conflicting request bodies, stale versions, revoked/expired invitations, handle changes, capacity including pending seats, atomic failed creation, lookup limits, and revoked anon/authenticated table/RPC access. The SQL lifecycle fixture rolls back.
- Separate overlapping Postgres transactions confirm a duplicate create request yields one group, one owner membership and one set of events. The script cleans only its fictional fixture in an isolated loopback database and refuses remote hosts.
- GitHub CI adds a dedicated Postgres 17 job for these real SQL checks, alongside the existing Node 22 and credential-free Docker Compose checks.

To reproduce in a fresh **isolated** local Postgres database (the roles may already exist in a shared local server):

```sh
export PERSONAL_TEST_DATABASE_URL='postgresql://YOUR_LOCAL_USER@127.0.0.1:55439/YOUR_ISOLATED_TEST_DATABASE'
psql "$PERSONAL_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -c 'create role anon; create role authenticated; create role service_role bypassrls;'
psql "$PERSONAL_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261210120000_profiles.sql -f supabase/migrations/20261210130000_profile_upi.sql -f supabase/migrations/20261211192312_shared_personal_groups.sql -f supabase/migrations/20261212073021_shared_expense_ledger.sql -f supabase/migrations/20261212073728_shared_settlements.sql -f supabase/migrations/20261212090000_personal_account_overview.sql
npm run test:groups:db
```

The real production service secret is never needed for these tests. Do not point test setup at production; roles and migrations are deliberately installed into a fresh fixture database.

## Browser observations

A temporary local harness used the actual shared screen modules, HTML and CSS, with explicitly fictional accounts and a simulated fetch response. Chrome desktop successfully completed create → exact lookup → member chip → Good to go → switch fictional account → invitation review → accept → group shows two joined members. The 390×844 phone viewport showed the Hindi group review with a selected account, a visible Good to go action, 374px dialog width and no horizontal document overflow. Hinglish words produced the same review and cancellation left the saved fixture group unchanged. Browser console had no errors. The viewport override was reset.

The unmodified normal app entry also loaded on a separate key-free local server without console errors. Sign in showed the unconfigured-preview explanation and did not open an unsigned workspace.

These browser observations test UI rendering/handoff with controlled words and API fixtures. They do **not** verify real microphone recognition, Clerk login, Supabase production writes or physical phone behavior for this new feature.

## Original membership release checklist (historical)

1. Owner-authorized migration in the dedicated Mumbai Supabase project; use the reviewed owner SQL and rolled-back checks. No production schema was changed during this PR.
2. Deploy the reviewed commit and verify `/api/personal-groups` with real Clerk sessions on the canonical production hostname. Preview/local domains need appropriate development keys; never copy live secrets into browser code or weaken origin validation.
3. Two consenting real accounts and two devices: exact username invite, pending denial, acceptance and group availability after reload. Verify stranger and revoked-invite rejection. Check an account switch and offline retry.
4. Actual English, Hindi and Hinglish microphone examples on desktop Chrome and iPhone Safari/Android where available. The existing recorder/consent/tap-to-stop is reused; only handoff into the new review changed. A model/microphone result never saves or sends an invitation alone.
5. Shared expenses, pending-person expense drafts, legacy migration, settlements and recipient QR belong to later PRs. Compound expense/payment words are preserved and blocked in this membership-only review, not partially saved.

### Hindi create-and-split rehearsal, 13 December

The iPhone transcript put two friends before “ग्रुप का नाम रहेगा गोआ”. The previous review selected “बनाना है शौरया”, accepted zero invites, and missed both rupee amounts. The group review now prompts for each spoken friend's exact account and previews the ₹500 meal and ₹100 taxi. Eating the meal identifies its participants. Its payer remains open. The creator paid the taxi and all three share it. Confirmation creates invitations and retains the structured expense drafts for the creator in the same browser tab. Posting the expenses requires accepted participants and separate ledger confirmation. The UI regression exercises the capture-to-confirm path with fictional accounts. The reported production lookup error still needs a signed-in device retest.

The PR preview includes `/hindi-review.html` for iPhone rehearsal with fictional @shaurya and @piyush accounts. Choose **Review words** to replay the supplied transcript, or **Speak in Hindi** to use the device’s browser recognition. This page uses the app's shared group and ledger review controls with an in-memory account service. Refreshing clears its entries. Only this branch’s Vercel Preview build includes the page. The main app continues to enforce its standard sign-in requirements.

The Bangalore trip regression uses the owner's mixed-script words through the actual controlled Chrome recording flow at both viewports. It expects a **scaler** creation review and ₹1,000, with four unresolved account links and a focused question about the three-person head count. Payer and participants stay open for explicit review. The isolated preview offers **Try the Bangalore command** to reproduce this without a fresh recording.

### Corrected names and additional people

The screenshot cab command opens named account matches above the expense fields and retains ₹1,000. After explicitly linking Hemang to a joined account, the payer selector and participant labels show that review name beside the account's exact handle. The test edits the spelling again and verifies the updated label and retained draft. Another regression adds Shaurya to the words and verifies that the invitation action targets the existing group, keeps the expense draft and issues zero writes before confirmation.

Mixed speech presentation now uses Roman Hinglish. The edited-word regression checks a screenshot-style cab command, alters the displayed name and amount, updates the review and verifies both changes without financial writes. Romanization is deterministic and names remain editable before account matching.

## Provisional participant review · 13 December 2026

Expense recording is now separate from invitation acceptance in the proposed migration. Isolated Postgres checks save the ₹900 dinner/₹500 repair batch while both invitees are provisional; the transfer plan is +₹600/−₹50/−₹550. Accepting preserves the participant ID and every revision. The newly joined debtor reports ₹50 and the recipient alone confirms it. Decline, expired acceptance, reinvitation, revocation, cross-group IDs and deletion with financial history are checked. Overlapping save/acceptance and duplicate acknowledgement retries retain exactly one expense and stable IDs.

A fresh database upgrade fixture also passed with one accepted, one pending and one expired invitation: accepted IDs were unchanged, only the live pending invite gained a provisional ID, and the directory worked without the optional account-overview function (matching production's migration inventory).

The separate `scripts/verify-membership-browser.mjs` check uses real Chrome, synthetic microphones and fictional API responses. It exercises provisional recording, labelled shares, the absence of payment CTA, and an edited draft refreshed after acceptance. These checks do not establish physical iPhone microphone accuracy or a real two-account production financial result. Production migration/release requires the owner's specific approval.

## Group recovery after V8 rejection · 13 December 2026

`node scripts/verify-group-recovery-browser.mjs` (with `PLAYWRIGHT_MODULE` when needed) exercises English, Hindi and Hinglish recordings through actual Chrome's synthetic microphone. The fictional interpreter deliberately returns HTTP 422/V8. The group candidate, exact account link, total, purpose and named ratio remain visible; editing the amount preserves the linked account and manually edited group name. A damaged creation verb needs an explicit new-group confirmation. After deliberate group creation, only the unstated payer is missing. Choosing it and confirming saves ₹70 and ₹30 once.

The check passed at 390×844 and 1440×900. The existing full browser rehearsal passed those sizes too. Provider output and speech words are controlled fixtures, so this does not measure physical microphone recognition or live Groq accuracy. Node tests additionally cover conflicting/reversed/unknown share assignments, different totals and weights, negative/hypothetical membership commands, a deferred native close event and stale close events. No production ledger or diagnostic data is copied into the tests.
