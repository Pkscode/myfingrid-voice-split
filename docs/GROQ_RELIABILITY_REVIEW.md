# Groq model selection and Personal reliability review

Updated 13 December 2026. PR #56 is merged and verified live. The reliability follow-up adds a dedicated shared interpreter, bounded recovery and an executed protected-Vercel comparison using the existing server-side secret. Business/Khata remains frozen. No production quota or database schema is changed by this follow-up. The measurements and release state below distinguish new branch behavior from the live PR #56 build.

## Decision

Keep **whisper-large-v3** for transcription. Select **openai/gpt-oss-120b** for the new shared Personal extraction contract, with 20B as a single bounded availability fallback. The complete two-phase 60-case multilingual comparison favored 120B: 44/60 observed validated-and-accurate decisions versus 27/60 for 20B in the revised-contract phase; final source-guard offline replay gives 49/60 versus 29/60. These include deterministic safety prechecks and do not establish 95% automatic extraction. Legacy Personal and frozen Business retain their existing 20B contract. The optional Qwen image reader is unchanged.

No model can promise correct interpretation of every conversation. Source checks and editable recovery remain necessary: a model cannot save money or membership, infer account links or confirm payment receipt. See the executed benchmark section for measured limitations rather than assuming parameter count guarantees accuracy.

## What actually failed

The inspected Hindi attempt returned HTTP 200 from Whisper, with damaged destination, member names, group nouns and money wording. The client received those words. Its group router failed to recognize the declaration, then its financial router opened an existing-group picker. No save event was recorded.

The inspected English attempt returned its entire group-and-expense sentence successfully. The shared router selected creation but returned a blocked, empty group review because its grammar rejected the compound expense. Both manual word updates reached the same rejection. These are distinct failures: transcription quality in the first case, and application interpretation/routing in both. There is no evidence in the English trace that the text language model proposed a bad group.

## Reliability branch code path

```mermaid
flowchart TD
  A[Microphone] --> B[Groq Whisper Large V3]
  B --> C[Returned words and private diagnostics]
  C --> D{Shared Personal command}
  D --> E{Complete deterministic result}
  E -->|Yes| I[Editable review]
  E -->|Incomplete group story or expense| G[Dedicated shared interpreter]
  G --> H[Intent and source checks; retain known fields]
  H --> I
  G -->|Unavailable or rejected| M[Retained editable details and focused questions]
  M --> I
  I --> J[Good to go and authoritative server validation]
```

Whisper runs before text parsing. Shared corrections, payments, balances, confirmations and invoice allocations remain deterministic. Complete shared rule results avoid an extra model call. Unsupported Home financial/group stories now reach `shared_personal` instead of being silently consumed by an existing-group chooser. The legacy optional interpreter remains a separate contract. Group/account identity and all arithmetic remain outside the model.

Photo/PDF input separately goes to Qwen through `lib/receipt-reader.js`; the deterministic receipt engine allocates its extracted lines. Only PDF page 1 is currently rendered. The image reader does not authorize payment or membership.

## Model shortlist

| Role | Candidate | Assessment for Voice Split |
| --- | --- | --- |
| Speech | whisper-large-v3 | Keep. Groq recommends it for error-sensitive multilingual tasks. Known names/item spellings can guide recognition; they cannot repair missing speech reliably. |
| Speech challenger | whisper-large-v3-turbo | Speed/cost alternative, not the expected accuracy upgrade. Evaluate separately if latency becomes the bottleneck. |
| Complex interpretation | openai/gpt-oss-120b | Lead candidate to benchmark: production availability and strict structured output support. Assess group-plus-expense stories, omitted payers and corrections, not general math/coding rankings. |
| Current text baseline | openai/gpt-oss-20b | Keep as measured baseline. Faster published throughput and lower token pricing; it may still win on short explicit commands. Do not send every turn through two models. |
| Multilingual/vision challenger | qwen/qwen3.8-27b | Supports text/images and structured output. Useful challenger for mixed-script extraction and OCR; preview status prevents treating it as the sole dependable path. |
| Other catalog options | Llama, Muse Spark Open, MiniMax | No current reason to prioritize: catalog access/status and strict-schema suitability matter more than parameter count. Some currently require enterprise access; do not assume they are available on this free account. |

