# Plan (as executed)

1. **Core domain.** Decimal money helpers, GSTIN checksum, typed policy loader, SQLModel tables, Pydantic extraction contract (amounts as printed strings).
2. **Data.** Seed 8 vendors, 13 POs and 3 historical invoices. A generator creates 9 demo PDFs in 3 layouts (modern, classic bordered, dense Tally-style) plus one degraded scan, with ground-truth fixtures keyed by SHA-256 and a manifest of expected decisions.
3. **Extraction.** Gemini (structured output) → Claude (forced tool call) → offline fixture, behind a SHA-256 cache. If every extractor fails, the run degrades to R00, never a crash.
4. **Pipeline.** Verify (trust) → normalize → vendor → PO match (explicit, inferred or ambiguous; line pairing) → reconcile → 3-tier duplicates → 17 rules → decide. PO billing happens in the decision transaction.
5. **Runner and API.** Events in `run_events`, a global queue lock, SSE replay-then-stream, review actions with a required reason, stats, demo reset and scenario suite.
6. **Tests.** Unit tests for each module and rule, plus API tests and an S1→S9 e2e test (79 total).
7. **Frontend.** Process, Live run (PDF · stepper · decision), Dashboard, Review queue, PO ledger, Policy (the scenario suite sits on the Process page). GSAP motion and a lazy r3f scanner scene, both with reduced-motion and no-WebGL fallbacks.
8. **Ship.** Single-service serving, multi-stage Dockerfile, render.yaml. Smoke-tested in headless Chromium at 1440px and with a cold start on an empty data dir.
9. **Docs.** README (buyer summary, architecture, decisions, edge cases, demo script), this plan, ASSUMPTIONS.md.

## Status
- [x] Backend: `pytest` 79/79
- [x] Scenario suite 9/9, via pytest, the API and the UI
- [x] Frontend: `tsc --noEmit`, ESLint and `vite build` all clean
- [x] Browser smoke test: every page, S1/S4/S6/S7 runs, review dialog, suite. No console errors apart from the headless GL driver's own messages.
- [ ] `docker build` couldn't be run here (Docker isn't installed on the build machine). The cold start was simulated with the same env vars instead.
- [ ] Live Gemini extraction (`scripts/warm_cache.py`) needs a `GEMINI_API_KEY`
