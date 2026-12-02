# Folia — invoice processing, from PDF to a decision you can explain

**What it is, in one paragraph (for a CFO / AP manager).**
Folia does the first pass an AP clerk does today. It opens each vendor invoice, finds the purchase order, checks the numbers, and decides what to do. It uses AI only to *read* the invoice. Everything after that is checked and decided by fixed, written-down policy rules: tolerances, duplicate checks, vendor approval, GST, and bank details. Clean invoices are approved automatically, with the reason on record. Anything risky or uncertain goes to a person: a changed bank account, a possible duplicate, a scan the system can't fully trust, or a PO that's already used up. That person sees a plain-English explanation and a suggested next step. Every step is logged, so any decision can be traced back to the exact checks behind it.

---

## Contents
1. [Quick start](#quick-start)
2. [Architecture](#architecture)
3. [Design decisions and trade-offs](#design-decisions-and-trade-offs)
4. [Edge cases handled deliberately](#edge-cases-handled-deliberately)
5. [The 17 rules](#the-17-rules)
6. [Demo script](#demo-script-1012-minutes)
7. [Deploying](#deploying)
8. [Testing](#testing)
9. [Limitations and what I'd build next](#limitations-and-what-id-build-next)

See also [ASSUMPTIONS.md](ASSUMPTIONS.md) and [PLAN.md](PLAN.md).

---

## Quick start

Requires Python 3.11+ and Node 20.19+. No API key is needed: the nine demo invoices ship with offline extraction fixtures.

```bash
# 1. backend deps
cd backend
python -m venv .venv
source .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -r requirements.txt

# 2. build the UI (served by FastAPI, so it's one service on one URL)
cd ../frontend
npm ci
npm run build

# 3. run
cd ../backend
uvicorn app.main:app --port 8000     # open http://localhost:8000
```

The database seeds itself on first start: 8 vendors, 13 POs and 3 historical invoices.

**Optional live extraction.** Copy `.env.example` to `.env` and set `GEMINI_API_KEY`. `ANTHROPIC_API_KEY` is an optional fallback. New uploads then go through Gemini. The demo PDFs still read their committed fixtures first, so the live demo never depends on an API call. Set `USE_FIXTURE_CACHE=false` to force live extraction for them too.

**When Gemini is busy.** Free-tier Flash models are often briefly overloaded (429/503) or slow (504). Each model in `GEMINI_MODELS` gets a turn, in order: the first gets one retry. The waits between attempts are about 2 s, then 5 s, with a little jitter. Each call times out after `LLM_TIMEOUT_S` (default 20 s), and all attempts together stop at about 45 s. If every attempt was only "busy", the run says so ("the AI reading service was temporarily busy", not "unreadable") and goes to review. The run page then offers **Try reading again**. That re-reads the stored file, and when the new reading finishes it replaces the old item in the review queue. To change models on a deployed service, set `GEMINI_MODELS` (for example `gemini-3.8-flash,gemini-3.6-flash`) in the host's environment settings; no code change is needed.

**UI dev mode (hot reload):** run uvicorn as above, then `cd frontend && npm run dev` and open http://localhost:5173. Vite proxies `/api` to port 8000.

**Useful scripts** (run from `backend/`):

| Script | What it does |
|---|---|
| `python scripts/seed_data.py` | Wipe runs and re-seed master data. The extraction cache is kept. |
| `python scripts/generate_invoices.py` | Regenerate the 9 demo PDFs, ground-truth fixtures and `manifest.json` |
| `python scripts/warm_cache.py` | Run **live** Gemini/Claude extraction on every demo PDF and diff key fields against ground truth. Writes to `fixtures/live/` and never overwrites the committed fixtures. |

---

## Architecture

```mermaid
flowchart LR
    PDF[Invoice PDF<br/>upload / demo] --> ING[1 Ingest<br/>SHA-256, digital vs scanned]
    ING --> EXT[2 Extract<br/>cache → Gemini → Claude → fixture]
    EXT --> VER[3 Verify<br/>arithmetic · grounding · GSTIN<br/>→ trust level]
    VER --> NOR[4 Normalize<br/>Decimal · invoice/PO keys · tax split]
    NOR --> VEN[5 Vendor<br/>GSTIN, then fuzzy name]
    VEN --> POM[6 PO match<br/>explicit / inferred / ambiguous]
    POM --> REC[7 Reconcile<br/>price · qty · balance]
    REC --> DUP[8 Duplicates<br/>3 tiers]
    DUP --> RUL[9 Rules<br/>17 pure functions]
    RUL --> DEC[10 Decide<br/>max severity → decision<br/>PO balance update in a txn]

    subgraph Store[SQLite]
      EV[(run_events)]
      DB[(vendors · POs · invoices<br/>rule_results · reviews<br/>extraction_cache)]
    end
    ING & EXT & VER & NOR & VEN & POM & REC & DUP & RUL & DEC -. events .-> EV
    EV -->|SSE| LIVE[Live run view]
    EV --> AUD[Audit timeline]
    DB --> DASH[Dashboard · Review queue · PO ledger]
```

- **Backend:** FastAPI + SQLModel (SQLite) + Pydantic v2. The pipeline lives in [backend/app/pipeline/](backend/app/pipeline/), one module per stage. Policy is in [backend/app/policy.yaml](backend/app/policy.yaml).
- **Frontend:** React 18, Vite, TypeScript, Tailwind and shadcn-style components. TanStack Query fetches data, react-pdf shows the invoice, the charts are small custom components (no chart library), GSAP handles motion, and react-three-fiber renders the "document scanner" scene.
- **One process** serves the API and the built SPA, with an SPA fallback. There's no CORS and only one URL to deploy.

---

## Design decisions and trade-offs

**1. The LLM extracts; deterministic rules decide.**
The model's only job is to turn a PDF into a strict schema. Every approve/hold/reject comes from 17 named, unit-tested Python functions in [rules.py](backend/app/pipeline/rules.py), and the worst severity wins. This makes decisions repeatable: same invoice, same policy, same answer. They're also auditable: "R12 fired because ₹50,000 > ₹40,000 remaining". And they're governable: finance can change a tolerance in YAML, not in a prompt. An LLM *may* rephrase the summary (`LLM_SUMMARY=true`), but only from the rule results, and a deterministic template is the default.

**2. Trust comes from checks, not from the model's confidence.**
Extraction output is treated as untrusted. [verify.py](backend/app/pipeline/verify.py) scores it against facts the model can't fake:
- Does qty × price = line amount?
- Do the lines add up to the subtotal, and subtotal plus tax to the total?
- Does each extracted number actually appear in the PDF's text layer?
- Do the GSTIN checksums pass?

Trust is `low` if the maths fails or a value isn't grounded, `medium` for scans (nothing to ground against) or a GSTIN problem, and `high` otherwise. Self-reported confidence scores are not calibrated, so they aren't used.

**3. Prompt: "return null rather than guess; copy numbers exactly as printed".**
Amounts in the extraction schema are *strings*. We parse them ourselves, so the model never does arithmetic. A missing field becomes a visible R01 hold instead of a plausible-looking hallucination.

**4. Money is `Decimal` end to end.**
Pydantic models, arithmetic and JSON all use `Decimal`. The database stores exact decimal strings. The UI formats from strings, so even display can't introduce a float rounding error. Indian grouping looks like ₹1,00,000.00.

**5. The event log is the single source of truth.**
Each stage writes `stage_started` / `stage_completed` / `stage_failed` events with a human-readable detail and a structured payload. The live view (SSE), the audit timeline, the run detail page and "replay" of old runs all read the same table. The SSE endpoint replays stored events, then streams new ones, so a refresh mid-run loses nothing.

**6. Idempotent and demo-safe.**
Extractions are cached by file SHA-256: DB cache first, then committed fixtures, then the live chain (Gemini → Claude → fixture). Re-running a file gives the same extraction. If every extractor fails, the run still completes with **NEEDS_REVIEW / R00**, never a crash. A stage that throws is logged as `stage_failed`, later stages are marked skipped, and the invoice goes to a human (R99).

**7. Uncertain ⇒ human.**
These never auto-approve: an inferred PO (no PO quoted), an ambiguous match (top two candidates within 0.10), low trust, a name-only vendor match (WARN), and changed bank details.

**8. State correctness.**
PO balances move only when an invoice reaches an approved state. That happens in the same DB transaction as the decision, or as the reviewer's approval. Held and rejected invoices never consume balance; `test_api.py` checks this. Runs are processed one at a time behind a lock, like a queue, so two invoices against the same PO can't both see the same remaining balance.

**9. Policy is configuration.**
[policy.yaml](backend/app/policy.yaml) holds every tolerance and threshold. It's loaded and validated at startup, and shown read-only on the Policy page. Vendor-specific tolerance overrides live in the vendor master (Fusion Packaging uses a tighter 1%).

**Trade-offs I accepted:**
- SQLite and one worker, not Postgres and a queue. That's right for a demo; the pipeline functions are pure enough to move behind Celery or RQ unchanged.
- PO matching is 2-way (invoice ↔ PO). 3-way with goods receipts is future work.
- Fuzzy thresholds were tuned on synthetic data. In production I'd calibrate them on labelled history.

---

## Edge cases handled deliberately

| # | Edge case | How it's caught | Outcome |
|---|---|---|---|
| **S4** | **Split PO, over-billed.** Each invoice looks fine alone; together they exceed the PO. | Approved invoices consume PO balance and line quantities transactionally. S4 is reconciled against what *remains* (₹40,000, 800 units). | NEEDS_REVIEW: R12 *"Invoice bills ₹50,000.00 but PO-1042 has ₹40,000.00 remaining (₹60,000.00 already approved on BSC/2026/0871)"* plus R11 for quantity |
| **S5** | **Disguised duplicate**: `INV-2041` re-sent as `INV2041-R` with a new date | Invoice numbers are normalized: uppercase, separators and leading zeros removed per segment, `R/REV/COPY/DUP/V2` suffixes stripped. Tier 2 = same vendor + same key. Tier 3 (fuzzy on amount, date window and line similarity) catches re-numbered re-sends. | REJECTED: R13 |
| **S6** | **Bank account changed**: everything else matches perfectly | Bank account and IFSC are compared against the vendor master, flagged as fraud risk, and ranked first in the review queue | NEEDS_REVIEW: R06. Next action: *call the vendor on the number in the vendor master, not the invoice* |
| **S7** | **Scanned, no PO quoted, a smudged digit misread** (13,500 → 18,500) | No text layer, so grounding is impossible (R03 WARN). Arithmetic catches the misread (R02). Trust is LOW. The PO is *inferred* by scoring the vendor's open POs (amount .4, lines .4, date .2), suggested but not trusted (R07). | NEEDS_REVIEW |
| S2 | Tax-inclusive pricing (gross total looks ~19% over the PO) plus a 1.2% price rise | Normalize divides gross by (1 + GST rate) to recover net prices. The variance is inside the 2% tolerance (R10 WARN), and header over-billing of ₹480 is inside the ₹500 slack (R12 WARN). | APPROVED_WITH_NOTE |
| S8 | Wrong GST type (Delhi → Delhi charging IGST) | State from GSTIN vs buyer state: same state needs CGST+SGST | NEEDS_REVIEW: R14 |
| S9 | Unapproved vendor | Vendor master `approved=false` | REJECTED: R04 |
| — | Same file uploaded twice | Tier 1 (identical SHA-256) | REJECTED: R13 |
| — | Unknown PDF, no API key | Extractor chain exhausted | NEEDS_REVIEW: R00, nothing crashes |

---

## The 17 rules

| Code | Rule | Severity when it fails |
|---|---|---|
| R00 | Extraction failed | HOLD |
| R01 | Required fields (number, date, total, vendor) | HOLD |
| R02 | Arithmetic integrity | HOLD |
| R03 | Grounding in the PDF text layer | HOLD (scan: WARN) |
| R04 | Vendor known / approved | HOLD / BLOCK (name-only match: WARN) |
| R05 | GSTIN checksum, matches master, billed to us | HOLD |
| R06 | Bank details match master (**fraud flag**) | HOLD |
| R07 | PO match: none / inferred / ambiguous | HOLD |
| R08 | PO belongs to this vendor | BLOCK |
| R09 | PO open and not fully billed | BLOCK |
| R10 | Price variance (exact → pass, within tolerance → WARN, over → HOLD) | WARN / HOLD |
| R11 | Quantity within remaining | HOLD |
| R12 | Pre-tax amount ≤ remaining + tolerance (stricter of 2% or ₹500) | HOLD (within tolerance: WARN) |
| R13 | Duplicate (tier 1/2 or fuzzy ≥ 0.90 → BLOCK; ≥ 0.75 → HOLD) | BLOCK / HOLD |
| R14 | GST type matches intra/inter-state | HOLD |
| R15 | Date sanity (future > 3 days, older than 180 days) | WARN |
| R16 | Currency matches the PO | HOLD |

How severities map to decisions: **BLOCK → Rejected · HOLD → Needs review · WARN → Approved with note · PASS/INFO → Approved.**

---

## Demo script (10–12 minutes)

Before starting, use **Reset demo data** at the bottom of the **Process** page. Order matters, because S4 depends on S3. Everything below runs from the **Process** page with the "Run" buttons on the demo cards.

| Step | Run | What to show | What to say |
|---|---|---|---|
| 0 | — | Process page | "An invoice arrives by email; here, upload stands in for the inbox. AI reads it, then we check the AI's work, then fixed policy decides." |
| 1 | **S1** Happy path | Stages light up one by one. Open *Verify*: 14 checks ✓. The decision stamps **Approved**. | "Every number the AI read was found in the PDF and adds up. All 17 rules pass, so it pays itself. Here's the exact reason and next step." Then open the **Audit timeline** tab: "every step is on the record." |
| 2 | **S3** Split PO part 1 | Approved. Open **PO ledger**: PO-1042 shows ₹40,000 left. | "The vendor is delivering against one ₹1 lakh PO in two parts. The first half consumed the balance." |
| 3 | **S4** Over-billing | *Reconcile* auto-expands. Over by ₹10,000, quantity 1000 vs 800 left. **Needs review**. | "Looked at alone, this invoice is fine. Only a system that remembers the first invoice sees the ₹10,000 over-bill. And because it's held, it hasn't touched the PO balance." |
| 4 | **S5** Disguised duplicate | *Duplicates*: tier 2, `INV2041-R` → `INV2041`. **Rejected**. | "New number, new date, same invoice we already paid. Normalizing the number catches it before we pay twice." |
| 5 | **S6** Bank change | Red fraud banner. Next action: call the number on file. | "Everything matches, which is exactly what a fraudster makes sure of. Changed bank details always go to a human. The system tells them to call the number in our master, not the one on the invoice." Then go to **Review queue**: it's at the top. Approve it with a reason to show the audit trail. |
| 6 | **S7** Scan | The PDF is visibly tilted and smudged. *Verify*: trust **LOW**, line 1 maths fails. *PO match*: **inferred** PO-5501. | "The AI read a smudged 3 as an 8. We don't trust the AI's word for it: the maths doesn't add up, so trust drops and a person checks. We still suggest the most likely PO so their job is quick." |
| 7 | — | **Dashboard**, then **Process → Check all scenarios → Run all** (9/9 ✓), then **Policy** | "Every outcome rolls up here. The whole scenario set re-runs in seconds, as a regression check. And the tolerances are configuration finance owns, not code." |

Optional: drop any real invoice PDF on the Process page. With a Gemini key it's extracted live. Without one, it degrades to *Needs review (R00)* rather than failing.

---

## Deploying

**Docker (single service):**
```bash
docker build -t folia .
docker run -p 8000:8000 -e GEMINI_API_KEY=... folia
```
The [Dockerfile](Dockerfile) builds the UI with Node 22, then runs it under Python 3.12-slim as a non-root user, with a health check on `/api/health`.

**Hugging Face Spaces (free, the hosted demo):** the same Docker image runs as a Docker Space.
```bash
pip install huggingface_hub
hf auth login                                         # token with "write" access
python deploy/huggingface/deploy.py <user>/folia --dry-run      # check what will be uploaded
python deploy/huggingface/deploy.py <user>/folia --set-secret   # upload + copy GEMINI_API_KEY from .env
```
The script uploads through the Hub API in one commit, because the Hub refuses the demo PDFs over plain `git push`. It never uploads `.env`, local data or dependencies, and it swaps in the Space's own README ([deploy/huggingface/README.md](deploy/huggingface/README.md)), which carries the Space settings (Docker, port 8000). The first build takes a few minutes. Storage is ephemeral, so demo data re-seeds on every restart, and the Space sleeps after about 48 hours without visitors. Share the direct `https://<user>-folia.hf.space` link rather than the Space page, because the page wraps the app in a frame.

**Render:** push the repo and create a Blueprint from [render.yaml](render.yaml). Then set `GEMINI_API_KEY` in the dashboard. The free plan's disk is ephemeral, so the DB re-seeds on each cold start (fine for a demo). For persistence, attach a disk and set `DATA_DIR`.

**Dates:** the demo invoices are dated November 2026, and R15 flags invoices older than 180 days. To demo after about May 2027, set `AS_OF_DATE=2026-11-27`, or regenerate the invoices.

---

## Testing

```bash
cd backend && pytest -q                          # 79 tests
cd frontend && npm run typecheck && npm run lint && npm run build
```

- `test_scenarios.py` runs S1→S9 end to end through the real pipeline with the fixture extractor. It asserts each decision, the key rule codes, and the PO balance after S3 and S4.
- Unit tests cover:
  - GSTIN checksum, invoice-number normalization, Decimal parsing and INR formatting
  - every rule's pass and fail cases
  - PO scoring, inference and ambiguity
  - all three duplicate tiers
  - verification: grounding boundaries (₹180 must not be "found" inside ₹1,180)
- API tests cover:
  - held invoices don't consume balance, and an approval with a reason does
  - review requires a reason
  - SSE replays every event
  - no-extractor degradation

---

## Limitations and what I'd build next

- **Email intake:** IMAP poller or Gmail push webhook → the same `POST /api/runs`, with sender-domain to vendor hints.
- **3-way match:** add goods receipts (GRN) so quantities are checked against what actually arrived, not just what was ordered.
- **Learning from corrections:** when a reviewer fixes an extracted field, store it per vendor layout and use it as a few-shot example or template.
- **ERP integration:** push approved invoices to Tally / SAP / NetSuite and pull POs and vendor master changes from them.
- **Approval hierarchies:** route by amount and department (e.g. > ₹5L needs a finance controller), plus SLA timers on the review queue.
- **Multi-currency:** FX-rate source and tolerance on converted amounts. R16 currently holds any mismatch.
- **Scale:** Postgres, a job queue with per-PO row locks instead of the global lock, and object storage for PDFs.
- **Live extraction quality:** `warm_cache.py` measures key-field agreement against ground truth. In production that becomes a nightly eval on a labelled sample, with alerts on drift.

---

## UX and motion principles in the UI

All timing and easing comes from one module, [frontend/src/lib/motion.ts](frontend/src/lib/motion.ts). It has four duration tokens and named eases, and every animation respects `prefers-reduced-motion`.

| Principle | Where it's applied |
|---|---|
| **Timing** | Four duration tokens (150 / 250 / 400 / 650 ms) used everywhere. Pipeline stages are paced at 350 ms so the live run is watchable. |
| **Slow in, slow out** | Entrances decelerate (`power3.out`), moves between states use `inOut`, and number counters decelerate into the final figure. Nothing moves linearly. |
| **Staggering** | Scenario cards, dashboard tiles, run rows, a stage's check list when it opens, and the decision explanation all arrive in sequence. |
| **Anticipation** | The decision stamp lifts and leans back before it lands. The upload icon rises while a file is dragged over it. |
| **Arcs** | The stamp travels on a curve (x eases out while y eases in). Celebration sparks fly on parabolic paths. |
| **Squash and stretch** | The stamp flattens on impact, completed pipeline checkmarks squash as they land, and buttons squash slightly when pressed. |
| **Follow-through** | The stamp and checkmarks overshoot and settle with an elastic ease. Tilted cards spring back past level when the pointer leaves. |
| **Exaggeration** | A rejection shakes the decision card. Submitting a review without a reason shakes the reason field. |
| **Secondary action** | A colour wash spreads behind the stamp, approvals throw a spark burst, and the 3D scanner reacts to each stage while the stepper runs. |
| **Solid drawing** | Scenario cards tilt in 3D with one shared perspective and a light sheen that follows the pointer. The scanner scene is real 3D. |
| **Origin awareness** | Dialogs grow out of the button that opened them, and stage details expand downward from their own row. |
| **Interruptible motion** | Every tween retargets from its current value (`overwrite: 'auto'`). You can collapse a stage mid-expand, counters retarget mid-count, and the 3D scene blends between states. |
| **Peak-end rule** | The peak of each run is the decision stamp. The end of the scenario suite is a score that pops and celebrates when all 9 pass, or shakes if any fail. |
| **Doherty threshold (< 400 ms)** | Run buttons show "Starting…" instantly, run details prefetch when you hover a dashboard row, and review decisions update the queue optimistically (rolled back if the server refuses). |
| **Fitts's law** | Whole scenario cards and run rows are the click targets. Approve and Reject are large, full-width buttons directly under the reason. |
| **Hick's law** | A held invoice shows two choices, Approve or Reject. The rare Override is demoted to a quiet link. A "Next up" marker removes the "which scenario now?" decision. |
| **Von Restorff effect** | The reason that drove the decision is singled out as "Main reason" with a pine outline on a soft lime tile. Fraud flags, edge-case cards and "Next up" stand apart visually. |
| **Frequency of use** | Keys 1–5 jump between pages, the review count sits on the nav, and the next demo scenario is surfaced. |

**Not applied, on purpose.** Rubber banding is resistance when you drag or scroll past a boundary. Folia has no draggable or bounded-scroll interactions where it would mean anything, and faking one would add motion without purpose. Native overscroll already provides it where the platform does.
