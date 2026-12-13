# Personal expense audit, 13 December 2026

Business and Khata development is frozen for this change. Their existing tests continue running as regression checks.

## Before and after

Baseline was production merge 2cffca48e06f297e31873674fae1bb2452073a57. The supplied Personal ZIP was extracted and run before edits. Its scripts and synthetic audio fixtures are preserved unchanged under test/fixtures/personal-audit, with a SHA-256 manifest checked by the automated suite.

| Supplied cases | Before | After |
| --- | --- | --- |
| Expense interpretation and corrections | 86/108 | 108/108 |
| Groups and invitations | 33/39 | 39/39 |
| Payments and balances | 28/40 | 40/40 |
| All commands | 147/187 (78.6%) | 187/187 (100%) |
| Technical checks | 27/27 | 27/27 |

Remaining command failure IDs are **none**. Remaining technical failure IDs are **none**. Successful cases include the audit's expected safe refusals. The observed cases contain zero unintended actions and zero silent financial mismatches. These observations do not establish accuracy for every possible utterance.

The original [before](before.json), unchanged-suite [after](after.json) and [summary](summary.json) include individual IDs and outcomes. Run the original runner from the repository root with the following command. The normal test suite also checks the manifest and executes all 187 commands and 27 technical checks.

    node test/fixtures/personal-audit/run.mjs .

## Corrections

- Coordinated purpose-first Hindi and Hinglish bills retain each amount, purpose, payer and stated participant scope.
- Remainder and percentage clauses are normalized before number interpretation. A rejected amount followed by an explicit replacement retains the affirmative amount.
- Hindi and Hinglish follow-ups resolve ordinal or purpose targets before changing one field. A purpose with two matches still requires a choice.
- Negated and hypothetical commands remain information or clarification flows. Negated group creation and invitation acceptance cannot prepare their opposite.
- Exact spoken handles support trailing punctuation and spelled digits. Hindi/Hinglish invitation markers no longer count as unexplained people.
- Receipts recognize sender-first and recipient-first forms, including an explicit UPI suffix. Repayments recognize “wapas diye”. An unqualified payment to someone asks expense or repayment. Recipient confirmation remains required.
- The new Pondicherry wording recognizes an omitted create verb. It retains the new group, expense total and named list. An unpunctuated list that could be a full name asks for separators. A missing expense purpose remains open.

## Contributions to one bill

Clear contributions to one explicitly named bill are reviewed as separate, labelled contribution entries and committed in the existing atomic batch. This implementation choice preserves the current single-payer ledger representation. Each contributor's payment is visible. Combined consumption shares equal the bill's deterministic split exactly. An integer matrix preserves both contribution row totals and participant column totals using BigInt intermediates. No new schema is required.

A conflicting bill total, missing identity or unclear same-bill wording asks for clarification. Changing a contribution's amount requires its exact shares to reconcile before confirmation.

## Additional verification

The new regression set covers 55 unseen command and arithmetic scenarios using different fictional people, amounts and purposes. It includes 1,000 generated contribution matrices and a 20-member case near the maximum supported total. The supplied audit adds 2,000 generated split cases. Five actual review tests exercise multilingual corrections, preservation of the other bill and one atomic contribution save. The new-group route is tested through the screen controller with zero writes before confirmation.

Chrome replays at 1440×900 and 390×844 use a synthetic microphone and controlled transcription. They cover the new Pondicherry route, repeated bills, Hinglish speech corrections, Hindi typed corrections, explicit contributions, denied microphone permission, invalid allocations, interrupted acknowledgements and stale reads. All 962 automated tests pass, including the original 686 regression tests. Syntax checks and the static build pass.

Physical iPhone microphone recognition, live Groq accuracy, and fresh cross-device production writes for this change remain unverified. The owner's recording confirms the previous existing-group chooser failure at about 38 seconds. The supplied transcript was replayed locally. No production changes were made for this audit.
