# Assumptions

These are the judgement calls I made where the brief was silent, so a reviewer can check or challenge them.

## Process scope
- **Intake.** Uploading a PDF (or clicking a demo invoice) stands in for "received by email". Email intake would call the same endpoint.
- **One invoice per PDF.** A multi-invoice PDF would need a splitting step first.
- **2-way match (invoice ↔ PO).** There's no goods-receipt data, so "billed qty ≤ ordered qty − already billed" stands in for "≤ received".
- **Every non-approved outcome is reviewed by a human.** The system can reject (BLOCK), but a reviewer can override with a written reason, and every action is logged.
- **Runs are processed one at a time**, like a queue. That keeps PO balances consistent without row locks; see the README trade-offs.

## Money and tax
- **INR is the primary currency.** A currency that differs from the PO is held (R16); there's no FX.
- **PO amounts are pre-tax.** Invoices are compared to POs on their pre-tax value, and GST is checked separately (R14).
- **Tax-inclusive invoices** are normalized to net by dividing by (1 + total GST rate). If the invoice prints a taxable value, that printed value is used.
- **Header tolerance** is the stricter of `total_pct` of the PO total or `price_abs` (₹500). Line price tolerance is `price_pct` (2%), and a vendor override replaces both percentages.
- **Being slightly over the PO but inside tolerance** pays with a note (WARN), not silently. A billed amount may then exceed the PO total by up to the tolerance; the PO ledger shows this in amber.
- **GST type** comes from the vendor's state (vendor master, else the GSTIN prefix) against our state (07, Delhi). Same state means CGST+SGST; different states mean IGST.
- **Money is stored as exact decimal strings**, not integer paise. That keeps values readable in the DB, and Decimal arithmetic is used everywhere.

## Vendors and identity
- **GSTIN is the vendor's identity.** Matching by name alone (≥ 90% similar) is allowed but flagged (WARN), never silent.
- **Missing bank details** on an invoice are fine: payment goes to the master account. Bank details that are present and different are a fraud-risk hold.
- **A missing vendor GSTIN is a hold (R05)**, because input tax credit can't be claimed without it.

## Duplicates
- **History** includes paid, approved and held invoices; rejected ones are excluded. Re-sending a rejected invoice therefore isn't blocked as a duplicate of itself.
- **Normalizing invoice numbers** strips revision suffixes (`-R`, `REV`, `COPY`, `DUP`, `V2`), separators, and leading zeros within each segment. That means `INV-0042-R` = `INV42`. A vendor whose genuine numbers end in "R" would collide, an acceptable false positive because it lands in review with the evidence shown.
- **Fuzzy score** = 0.45 × total match (1.0 within ₹1, falling to 0 at a 2% difference) + 0.20 × date (inside a 30-day window) + 0.35 × line-text similarity.

## PO matching
- **An explicit PO reference wins**, even if it points to another vendor's PO; that's a BLOCK (R08), not a silent re-match.
- **When no PO is quoted, or the quoted one doesn't exist,** candidates are the vendor's open POs with remaining balance. Score = 0.4 amount fit + 0.4 line-description similarity + 0.2 date proximity, with a minimum score of 0.60. If the top two are within 0.10, the match is ambiguous.
- **A single bundled invoice line against a multi-line PO** is checked at header level only.

## Extraction and trust
- **The demo is deterministic.** The nine demo PDFs read committed ground-truth fixtures before any live call. S7's fixture deliberately contains a realistic OCR misread (13,500 → 18,500 on the smudged digit). This models what an extractor does on that scan, and is what the trust checks are designed to catch.
- **Live extraction** uses Gemini (`gemini-3.8-flash` by default, configurable) with Claude as a fallback. **I haven't run it against these PDFs**, because no API key was available while building. `scripts/warm_cache.py` does that and reports field-level agreement.
- **Trust is never taken from model confidence:** `low` = maths or grounding failed, or required fields are missing; `medium` = scanned or GSTIN issue; `high` = everything verified.
- **Dates:** "today" is the real date unless `AS_OF_DATE` is set. Demo invoices are dated November 2026.

## Data
- **All vendors, POs, GSTINs and bank accounts are synthetic.** GSTINs are generated to pass the real checksum; companies are fictional.
- **The buyer** is "Zamp Demo Industries Pvt Ltd", New Delhi, GSTIN `07AAACZ4321D1ZP`.
