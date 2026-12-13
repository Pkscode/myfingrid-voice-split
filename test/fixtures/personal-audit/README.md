# VoiceSplit Personal · 13 December 2026

From this extracted folder use Node 22+ and the absolute root of your VoiceSplit checkout.

    node run.mjs /absolute/path/to/voice-split > rerun.json

An exit code of 1 is expected while cases fail. The runner prints a summary to stderr and writes all results to stdout. No server, accounts or secrets are needed. The CSV lists failures on ddf2b01. The JSON files include all cases on each snapshot.

| Snapshot | Expenses & edits | Groups | Payments | Total |
|---|---|---|---|---|
| Production b75239c | 86/108 | 28/39 | 28/40 | 142/187 |
| Candidate ddf2b01 | 86/108 | 33/39 | 28/40 | 147/187 |

Both snapshots passed 27 technical checks including 2,000 generated splits. The 187 command cases include safe refusals. A complete instruction that requires unnecessary clarification fails its usability expectation. Only the 36 matched expense scenarios per language are directly comparable. The suite uses transcripts, simulated UI and services, and synthetic test tones. It does not measure human speech recognition accuracy.

## Brief for the working agent

Prioritise the 22 failing expense and edit cases. Keep the payer, amount, purpose and participant set separate for each bill. Handle abbreviated multiple bills, exclusions, remainder, percentages, tips and corrections in English, Hindi and Hinglish. Clarify any ambiguous amount, allocation, speaker, member or bill before confirmation.

Resolve E29-HG, GR11, GR12 and GR25 before release. A hypothetical or negated instruction must never prepare the opposite action. Route repayments, receipts and balance questions separately. Protect recipient confirmation and prevent duplicate writes.

Use E01 as the reference. From zero balances, ₹900 dinner for all three paid by Priyansh plus ₹500 repairs for Piyush and Shivam paid by Piyush must give +₹600, −₹50 and −₹550. Changing only repairs to ₹600 must give +₹600, ₹0 and −₹600. Keep arithmetic in integer paise and the sum of net balances at zero.

Fix general behaviour, add regression tests and rerun the unchanged suite. Report failed IDs, regressions and actual device checks separately. Preserve existing approvals for releases.