Sources: [Groq speech guidance](https://console.groq.com/docs/speech-to-text), [production and preview catalog](https://console.groq.com/docs/models), [120B model card](https://console.groq.com/docs/model/openai/gpt-oss-120b), [20B model card](https://console.groq.com/docs/model/openai/gpt-oss-20b), [Qwen model card](https://console.groq.com/docs/model/qwen/qwen3.8-27b).

Strict JSON ensures shape, not truthful amounts, correct names or complete transactions. Both OSS candidates support it. Qwen also now appears in the strict-support list, while our existing image handler uses best-effort output. Changing that handler needs schema compatibility checks; it is not automatically an accuracy improvement. [Structured-output guarantees and limits](https://console.groq.com/docs/structured-outputs).

## Architecture required before a model upgrade helps

1. Use one Personal command coordinator for shared creation, expenses, invoice allocation and follow-up corrections. Pass the selected group explicitly. A recording inside a group must retain that group unless the user deliberately changes context.
2. Keep deterministic fast paths for explicit, fully consumed commands and navigation. A parser recognizing the word “group” is insufficient to consume a complex financial story. Route incomplete/unsupported compound narration to the interpreter rather than an unrelated group picker or a permanently blocked form.
3. For complex new commands, extract a structured proposal with literal source evidence, not a rewritten command string. Preserve every amount and named person; unresolved fields remain unresolved. A group introduction may supply the member scope of a following expense, with explicit source linkage.
4. For corrections, propose a targeted change against the draft revision and identified expense/item. “Second bill 600” changes only its amount. Unknown targets ask one question. Invalidate old confirmation when words, people, amounts or versions change.
5. Resolve accounts outside the model. Exact handles and explicit person-to-account selections are authority; a sound-alike suggestion never grants access. “I” is the signed-in member. New invitees' expenses remain drafts until acceptance.
6. Run source completeness, amount/role, negative/hypothetical intent, currency and identity checks, followed by deterministic integer-paise allocation. Every expense must reconcile; every group must sum to zero. If parser and model disagree on payer, amount or participants, ask rather than choose silently.
7. Keep one editable review and one acknowledged, idempotent confirmation. The model cannot save, invite, confirm payment receipt or clear a pending error. Recipient confirmation remains authoritative for settlements.

The shared path deliberately has its own described schema and prompt. It does not reuse the legacy prompt’s permissive new-group defaults. Missing participants/method remain unresolved; exact account selection, invitations and accepted membership are independent gates. Follow-up corrections and settlement intents are not represented as newly generated expenses.

## Failure recovery is a product requirement

| Failure | Required experience | Current gap or protection |
| --- | --- | --- |
| Mic denied or unsupported | Explain why; offer typing and manual entry immediately in the same context | Existing paths and tests cover denial; no generic “AI failed” diagnosis |
| No usable speech / poor transcript | Keep original words, permit edit or another recording; ask only about unclear facts | Bounded name hints added locally; raw audio is not stored |
| STT network failure | Offer retry of the same recording while still in memory, or type/manual without starting over | Implemented for Personal: one memory-only blob, 120-second retention, at most two explicit retries; context/spelling hints stay fixed. Edits, close, sign-out and hiding clear it |
| Interpreter timeout, invalid proposal or 429 | Preserve confirmed fields and all other rows; open manual edit; make retry optional | Shared review opens immediately; manual continuation cancels pending AI. Availability failures permit one alternate-model attempt; semantic rejection and 429 do not fan out |
| Several unknown names | Resolve one at a time while keeping group/expenses; never silently remove one | Exact-account linking exists; a corrected English self-name path is fixed locally |
| OCR ambiguity or invoice mismatch | Keep readable lines; flag uncertain amount; allow edit, read the remaining lines by microphone or rescan; block final save until reconciled | Local invoice changes preserve flagged lines and enforce exact reconciliation |
| Unchecked final consumer | Keep an empty explicit selection and ask who shares it | Local fix prevents automatic participants being restored |
| Offline before confirmation | Keep an account-scoped draft and report unsaved state; do not claim shared sync | Both shared final reviews and structured pre-review invoice editors recover in account/group-scoped session storage in the same tab; raw audio/words are excluded from invoice-editor recovery |
| Save response lost | Show unknown outcome; retry exact request ID; do not create a new transaction | Existing idempotency/version guards, SQL concurrency and browser tests |
| Saved but refresh fails | Say saved; retry loading balances independently | Existing shared ledger separates these outcomes |
| Session expires or account switches | Preserve only permitted owner drafts; stop stale callbacks and require sign-in | Existing cancellation and actor checks; re-auth recovery needs venue testing |
| First-time user does not understand recovery | Put Edit details / Type instead / Retry next to the failed field; show retained amount and people, not infrastructure messages | Needs first-time usability testing, not a model benchmark |

Manual fallback cannot confirm a shared write without authentication or network access. It must let the user prepare and retain a draft until those recover. Same-provider model switching does not protect against a Groq-wide outage. Cross-provider fallback would require a separate integration and consent assessment; do not imply it exists.

## Capacity and cost

Read-only inspection of the deployed quota function confirmed **100 global calls/day, 20 global calls/minute, 30 calls per guest/day and 6 calls per guest/minute**. Transcription, interpretation and scanning reserve from this same allowance. Once a normal voice command uses two stages, 100 calls permits at most 50 such attempts before scans or retries. This application limit is separate from Groq's provider limits and can cause rejection even when the selected model has capacity. No quota change was made.

Groq publishes organization-level limits with request, token and audio buckets. Switching models cannot be assumed to reset capacity; handle Retry-After and exact account limits. Do not automatically fan out all recordings to several models. [Groq rate limits](https://console.groq.com/docs/rate-limits).

At current published token prices, an illustrative 3,000-input / 1,000-output token interpretation costs about **$0.00170 on 120B** versus **$0.00087 on 20B**. That is $1.70 versus $0.87 per 1,000 such calls. It excludes retries, additional billed reasoning/output and transcription/images; actual token usage must be measured. These are paid usage illustrations, not guarantees of free-tier availability. [120B pricing](https://console.groq.com/docs/model/openai/gpt-oss-120b), [20B pricing](https://console.groq.com/docs/model/openai/gpt-oss-20b).

## Benchmark and release gates

Do not select from generic leaderboard scores. Use the same frozen prompt, schema, validator, account context and output budget for 20B and 120B; include Qwen as a challenger. Compare OSS low and medium reasoning on the difficult subset. Rejected or truncated model outputs count as failures to reach review, even if safely rejected.

- Run the unchanged 187-case audit and technical checks before/after every integration. Its current passing result is rule/controller coverage, not proof of live model accuracy.
- Add at least 60 held-out conversations, balanced across English, Hindi and Hinglish, including ordinary beginner phrasing, missing payer, contradictory head count, two/three bills, contributions, GST/discounts and corrections. Freeze expected fields before running models. Prevent prompt/example overlap.
- Separately record at least 30 consenting human audio clips across iPhone Safari and desktop Chrome, with quiet/noisy conditions. Score critical name/amount/payer/participant recall separately from general word error rate. Do not publish private clips or stored transcripts.
- Score exact end-to-end expense count, all monetary values, payer/participants, group intent, correction preservation, safe clarification and final balance invariants. Track omitted people/amounts and unsafe proposals, not just valid JSON or a model's self-reported confidence.
- Inject provider 429/5xx/timeouts, malformed/truncated output, mic interruption, account expiry, failed draft storage, lost save acknowledgment and duplicate taps. Verify a user can reach a valid manual review without repeating unaffected details.
- Suggested release targets: at least 95% accurate command handling with per-language results; 100% reconciliation in all generated/adversarial tests; zero observed unintended financial/membership actions; successful manual recovery in every applicable injected failure. Record real p50/p95 end-to-review latency, correction count and completion time. Finite tests cannot prove universal zero error.

The measured comparison executes inside protected, unaliased staged Vercel deployments. The existing production Groq secret never leaves Vercel. A separate expiring-token evaluation endpoint does not call ledger APIs and is absent from the product branch. Its temporary access variables and staged deployments are removed after evaluation. Results include exact field scores and source-validation rejections, not merely successful HTTP/JSON responses. These are text-model measurements, not microphone transcription accuracy.

## Executed comparison · 13 December 2026

Froze 60 fictional conversations before the first run: 20 each in English, Hindi and Hinglish; 36 expense commands, six group-plus-expense commands and 18 negative/payment/enquiry/correction safety intents. Each model saw the same context, temperature 0, low reasoning, 3,000 output-token budget and strict schema in each phase. The second phase added semantic field descriptions and deterministic safety/source guards; it is a development comparison on the same set, **not an untouched holdout or a statistical accuracy guarantee**. Account links, money calculation and saving were outside the models.

| Model | Initial validated + exact fields | Described schema + guards, observed | Final guard offline replay | Accepted-response p50 / p95 |
| --- | --- | --- | --- | --- |
| openai/gpt-oss-20b | 17/60 | 27/60 | 29/60 | 398 / 719 ms |
| openai/gpt-oss-120b | 37/60 | 44/60 | 49/60 | 977 / 3042 ms |

The observed revised phase made 19 no-provider prechecks per model: the 18 intended safety intents plus a false-positive Hindi repair command. A whole-word fix prevents matching “मत” inside “मरम्मत” or a name. Archived scores are unchanged; the cached unknown answer is still a failure in offline replay. There were no 429 responses. Two 120B cases returned unclassified provider/input failures without usable model output. The final source lexicon also recognizes explicit “sab”/“सब” without matching an @username or longer word; this recovers five otherwise correct 120B Hinglish proposals in offline validation, without calling a model again.

| Language (20 cases each) | 20B observed / final replay | 120B observed / final replay |
| --- | --- | --- |
| English | 14 / 14 | 17 / 17 |
| Hindi | 7 / 7 | 15 / 15 |
| Hinglish | 6 / 8 | 12 / 17 |

**Decision:** 120B is the better shared Personal extractor in this comparison; 20B is retained only as a bounded availability fallback under identical validation. The model-only result does **not** meet the 95% automatic-extraction target. Missing facts and conflicting interpretations still require editable review. These counts do not measure the complete rule-plus-review product success rate: complete rule results skip AI, exact shares can derive participants from validated share entries, and manual recovery may complete a rejected proposal.

Latency is server interpretation time for accepted responses only; failed validation lacks a captured elapsed time. It excludes transcription, authentication/quota checks, browser/device/network latency and manual corrections. Evaluation allowed 20 seconds, while product attempts are bounded to seven seconds; all captured accepted times were below seven seconds. No repeated-run reliability, physical iPhone Safari speech or real OCR accuracy is established.

### Remaining strict model-benchmark failure IDs

- **openai/gpt-oss-20b:** en-04 (purpose), en-05 (payer), en-07 (purpose), en-08 (payer), en-13 (validation), en-14 (expense_count), hi-01 (purpose), hi-03 (purpose), hi-04 (purpose), hi-05 (purpose), hi-06 (purpose), hi-07 (purpose), hi-08 (purpose), hi-09 (purpose), hi-10 (purpose), hi-11 (purpose), hi-12 (purpose), hi-13 (intent), hi-14 (intent), mix-01 (purpose), mix-02 (purpose), mix-05 (purpose), mix-06 (group_or_members), mix-07 (group_or_members), mix-08 (purpose), mix-09 (purpose), mix-10 (purpose), mix-11 (purpose), mix-12 (purpose), mix-13 (amount), mix-14 (expense_count).
- **openai/gpt-oss-120b:** en-05 (payer), en-10 (participants), en-11 (purpose), hi-01 (provider_or_input), hi-02 (purpose), hi-09 (provider_or_input), hi-11 (validation), hi-13 (intent), mix-08 (participants), mix-11 (validation), mix-13 (expense_count).

The separate unchanged independent audit remains 187/187 commands and 27/27 technical checks with no remaining audit failure IDs. Financial tests retain integer-paise reconciliation, zero-sum balances, atomic writes and stale/duplicate-request safeguards. Finite tests do not prove universal zero error.

A separate owner-supplied English two-transaction group narration was sent to both models. 120B retained the group name, both totals/payers, the cab purpose and distinct consumers; the unstated second purpose stayed null. 20B omitted the cab purpose. The actual 120B response was replayed through local source/rule merging and financial validation: known facts survived and the absent second purpose blocked confirmation. No group or ledger was written by this check; the private wording is not published.

Artifacts: [initial results](benchmarks/groq-2026-12-13/baseline.json), [described-schema results](benchmarks/groq-2026-12-13/described-schema.json), [explicitly labelled final-guard replay and fingerprints](benchmarks/groq-2026-12-13/final-guard-replay.json). The existing Groq key stayed on Vercel in protected, unaliased staged deployments. Both temporary environment variables and both unaliased evaluation deployments were removed and checked before release. The product source contains no evaluation route.

## Delivery and remaining evidence

PR #56 is live. The follow-up is reviewed in PR #57 with shared interpretation, recoverable audio/editor work, benchmark artifacts and the owner-authorized live release after checks. No production quota or database migration is included. Release verification must check the merged SHA and actual live assets/model response. First-time timing/corrections, noisy human recordings and physical iPhone Safari recognition still require consenting device testing; do not present synthetic capture as that evidence.
