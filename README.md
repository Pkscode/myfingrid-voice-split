# myFinGrid Voice Split

An independent, MIT-licensed voice expense-splitting prototype in development. It is separate from the private myFinGrid application.

**Status:** Step 2 provides a runnable foundation preview: browse fictional groups, members, expenses and sample balances. Expense entry, persistence, corrections and voice commands are not enabled yet. This is not the complete v1 release.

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

Local syntax checks, server tests, static build, clean-copy startup and a browser smoke check pass. Docker is not installed locally; [GitHub CI](https://github.com/priyanshty19/myfingrid-voice-split/actions/runs/46018365674) passed Node 22 checks, tests, build and actual Docker Compose startup with health/screen/asset checks. Real microphone recognition/readback and the future ledger flow remain unverified.

The server exposes `/health` and serves only public web assets. `npm run build` writes a static copy to `dist/`; `npm start` serves `public/`. CI uses Node.js 22; local checks used Node.js 26.

Speech support varies by browser and may need an external service and internet access. It is not reliably offline. The preview detects recognition availability and renders independently of it; microphone and readback remain unavailable until Step 4. The Add expense dialog accepts editable typed text, but it is not processed or saved yet. Sample expense rows open read-only share details.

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
