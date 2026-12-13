# Personal voice diagnostic trail

The owner requested stored transcripts and action analysis on 13 December 2026. These diagnostics supplement the confirmed ledger. They never create an expense, membership or payment.

## What is retained

Each Personal recording gets an attempt UUID. The page shows its first eight characters and whether the browser's diagnostic writes were acknowledged or remain pending. Events record capture states, service availability, upload size/type, transcription HTTP status, raw returned words, routing and selected group, prepared expense/group review, corrections, submitted action, and save acknowledgement or failure. Client sequences order browser events. A metadata snapshot larger than 12 KB is replaced with an explicit details_omitted marker and its operation/request reference. The returned transcript is retained. Server events independently record a verified transcription result or failure.

Supabase stores these rows in private.voice_attempt_events. A Clerk-verified endpoint assigns the actor. Table access and RPC execution are restricted to the server role. A signed-in user can read only their own recent events through GET /api/voice-events. There is no public transcript dashboard. Runtime logs still contain only safe request metadata.

Raw recordings, bearer tokens, service keys, UPI IDs and payment credentials are excluded. Business/Khata does not enable this capture. A seven-day window governs reads and expired rows are purged on the next successful diagnostic write. There is no scheduled cleanup job. An inactive database can physically retain expired rows until another write.

## Analyse a reported attempt

Use the reference shown on the page and the approximate recording time. In the dedicated Mumbai project's SQL editor, run a read-only query scoped to that reference. An eight-character reference must be matched to the time and account if it yields more than one full UUID.

```sql
select attempt_id, created_at, source, sequence, stage, transcript, details
from private.voice_attempt_events
where attempt_id::text like 'REFERENCE%'
  and created_at > now() - interval '7 days'
order by created_at, sequence;
```

- Only attempt_started or starting suggests capture did not progress. Check permission/capture_error.
- transcription_authorizing without transcription_upload points to the speech-session token step.
- transcription_upload without a response suggests a network/request interruption. The server result can distinguish returned words from a disconnected browser.
- transcription_complete or transcript_received proves words were returned. Compare routing, finance_intent and expense_review/group_review to see what the app prepared.
- review_delivery_failed records the originating code location if opening the review throws. It now also shows a user-facing error.
- action_requested does not prove a write succeeded. Compare action_succeeded/action_failed and the request UUID with the ledger before retrying. A lost acknowledgement can follow a successful commit. Existing idempotency/version checks remain authoritative.
- No rows do not prove no recording happened. The old release has no stored transcripts, network loss can prevent diagnostic upload, and account/profile setup must complete first.

Diagnostic events reflect the browser's current voice attempt. Later manual actions in that same session can also appear. Check the submitted operation and payload rather than assuming every later event came from the original words. A fresh recording starts a new attempt.

## Release and verification

Apply 20261213060000_personal_voice_attempts.sql to the dedicated Mumbai project before deploying the new client/server. No new API key is needed. The generated owner SQL includes this migration and its fictional rollback-only checks. Production migration and release require the repository's existing owner approval.

The client buffers failed uploads only in memory, retries on later events or reconnection, and clears them on sign-out. It deliberately does not retain a second transcript copy in persistent browser storage. Closing an offline tab can lose unsent diagnostics. Diagnostics cannot block or confirm a financial action. Server diagnostic work has a bounded wait, and a diagnostic database failure leaves transcription available.

Automated coverage uses fictional words and accounts. Chrome microphone tests use synthetic audio and controlled provider responses. A physical iPhone recording must still be checked after release, then its stored timeline inspected for the reported failure. Older attempts cannot be reconstructed retroactively.
