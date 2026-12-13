# Groq model selection and Personal reliability review

Updated 13 December 2026. PR #56 is merged and verified live. The reliability follow-up adds a dedicated shared interpreter, bounded recovery and an executed protected-Vercel comparison using the existing server-side secret. Business/Khata remains frozen. No production quota or database schema is changed by this follow-up. The measurements and release state below distinguish new branch behavior from the live PR #56 build.

## Decision

Keep **whisper-large-v3** for transcription. Select **openai/gpt-oss-120b** for the new shared Personal extraction contract, with 20B as a single bounded availability fallback. The first complete 60-case multilingual comparison favored 120B (37 validated-and-accurate responses versus 17 for 20B); the separately described schema/guard comparison is still running and must finish before this draft PR is released. Legacy Personal and frozen Business retain their existing 20B contract. The optional Qwen image reader is unchanged.

No model can promise correct interpretation of every conversation. Source checks and editable recovery remain necessary: a model cannot save money or membership, infer account links or confirm payment receipt. See the final benchmark section for measured limitations rather than assuming parameter count guarantees accuracy.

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

## Delivery order

1. Release reviewed routing/edit-replay and shared-invoice safeguards with existing models after checks and owner release approval. Keep this separate from claims about model improvements.
2. Implement and test the unified shared interpretation contract, targeted corrections and visible manual recovery; benchmark 120B/20B/Qwen through that same contract.
3. Pick the measured model and reasoning setting, budget the two-stage quota, and release gradually with rollback. Preserve current production until its replacement passes.
4. Complete memory-only audio retry and owner-scoped draft recovery as explicit privacy-reviewed changes. Then run first-time user/device tests and record real evidence.
