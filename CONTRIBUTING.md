# Contributing

Read `AGENTS.md`, `docs/IMPLEMENTATION_PLAN.md` and `docs/BUILD_LOG.md` before making changes. Keep contributions within the currently authorized step and use short feature branches from `main`.

Prefer the smallest complete change. Use fictional data; never include private myFinGrid code, history, customer information, credentials or internal configuration. Document the provenance and licence of any reused code or assets.

Use Node.js 22+. Run checks relevant to your change; the intended commands are in README.md. Add focused tests for non-trivial behavior. CI and tests are not yet implemented, so record unrun checks honestly rather than implying they passed.

Describe the problem, resulting behavior, verification and known limits in each change. Update `docs/BUILD_LOG.md` after each implementation step. Review the publication file list and secrets before pushing publicly.
