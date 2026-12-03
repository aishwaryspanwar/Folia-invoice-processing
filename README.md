# Folia: invoice processing, from PDF to a decision you can explain

![Folia home page: drop an invoice PDF](docs/screenshots/01-home.png)

**What it is, in one paragraph (for a CFO / AP manager).**
Folia does the first pass an AP clerk does today. It opens each vendor invoice, finds the purchase order, checks the numbers, and decides what to do. It uses AI only to *read* the invoice. Everything after that is checked and decided by fixed, written-down policy rules: tolerances, duplicate checks, vendor approval, GST, and bank details. Clean invoices are approved automatically, with the reason on record. Anything risky or uncertain goes to a person: a changed bank account, a possible duplicate, a scan the system can't fully trust, or a PO that's already used up. That person sees a plain-English explanation and a suggested next step. Every step is logged, so any decision can be traced back to the exact checks behind it.

> **AI reads it. Rules decide. People handle the rest.**

---

## Contents
1. [Folia at a glance](#folia-at-a-glance)
2. [Quick start](#quick-start)
3. [How a decision is made](#how-a-decision-is-made)
4. [Architecture](#architecture)
5. [Design decisions](#design-decisions)
6. [Edge cases handled deliberately](#edge-cases-handled-deliberately)
7. [The 17 rules](#the-17-rules)
8. [The product, screen by screen](#the-product-screen-by-screen)
9. [Demo script](#demo-script)
10. [Deploying](#deploying)
11. [Testing](#testing)
12. [Roadmap](#roadmap)
13. [UX and motion principles](#ux-and-motion-principles)

See also [ASSUMPTIONS.md](ASSUMPTIONS.md) and [PLAN.md](PLAN.md).

---

## Folia at a glance

| | |
|---|---|
| **Input** | Any invoice PDF, digital or scanned, up to 15 MB |
| **Output** | Approved, Approved with note, Needs review, or Rejected, with the reason in plain English and a next action |
| **Pipeline** | 10 visible stages, streamed live to the browser |
| **Rules** | 17 deterministic, unit-tested policy rules (R00 to R16) |
| **Scenarios** | 9 realistic invoices, all 9 matching their expected decision |
| **Tests** | 139 backend tests plus a Playwright UI suite (desktop and mobile) |
| **Speed** | About 3.8 s per invoice end to end, including a deliberate pause per stage so the live view is watchable |

The nine demo scenarios cover every outcome:

```mermaid
pie showData title Decisions across the 9 demo scenarios
    "Approved (S1, S3)" : 2
    "Approved with note (S2)" : 1
    "Needs review (S4, S6, S7, S8)" : 4
    "Rejected (S5, S9)" : 2
```

---

## Quick start

Requires Python 3.12 and Node 20.19+. No API key is needed: the nine demo invoices ship with offline extraction fixtures.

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

**Live extraction.** Copy `.env.example` to `.env` and set `GEMINI_API_KEY`. `ANTHROPIC_API_KEY` is an optional fallback. New uploads then go through Gemini. The demo PDFs read their committed fixtures first, so the live demo is instant and repeatable. Set `USE_FIXTURE_CACHE=false` to force live extraction for them too.

**Resilient to a busy AI service.** Each model in `GEMINI_MODELS` gets a turn, in order, with a retry and short jittered backoff (about 2 s, then 5 s). Each call has its own timeout (`LLM_TIMEOUT_S`, default 20 s) and the whole reading has an overall budget. If the service was only busy, the run says so in plain words and offers **Try reading again**. The new reading replaces the old item in the review queue. Models can be switched from the host's environment settings, for example `GEMINI_MODELS=gemini-3.8-flash,gemini-3.6-flash`, with no code change.

**UI dev mode (hot reload):** run uvicorn as above, then `cd frontend && npm run dev` and open http://localhost:5173. Vite proxies `/api` to port 8000.

**Useful scripts** (run from `backend/`):

| Script | What it does |
|---|---|
| `python scripts/seed_data.py` | Wipe runs and re-seed master data. The extraction cache is kept. |
| `python scripts/generate_invoices.py` | Regenerate the 9 demo PDFs, ground-truth fixtures and `manifest.json` |
| `python scripts/warm_cache.py` | Run **live** Gemini/Claude extraction on every demo PDF and diff key fields against ground truth. Writes to `fixtures/live/` and never overwrites the committed fixtures. |

---

## How a decision is made

Every rule returns a severity. The single worst severity decides the outcome, so a decision is always explained by the rule that caused it.

```mermaid
flowchart TD
    R[17 rules run<br/>each returns a severity] --> Q{Worst severity?}
    Q -->|BLOCK| REJ[Rejected<br/>never paid]
    Q -->|HOLD| NR[Needs review<br/>goes to a person]
    Q -->|WARN| AWN[Approved with note<br/>paid, note on record]
    Q -->|PASS / INFO| APP[Approved<br/>paid automatically]
    APP & AWN --> BAL[PO balance consumed<br/>in the same transaction]
    NR --> REV{Reviewer decides<br/>with a written reason}
    REV -->|Approve| BAL
    REV -->|Reject| RJ2[Rejected]

    classDef ok fill:#e3f3e6,stroke:#2e7d4f,color:#123
    classDef note fill:#fdf3d7,stroke:#b8860b,color:#321
    classDef hold fill:#fde6d6,stroke:#d2691e,color:#321
    classDef bad fill:#fadcdc,stroke:#c0392b,color:#311
    class APP,BAL ok
    class AWN note
    class NR,REV hold
    class REJ,RJ2 bad
```

Trust in what the AI read is earned from checks, not taken from the model:

```mermaid
flowchart LR
    X[AI extraction] --> A{Arithmetic adds up?<br/>qty x price, lines, tax, total}
    A -->|no| LOW[Trust LOW<br/>held for a person]
    A -->|yes| G{Every number found<br/>in the PDF text layer?}
    G -->|no| LOW
    G -->|scanned, nothing to ground| MED[Trust MEDIUM]
    G -->|yes| GS{GSTIN checksums pass?}
    GS -->|no| MED
    GS -->|yes| HIGH[Trust HIGH]

    classDef hi fill:#e3f3e6,stroke:#2e7d4f,color:#123
    classDef md fill:#fdf3d7,stroke:#b8860b,color:#321
    classDef lo fill:#fadcdc,stroke:#c0392b,color:#311
    class HIGH hi
    class MED md
    class LOW lo
```

An invoice moves through a small, explicit set of states:

```mermaid
stateDiagram-v2
    [*] --> Processing: upload or demo
    Processing --> Approved: all rules pass
    Processing --> ApprovedWithNote: worst is WARN
    Processing --> NeedsReview: worst is HOLD
    Processing --> Rejected: worst is BLOCK
    NeedsReview --> Approved: reviewer approves (reason required)
    NeedsReview --> Rejected: reviewer rejects (reason required)
    NeedsReview --> Superseded: re-read produced a newer reading
    Rejected --> Approved: override (reason required)
    Approved --> [*]
    ApprovedWithNote --> [*]
```

---

## Architecture

```mermaid
flowchart LR
    PDF[Invoice PDF<br/>upload / demo] --> ING[1 Ingest<br/>SHA-256, digital vs scanned<br/>exact re-upload caught here]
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

What happens when someone drops a PDF:

```mermaid
sequenceDiagram
    autonumber
    participant U as Browser
    participant API as FastAPI
    participant P as Pipeline worker
    participant AI as Gemini
    participant DB as SQLite (run_events)
    U->>API: POST /api/runs (PDF)
    API-->>U: run_id
    U->>API: GET /api/runs/{id}/events (SSE)
    API->>P: start run
    loop 10 stages
        P->>DB: stage_started
        opt Extract, only for a file not seen before
            P->>AI: read fields into a strict schema
            AI-->>P: JSON (amounts as strings)
        end
        P->>DB: stage_completed + payload
        DB-->>U: streamed event, stepper advances
    end
    P->>DB: decision, rule results, PO balance (one transaction)
    DB-->>U: run_completed, decision stamp lands
```

- **Backend:** FastAPI + SQLModel (SQLite) + Pydantic v2. The pipeline lives in [backend/app/pipeline/](backend/app/pipeline/), one module per stage. Policy is in [backend/app/policy.yaml](backend/app/policy.yaml).
- **Frontend:** React 18, Vite 7, TypeScript, Tailwind v4 and shadcn-style components. TanStack Query fetches data, react-pdf shows the invoice, the charts are small custom components, GSAP and Lenis handle motion, a WebGL shader draws the foliage background, and react-three-fiber renders the "document scanner" scene.
- **One process** serves the API and the built SPA, with an SPA fallback. There's no CORS and only one URL to deploy.

---

## Design decisions

**1. The LLM extracts; deterministic rules decide.**
The model's only job is to turn a PDF into a strict schema. Every approve/hold/reject comes from 17 named, unit-tested Python functions in [rules.py](backend/app/pipeline/rules.py), and the worst severity wins. This makes decisions repeatable: same invoice, same policy, same answer. They're also auditable: "R12 fired because ₹50,000 > ₹40,000 remaining". And they're governable: finance can change a tolerance in YAML, not in a prompt. An LLM *may* rephrase the summary (`LLM_SUMMARY=true`), but only from the rule results, and a deterministic template is the default.

**2. Trust comes from checks, not from the model's confidence.**
Extraction output is treated as untrusted. [verify.py](backend/app/pipeline/verify.py) scores it against facts the model can't fake:
- Does qty × price = line amount?
- Do the lines add up to the subtotal, and subtotal plus tax to the total?
- Does each extracted number actually appear in the PDF's text layer?
- Do the GSTIN checksums pass?

Trust is `low` if the maths fails or a value isn't grounded, `medium` for scans (nothing to ground against) or a GSTIN problem, and `high` otherwise.

**3. Prompt: "return null rather than guess; copy numbers exactly as printed".**
Amounts in the extraction schema are *strings*. We parse them ourselves, so the model never does arithmetic. A missing field becomes a visible R01 hold instead of a plausible-looking guess.

**4. Money is `Decimal` end to end.**
Pydantic models, arithmetic and JSON all use `Decimal`. The database stores exact decimal strings. The UI formats from strings, so even display can't introduce a rounding error. Indian grouping looks like ₹1,00,000.00.

**5. The event log is the single source of truth.**
Each stage writes `stage_started` / `stage_completed` / `stage_failed` events with a human-readable detail and a structured payload. The live view (SSE), the audit timeline, the run detail page and "replay" of old runs all read the same table. The SSE endpoint replays stored events, then streams new ones, so a refresh mid-run loses nothing.

**6. Idempotent and demo-safe.**
Extractions are cached by file SHA-256: DB cache first, then committed fixtures, then the live chain (Gemini → Claude → fixture). Re-running a file gives the same extraction. If every extractor fails, the run still completes with **Needs review (R00)**. A stage that throws is logged as `stage_failed`, later stages are marked skipped, and the invoice goes to a human (R99).

**7. The same file is never read or paid twice.**
At ingest, the file's SHA-256 is compared with every document on record. An exact re-upload is rejected as a duplicate straight away, without another AI call, and carries over the earlier run's vendor, invoice number and total so the decision still names the invoice.

**8. Uncertain ⇒ human.**
These never auto-approve: an inferred PO (no PO quoted), an ambiguous match (top two candidates within 0.10), low trust, a name-only vendor match, and changed bank details. An invoice that was never fully read (no total or no matched PO) can only be rejected or re-read, never approved; the API enforces this, not just the UI.

**9. State correctness.**
PO balances move only when an invoice reaches an approved state. That happens in the same DB transaction as the decision, or as the reviewer's approval. Held and rejected invoices never consume balance. Review actions use an atomic compare-and-set, so two people acting on the same invoice at once get one success and one clear 409. Runs are processed one at a time behind a lock, like a queue, so two invoices against the same PO can't both see the same remaining balance.

**10. Policy is configuration.**
[policy.yaml](backend/app/policy.yaml) holds every tolerance and threshold. It's loaded and validated at startup, and shown read-only on the Policy page. Vendor-specific tolerance overrides live in the vendor master (Fusion Packaging uses a tighter 1%).

**11. One counting unit.**
The dashboard counts documents: a file at its best current status. The outcome tiles always add up to "processed", and "awaiting review" always equals the review queue.

---

## Edge cases handled deliberately

| # | Edge case | How it's caught | Outcome |
|---|---|---|---|
| **S4** | **Split PO, over-billed.** Each invoice looks fine alone; together they exceed the PO. | Approved invoices consume PO balance and line quantities transactionally. S4 is reconciled against what *remains* (₹40,000, 800 units). | Needs review: R12 *"Invoice bills ₹50,000.00 but PO-1042 has ₹40,000.00 remaining (₹60,000.00 already approved on BSC/2026/0871)"* plus R11 for quantity |
| **S5** | **Disguised duplicate**: `INV-2041` re-sent as `INV2041-R` with a new date | Invoice numbers are normalized: uppercase, separators and leading zeros removed per segment, `R/REV/COPY/DUP/V2` suffixes stripped. Tier 2 = same vendor + same key. Tier 3 (fuzzy on amount, date window and line similarity) catches re-numbered re-sends. | Rejected: R13 |
| **S6** | **Bank account changed**: everything else matches perfectly | Bank account and IFSC are compared against the vendor master, flagged as fraud risk, and ranked first in the review queue | Needs review: R06. Next action: *call the vendor on the number in the vendor master, not the invoice* |
| **S7** | **Scanned, no PO quoted, a smudged digit misread** (13,500 → 18,500) | No text layer, so grounding is impossible (R03 WARN). Arithmetic catches the misread (R02). Trust is LOW. The PO is *inferred* by scoring the vendor's open POs (amount .4, lines .4, date .2), suggested but not trusted (R07). | Needs review |
| S2 | Tax-inclusive pricing (gross total looks ~19% over the PO) plus a 1.2% price rise | Normalize divides gross by (1 + GST rate) to recover net prices. The variance is inside the 2% tolerance (R10 WARN), and header over-billing of ₹480 is inside the ₹500 slack (R12 WARN). | Approved with note |
| S8 | Wrong GST type (Delhi → Delhi charging IGST) | State from GSTIN vs buyer state: same state needs CGST+SGST | Needs review: R14 |
| S9 | Unapproved vendor | Vendor master `approved=false` | Rejected: R04 |
| – | Same file uploaded twice | Tier 1 (identical SHA-256) at ingest, no second AI call | Rejected: R13, naming the earlier run |
| – | Unreadable PDF | Extractor chain exhausted | Needs review: R00, marked "Unread"; only Reject or Re-try reading are offered |

The split-PO story (S3 then S4) on PO-1042, in rupees:

```mermaid
xychart-beta
    title "PO-1042 (₹1,00,000): balance vs what each invoice asks for"
    x-axis ["Before S3", "S3 approved", "S4 arrives"]
    y-axis "Rupees" 0 --> 100000
    bar [100000, 40000, 40000]
    line [0, 60000, 50000]
```

Bars show the remaining balance; the line shows the amount billed by the invoice at that step. S4 asks for ₹50,000 against ₹40,000 left, so it is held and the balance stays untouched.

---

## The 17 rules

| Code | Rule | Severity when it fails |
|---|---|---|
| R00 | Extraction succeeded (exact re-upload: INFO "Not read again") | HOLD |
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

How severities map to decisions: **BLOCK → Rejected · HOLD → Needs review · WARN → Approved with note · PASS/INFO → Approved.** The UI calls a WARN a "note".

---

## The product, screen by screen

### Live run
Each of the 10 stages lights up as it runs, streamed over SSE. The PDF sits on the left, the pipeline in the middle, and a live visual on the right while the run is in progress.

![Live run view mid-run: stages 1 to 4 complete, Vendor in progress](docs/screenshots/02-live-run.png)

### The decision, explained
Every stage can be opened to show exactly what it found. The decision card states the outcome, the reason in plain English, the extraction trust, and the next action.

![S1 happy path: approved, all checks passed](docs/screenshots/03-run-s1-approved.png)

**S4, split PO over-billing.** Alone the invoice looks fine; against what is left on PO-1042 it is ₹10,000 over, so it is held.

![S4 split PO over-billing: needs review, R12](docs/screenshots/04-run-s4-over-billing.png)

**S6, bank account changed.** Everything else matches perfectly, which is exactly what a fraudster makes sure of. Folia raises a fraud-risk flag and tells the reviewer to call the number on file.

![S6 bank account changed: fraud-risk flag](docs/screenshots/05-run-s6-bank-change.png)

**S7, scanned with a misread digit.** The AI read a smudged 3 as an 8. The arithmetic check catches it, trust drops to LOW, and the PO is suggested but not trusted.

![S7 scanned invoice: trust low, arithmetic mismatch shown](docs/screenshots/06-run-s7-scan.png)

### Audit timeline
Every event, with its timestamp and payload, straight from the `run_events` table.

![Audit timeline for S5, the disguised duplicate](docs/screenshots/07-audit-timeline.png)

### Dashboard
Value approved automatically, the four outcomes, the touchless rate, the decision mix and which rules flag invoices most, followed by a searchable, filterable list of every run.

![Dashboard: value approved, outcomes, touchless rate, decision mix, rule hits](docs/screenshots/08-dashboard.png)

![Dashboard: recent runs with trust, status and decision](docs/screenshots/09-dashboard-runs.png)

### Review queue
Invoices that need a person, sorted by risk, with fraud flags on top. Approving or rejecting needs a written reason, which goes on the audit trail.

![Review queue sorted by risk, fraud risk first](docs/screenshots/10-review-queue.png)

### PO ledger
What is billed and what is left on each PO, including the split-PO story on PO-1042 and over-billing inside tolerance.

![PO ledger with remaining balances](docs/screenshots/11-po-ledger.png)

### Policy
Every tolerance and the full rule catalogue, read-only, straight from `policy.yaml`.

![Policy page](docs/screenshots/12-policy.png)

### Check all scenarios
One click resets the demo data and runs all nine scenarios against their expected decision.

![Scenario check: 9 of 9 match](docs/screenshots/13-scenario-check.png)

### On a phone
Every page works at 390 px wide, with touch targets of at least 44 px.

<img src="docs/screenshots/14-mobile-review.png" alt="Review queue on a phone" width="320">

---

## Demo script

Before starting, use **Reset demo data** at the bottom of the **Process** page. Order matters, because S4 builds on S3. Everything below runs from the **Process** page with the "Run" buttons on the demo cards.

| Step | Run | What to show | What to say |
|---|---|---|---|
| 0 | – | Process page | "An invoice arrives by email; here, upload stands in for the inbox. AI reads it, then we check the AI's work, then fixed policy decides." |
| 1 | **S1** Happy path | Stages light up one by one. Open *Verify*: every check ✓. The decision stamps **Approved**. | "Every number the AI read was found in the PDF and adds up. All 17 rules pass, so it pays itself. Here's the exact reason and next step." Then open the **Audit timeline** tab: "every step is on the record." |
| 2 | **S3** Split PO part 1 | Approved. Open **Ledger**: PO-1042 shows ₹40,000 left. | "The vendor is delivering against one ₹1 lakh PO in two parts. The first part consumed the balance." |
| 3 | **S4** Over-billing | *Reconcile* auto-expands. Over by ₹10,000, quantity 1000 vs 800 left. **Needs review**. | "Looked at alone, this invoice is fine. Only a system that remembers the first invoice sees the ₹10,000 over-bill. And because it's held, it hasn't touched the PO balance." |
| 4 | **S5** Disguised duplicate | *Duplicates*: tier 2, `INV2041-R` → `INV2041`. **Rejected**. | "New number, new date, same invoice we already paid. Normalizing the number catches it before we pay twice." |
| 5 | **S6** Bank change | Red fraud banner. Next action: call the number on file. | "Everything matches, which is exactly what a fraudster makes sure of. Changed bank details always go to a human." Then go to **Review**: it's at the top. Approve it with a reason to show the audit trail. |
| 6 | **S7** Scan | The PDF is visibly tilted and smudged. *Verify*: trust **LOW**, line 1 maths fails. *PO match*: **inferred** PO-5501. | "The AI read a smudged 3 as an 8. We don't take the AI's word for it: the maths doesn't add up, so trust drops and a person checks. We still suggest the most likely PO so their job is quick." |
| 7 | – | **Dashboard**, then **Process → Check all scenarios → Run all** (9/9 ✓), then **Policy** | "Every outcome rolls up here. The whole scenario set re-runs in seconds, as a regression check. And the tolerances are configuration finance owns, not code." |

Drop any real invoice PDF on the Process page and it is read live by Gemini. Drop the same file again and it is rejected as a duplicate in a second, without another AI call.

---

## Deploying

**Docker (single service):**
```bash
docker build -t folia .
docker run -p 8000:8000 -e GEMINI_API_KEY=... folia
```
The [Dockerfile](Dockerfile) builds the UI with Node 22, then runs it under Python 3.12-slim as a non-root user, with a health check on `/api/health`.

**Render:** push the repo and create a Blueprint from [render.yaml](render.yaml), then set `GEMINI_API_KEY` in the dashboard. The database seeds itself on start, so every fresh instance comes up with the full demo data. To keep data across restarts, attach a disk and set `DATA_DIR`.

**Demo dates:** the demo invoices are dated November 2026. `AS_OF_DATE` pins "today" for the date-sanity rule (for example `AS_OF_DATE=2026-11-27`), so the scenarios give the same result on any day.

---

## Testing

```bash
cd backend && pytest -q                          # 139 tests
cd frontend && npm run typecheck && npm run lint && npm run build
# UI tests, with the app running on :8000 (they reset the demo data first)
backend/.venv/Scripts/python -m pytest e2e -q    # Playwright, desktop 1440 and mobile 390
```

- `test_scenarios.py` runs S1→S9 end to end through the real pipeline with the fixture extractor. It asserts each decision, the key rule codes, and the PO balance after S3 and S4.
- Unit tests cover:
  - GSTIN checksum, invoice-number normalization, Decimal parsing and INR formatting
  - every rule's pass and fail cases
  - PO scoring, inference and ambiguity
  - all three duplicate tiers, including an exact re-upload that never reaches the extractor
  - verification: grounding boundaries (₹180 must not be "found" inside ₹1,180)
  - the Gemini client staying open for the whole call
- API tests cover:
  - every bad input answered with the right status (404, 409, 413, 415, 422)
  - held invoices don't consume balance, and an approval with a reason does
  - concurrent reviews: one wins, the rest get 409
  - an unread invoice can't be approved
  - HTML in a reason is stored and shown as plain text
  - dashboard counts always agree with the review queue
  - SSE replays every event
- UI tests (Playwright) cover every route with no console errors, the intro, the upload loader, the review flow with validation and toasts, dashboard filters and search, the ledger, visible focus rings, mobile layout with 44 px targets, and XSS safety.

---

## Roadmap

- **Email intake:** IMAP poller or Gmail push webhook → the same `POST /api/runs`, with sender-domain to vendor hints.
- **3-way match:** add goods receipts (GRN) so quantities are checked against what actually arrived.
- **Learning from corrections:** when a reviewer fixes an extracted field, store it per vendor layout and use it as a few-shot example.
- **ERP integration:** push approved invoices to Tally / SAP / NetSuite and pull POs and vendor master changes from them.
- **Approval hierarchies:** route by amount and department (e.g. > ₹5L needs a finance controller), plus SLA timers on the review queue.
- **Multi-currency:** FX-rate source and tolerance on converted amounts.
- **Scale-out:** Postgres, a job queue with per-PO row locks, and object storage for PDFs. The pipeline stages are pure functions, so they move behind a queue unchanged.
- **Extraction quality tracking:** `warm_cache.py` already measures key-field agreement against ground truth; this becomes a nightly eval on a labelled sample, with alerts on drift.

---

## UX and motion principles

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
| **Peak-end rule** | The peak of each run is the decision stamp. The end of the scenario suite is a score that pops and celebrates when all 9 pass. |
| **Doherty threshold (< 400 ms)** | Run buttons respond instantly, run details prefetch when you hover a dashboard row, and review decisions update the queue optimistically. |
| **Fitts's law** | Whole scenario cards and run rows are the click targets. Approve and Reject are large buttons directly under the reason. |
| **Hick's law** | A held invoice shows two choices, Approve or Reject. The rare Override is a quiet link. A "Next up" marker removes the "which scenario now?" decision. |
| **Von Restorff effect** | The reason that drove the decision is singled out as "Main reason". Fraud flags, edge-case cards and "Next up" stand apart visually. |
| **Frequency of use** | Keys 1–5 jump between pages, the review count sits on the nav, and the next demo scenario is surfaced. |
