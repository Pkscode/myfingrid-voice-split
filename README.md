# myFinGrid Voice Split

An independent, MIT-licensed voice expense-splitting prototype in development. It is separate from the private myFinGrid application.

**Status:** Step 3 adds a working local ledger. Add typed expenses, review exact equal shares, explicitly confirm, reload saved entries, correct expenses, export JSON and confirm reset. Full voice interaction remains Step 4; this is not the complete contest release.

The planned v1 supports fictional groups, English-first speech with a typed alternative, INR and equal splits. Confirmed expenses will stay in the current browser/device. There are no accounts, multi-device synchronisation or money transfers. Browser speech services may transmit audio externally; the app is designed not to save audio recordings.

## Development

Use Node.js 22+. No package installation, environment file, accounts or secret keys are required. From the repository directory, run `npm start` and open http://localhost:8080. Stop with Ctrl+C. The development server binds to all interfaces; use only on a trusted development network. Docker Compose publishes the same address on loopback only.

```sh
npm start
npm test
npm run check
npm run build
docker compose up --build
```

Local syntax checks, server tests, static build, clean-copy startup and a browser smoke check pass. Docker is not installed locally; [GitHub CI](https://github.com/priyanshty19/myfingrid-voice-split/actions/runs/46018365674) passed Node 22 checks, tests, build and actual Docker Compose startup with health/screen/asset checks. Step 3 adds calculation/storage tests and browser checks for saving, reload, corrections and cross-tab conflicts. Real microphone recognition/readback remain unverified.

The server exposes `/health` and serves only public web assets. `npm run build` writes a static copy to `dist/`; `npm start` serves `public/`. CI uses Node.js 22; local checks used Node.js 26.

Speech support varies by browser and may need an external service and internet access. It is not reliably offline. Microphone and readback remain unavailable until Step 4. The Add expense form uses explicit group, description, INR amount, date, payer and participants. Review shares, then confirm. Closing without confirmation leaves saved data unchanged. Select an expense to correct it through a new preview.

## Simplify balances

Open a group, then expand **Simplify balances** under Group balances. It suggests who can pay whom to settle that group while preserving each member’s exact net amount. Suggested payments can route money between different members. No money moves, no payment is recorded and no expense is changed.

The deterministic algorithm produces at most one fewer payment than the number of members with nonzero balances. It does not claim the globally smallest possible number of transfers. Every amount uses integer paise. Suggestions are hidden when saved data is unreadable or another tab changes it; load the latest data before viewing a new plan.

## Local data

Data uses only `myfingrid-voice-split:v1` in this browser’s local storage. No account or shared server is involved. About & privacy contains JSON export and a separately confirmed reset affecting only this app. Unreadable saved data is preserved and exported as its original text for recovery; new saves are blocked until recovery/reset.

Failed writes keep the preview and do not change the in-memory ledger. A changed storage snapshot blocks stale saves. Web Locks coordinate this app’s saves across tabs where supported; fallback snapshot checks cannot make local storage a transactional database. Unsaved drafts are kept only in memory and are lost on page reload.

## Design and provenance

The interface follows myFinGrid’s moss, white and champagne visual direction with independently written HTML/CSS/JavaScript. Private app code and history were not copied. At the owner’s subsequent request, the actual myFinGrid logo and favicon are included under `public/assets/brand/`; see its provenance notes. System fonts avoid external requests. Splitwise’s documented group-and-expense flow informed the simpler navigation; no Splitwise assets, screenshots, personal data or code are included. See [design notes](docs/DESIGN_NOTES.md).

The initial commit contains the previously uncommitted standalone scaffold plus repository setup, foundation work and this visual revision. Development used AI assistance; there is no claim of earlier commit history or fully tested ledger behavior.

## Project map

- `public/`: existing interface, domain, parser, storage and speech scaffolding.
- `server.mjs`, `scripts/`: static server and check/build scaffolding.
- `test/`: foundation server and asset-loading tests.
- `Dockerfile`, `docker-compose.yml`: credential-free container setup, startup verified in GitHub CI.
- `.github/workflows/checks.yml`: syntax, test, build and container startup checks.
- [Implementation plan](docs/IMPLEMENTATION_PLAN.md), [build log](docs/BUILD_LOG.md) and [agent guidance](AGENTS.md).

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Source is licensed under [MIT](LICENSE). Source: [priyanshty19/myfingrid-voice-split](https://github.com/priyanshty19/myfingrid-voice-split). Deployment is pending.
