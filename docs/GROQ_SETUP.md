# Groq interpretation setup

The optional integration uses `openai/gpt-oss-20b` through Groq Chat Completions with strict JSON Schema and low reasoning effort. It proposes English, Hindi and Hinglish group/member/expense fields; the app validates source evidence, membership, amounts and dates, calculates integer-paise shares and requires an editable preview plus explicit confirmation. Model output never writes records, confirms a draft or changes attribution from the payer.

## Add the API key

1. Create a project API key in [GroqCloud](https://console.groq.com/keys) using the **Free plan**. Do not upgrade billing for this prototype. Actual allowances are controlled by your Groq account; this code cannot force a paid account to become free.
2. In [this Vercel project's Environment Variables](https://vercel.com/priyansht1999-3115s-projects/myfingrid-voice-split/settings/environment-variables), add **GROQ_API_KEY**, paste the key as a sensitive server environment value, and select **Production**. Add it separately to Preview only if you want preview deployments to use your allowance.
3. Redeploy the latest production commit. Environment changes do not update an already built deployment automatically. About & privacy reports whether Groq is configured; a real command should show AI-assisted draft after successful interpretation. Never send the key in chat or commit it.

The deployed app already has the dedicated public Supabase URL/publishable key and Mumbai anonymous guest session configuration. Production AI requests require a verified guest access token and the quota RPC installed by `20261129152814_voice_ai_usage.sql`. No service-role key is needed. The main screen, rule-based commands and manual entry continue to work without GROQ_API_KEY.

For local development, copy `.env.example` to the ignored `.env.local`, add `GROQ_API_KEY=your-key`, and restart `npm start`. Node loads `.env.local`; the browser never reads it. Local loopback development works without Supabase settings. The default Compose binding is localhost only; run `docker compose --env-file .env.local up --build` to forward the optional key at runtime. Without the env file, `docker compose up --build` stays credential-free. Public non-loopback/production inference requires the dedicated guest Auth/quota configuration.

## Flow and supported scope

Hold the page microphone, speak, release, then review the captured words and proposed group/expense in the popup. Typing through **Type instead** uses the same optional interpreter. Complete uncertain words can be accepted with the existing combined Words are correct · Save button. Incomplete uncertain drafts retain Good to go before showing clarifications. All known fields are retained; genuine missing/ambiguous details ask one question. Editing the words invalidates the old proposal. Edit details changes payer, amount, description, date and participants through the existing manual validation path. Only a complete refreshed preview can save.

AI supports new groups and their first expense, adding members, and new expenses in existing groups. Corrections, navigation, balance queries, confirmation and cancellation remain on the deterministic paths. The AI never removes members, transfers money, reads historical expenses, accesses other guests or resolves duplicate names by guessing. Transcript-first interpretation does not repair incorrectly recognized audio; words remain editable.

## Limits, privacy and recovery

- Server request max 16 KB, transcript max 800 characters, at most 20 members, bounded output (1,800 tokens), one attempt and a 12-second Groq timeout. Browser waits at most 18 seconds overall and ignores stale/cancelled results. Repeated events do not make duplicate in-flight calls.
- Mumbai quota reservations are transactional and shared across server instances: **6 attempts per guest/minute, 30 per guest/UTC day, 20 globally/minute, 100 globally/UTC day**. Failed provider calls count too. Counters contain only guest IDs/time buckets/counts, have no public table grants, and expire after seven days. Auth/quota errors fail closed before a provider call. Local loopback counters are process-local and are not a public production allowance.
- Groq's own Free-plan request/token quotas may be reached sooner, and may change. HTTP 429, timeout, refusal, malformed or unverifiable output and missing keys preserve the words and use the rule-based/manual fallback. There is no automatic paid upgrade, provider switching or retry loop. Limits cap attempts; they are not a guarantee of zero charges on an already-paid Groq account.
- Only the transcript, relevant selected/explicitly mentioned group names, the selected group's member display names/speaker, and today's IST date are sent. No audio, saved expenses, balances, other groups' members, ledger snapshots, auth tokens or provider credentials enter the model prompt. Server-side guest tokens are used only with Supabase for authorization/quota.
- Vercel Functions and Supabase remain Mumbai. Groq is an external processor: this integration does **not** promise India-only processing/storage. See [Groq data handling](https://console.groq.com/docs/your-data). The page discloses external processing before voice/text entry. No transcripts/model replies are logged or stored by this app's API.

## Verification

Automated tests exercise controlled model responses for English/Hindi/Hinglish and the existing exact maths/persistence suite, trust-boundary validation, auth/quota refusal, missing config, provider errors, partial drafts, editable previews, stale events and cancellation. Browser checks use a controlled Groq-response substitute and do not establish real model or microphone accuracy. No real Groq call was made without an owner-configured key. After adding a key, test one short example in each language and check all displayed identities/amounts before confirming.

Sources: [structured outputs](https://console.groq.com/docs/structured-outputs), [Free-plan limits](https://console.groq.com/docs/rate-limits), [reasoning effort](https://console.groq.com/docs/reasoning), [Vercel Node Functions](https://vercel.com/docs/functions/runtimes/node-js).
