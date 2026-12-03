"""Deterministic rules. Each rule is a pure function of the pipeline context -> RuleResult.

The LLM never decides. These functions do, and every message cites real numbers.
"""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any

from .. import gstin as G
from ..money import fmt_inr
from ..policy import Policy
from ..schemas import NormInvoice, RuleResult, Severity

P, I, W, H, B = Severity.PASS, Severity.INFO, Severity.WARN, Severity.HOLD, Severity.BLOCK


@dataclass
class RuleContext:
    policy: Policy
    today: date
    doc_kind: str = "digital"
    extraction_ok: bool = True
    extraction_error: str | None = None
    extraction_busy: bool = False  # failed only because the AI service was temporarily busy
    not_read_duplicate: bool = False  # the exact file is already on record, so it was not read again
    verification: dict[str, Any] = field(default_factory=dict)
    inv: NormInvoice | None = None
    vendor_res: dict[str, Any] = field(default_factory=dict)
    match: dict[str, Any] = field(default_factory=dict)
    recon: dict[str, Any] = field(default_factory=dict)
    dup: dict[str, Any] = field(default_factory=dict)

    @property
    def vendor(self) -> dict[str, Any] | None:
        return self.vendor_res.get("vendor") if self.vendor_res else None

    @property
    def po(self) -> dict[str, Any] | None:
        return self.match.get("po") if self.match else None


def _r(code: str, sev: Severity, title: str, msg: str, **ev: Any) -> RuleResult:
    return RuleResult(code=code, severity=sev, title=title, message=msg, evidence=ev)


def _m(v: str | Decimal | None) -> str:
    return fmt_inr(Decimal(v)) if v not in (None, "") else "–"


# ---------------------------------------------------------------------------------------------
def r00_extraction(c: RuleContext) -> RuleResult:
    if c.not_read_duplicate:
        return _r("R00", I, "Not read again",
                  "This exact file is already on record, so it was not sent to the AI reader a second time.")
    if not c.extraction_ok and c.extraction_busy:
        return _r("R00", H, "AI reading service busy",
                  "The AI service that reads invoices was temporarily busy, so this invoice hasn't been read yet. "
                  "Nothing is wrong with the file: use \"Try reading again\" in a minute.", busy=True)
    if not c.extraction_ok:
        return _r("R00", H, "Extraction failed",
                  "We could not read this invoice automatically"
                  + (f" ({c.extraction_error})" if c.extraction_error else "")
                  + ". A person needs to key it in or re-send a clearer copy.")
    return _r("R00", P, "Extraction succeeded", "Invoice fields were read and passed to verification.")


def r01_required(c: RuleContext) -> RuleResult:
    missing = c.verification.get("missing_fields", [])
    if missing:
        return _r("R01", H, "Required fields missing",
                  f"The invoice is missing: {', '.join(missing)}. We can't book an invoice without these.",
                  missing=missing)
    return _r("R01", P, "Required fields present", "Invoice number, date, total and vendor are all present.")


def r02_arithmetic(c: RuleContext) -> RuleResult:
    failed = [ch for ch in c.verification.get("checks", []) if ch["group"] == "arithmetic" and ch["passed"] is False]
    total = [ch for ch in c.verification.get("checks", []) if ch["group"] == "arithmetic"]
    if failed:
        return _r("R02", H, "Numbers don't add up",
                  "The invoice's own arithmetic does not reconcile: "
                  + "; ".join(ch["detail"] for ch in failed[:3])
                  + ". This usually means a misread or a typo on the invoice.",
                  failed=[ch["name"] for ch in failed])
    if not total:
        return _r("R02", W, "Arithmetic not checkable", "No line amounts or subtotal were printed to cross-check.")
    return _r("R02", P, "Arithmetic reconciles",
              f"All {len(total)} arithmetic checks pass (lines × prices, subtotal + tax = total).")


def r03_grounding(c: RuleContext) -> RuleResult:
    if c.doc_kind != "digital" or not c.verification.get("grounding_performed"):
        return _r("R03", W, "Scanned: values not grounded",
                  "This is a scanned image, so the extracted values can't be cross-checked against a text layer. "
                  "We rely on the arithmetic checks instead.")
    failed = c.verification.get("grounding_failed", [])
    if failed:
        return _r("R03", H, "Extracted values not found in document",
                  f"The extracted {', '.join(failed)} could not be found in the PDF's text, so the extraction may be wrong.",
                  failed=failed)
    return _r("R03", P, "Values grounded in the PDF",
              "Invoice number, totals and GSTIN were all found verbatim in the PDF text.")


def r04_vendor(c: RuleContext) -> RuleResult:
    vr = c.vendor_res
    if not vr or not vr.get("resolved"):
        name = c.inv.vendor_name if c.inv else None
        return _r("R04", H, "Unknown vendor",
                  f"'{name or 'Unnamed vendor'}' is not in the vendor master. New vendors must be onboarded (KYC, bank "
                  "verification) before we pay them.", closest=(vr or {}).get("closest", {}) and vr["closest"]["name"])
    v = vr["vendor"]
    if not v["approved"]:
        return _r("R04", B, "Vendor not approved",
                  f"{v['name']} is in the vendor master but is NOT an approved vendor. Payments to unapproved vendors are not allowed.",
                  vendor=v["name"])
    if vr["method"] == "name_fuzzy":
        return _r("R04", W, "Vendor matched by name only",
                  f"Matched to {v['name']} by name ({vr['score']:.0f}% similar), not by GSTIN.", vendor=v["name"])
    return _r("R04", P, "Approved vendor", f"{v['name']} is an approved vendor (matched on GSTIN {v['gstin']}).")


def r05_gstin(c: RuleContext) -> RuleResult:
    inv = c.inv
    assert inv is not None
    issues: list[str] = []
    if not inv.vendor_gstin:
        issues.append("no vendor GSTIN is printed (needed for input tax credit)")
    elif not G.is_valid(inv.vendor_gstin):
        issues.append(G.explain_invalid(inv.vendor_gstin))
    elif c.vendor and c.vendor["gstin"] != inv.vendor_gstin:
        issues.append(f"invoice GSTIN {inv.vendor_gstin} differs from vendor master {c.vendor['gstin']}")
    if inv.buyer_gstin and inv.buyer_gstin != c.policy.company.gstin:
        issues.append(f"invoice is billed to GSTIN {inv.buyer_gstin}, not ours ({c.policy.company.gstin})")
    if issues:
        return _r("R05", H, "GSTIN problem", "GSTIN check failed: " + "; ".join(issues) + ".", issues=issues)
    return _r("R05", P, "GSTIN valid", f"Vendor GSTIN {inv.vendor_gstin} passes the checksum and matches the vendor master.")


def r06_bank(c: RuleContext) -> RuleResult:
    inv, v = c.inv, c.vendor
    assert inv is not None
    if not v:
        return _r("R06", I, "Bank details not checked", "No vendor resolved, so bank details were not compared.")
    if not inv.bank_account and not inv.ifsc:
        return _r("R06", P, "No bank details on invoice",
                  f"Payment will go to the account on the vendor master (…{v['bank_account'][-4:]}).")
    acct_diff = inv.bank_account is not None and inv.bank_account != v["bank_account"]
    ifsc_diff = inv.ifsc is not None and inv.ifsc != v["ifsc"]
    if acct_diff or ifsc_diff:
        return _r("R06", H, "Bank details changed: fraud risk",
                  f"The invoice asks for payment to account {inv.bank_account or '–'} (IFSC {inv.ifsc or '–'}), but "
                  f"{v['name']}'s verified account is {v['bank_account']} (IFSC {v['ifsc']}). Changed bank details are "
                  "the #1 invoice-fraud pattern.",
                  invoice_account=inv.bank_account, invoice_ifsc=inv.ifsc,
                  master_account=v["bank_account"], master_ifsc=v["ifsc"], fraud_flag=True)
    return _r("R06", P, "Bank details match", f"Bank account …{v['bank_account'][-4:]} / {v['ifsc']} matches the vendor master.")


def r07_po_match(c: RuleContext) -> RuleResult:
    m = c.match or {}
    mt = m.get("match_type", "none")
    po = c.po
    ref = m.get("referenced")
    if mt == "explicit" and po:
        return _r("R07", P, "PO matched", f"Invoice quotes {ref}, matched to {po['po_number']}.", po=po["po_number"])
    prefix = f"The invoice quotes '{ref}', which doesn't exist. " if ref and m.get("reference_found") is False else (
        "The invoice doesn't quote a PO number. ")
    if mt == "inferred" and po:
        return _r("R07", H, "PO inferred, not quoted",
                  prefix + f"Best match is {po['po_number']} (match score {m['score']:.2f} out of 1.00). A person should "
                  "confirm before we pay against it.", po=po["po_number"], score=m["score"],
                  candidates=m.get("candidates", []))
    if mt == "ambiguous" and po:
        cands = m.get("candidates", [])
        names = ", ".join(f"{x['po_number']} ({x['score']:.2f})" for x in cands[:3])
        return _r("R07", H, "Ambiguous PO match",
                  prefix + f"Several open POs fit about equally well: {names}. A person must pick the right one.",
                  candidates=cands)
    return _r("R07", H, "No matching PO",
              prefix + "No open purchase order for this vendor fits this invoice.", candidates=m.get("candidates", []))


def r08_po_vendor(c: RuleContext) -> RuleResult:
    po, v = c.po, c.vendor
    if not po:
        return _r("R08", I, "PO vendor not checked", "No PO matched.")
    if v and po["vendor_id"] != v["id"]:
        return _r("R08", B, "PO belongs to another vendor",
                  f"{po['po_number']} was raised on {po['vendor_name']}, not {v['name']}. A vendor can't bill another vendor's PO.")
    return _r("R08", P, "PO vendor consistent", f"{po['po_number']} was raised on {po['vendor_name']}.")


def r09_po_open(c: RuleContext) -> RuleResult:
    po = c.po
    if not po:
        return _r("R09", I, "PO status not checked", "No PO matched.")
    if po["status"] != "open":
        return _r("R09", B, "PO is closed", f"{po['po_number']} is {po['status']}; no further invoices can be billed against it.")
    if Decimal(po["remaining"]) <= 0:
        return _r("R09", B, "PO fully billed",
                  f"{po['po_number']} is already fully billed ({_m(po['billed_amount'])} of {_m(po['total'])}).")
    return _r("R09", P, "PO open", f"{po['po_number']} is open with {_m(po['remaining'])} remaining.")


def r10_price(c: RuleContext) -> RuleResult:
    rc = c.recon or {}
    if not rc.get("performed"):
        return _r("R10", I, "Prices not compared", rc.get("reason", "No PO to compare prices against."))
    if rc["mode"] == "header":
        return _r("R10", I, "Bundled invoice: header-level check",
                  "The invoice bills one bundled line against a multi-line PO, so prices are checked at total level (R12).")
    tol = rc["price_tolerance_pct"]
    over = [x for x in rc["lines"] if x["price_status"] == "over"]
    within = [x for x in rc["lines"] if x["price_status"] == "within"]
    unmatched = rc.get("unmatched_invoice_lines", [])
    if over or unmatched:
        parts = [f"'{x['description']}' billed at {_m(x['invoice_unit_price'])} vs PO {_m(x['po_unit_price'])} "
                 f"(+{x['variance_pct']}%, limit {tol}%)" for x in over]
        parts += [f"'{u['description']}' ({_m(u['amount'])}) is not on the PO" for u in unmatched]
        return _r("R10", H, "Price over tolerance" if over else "Line not on PO", "; ".join(parts) + ".",
                  tolerance_pct=tol, source=rc["tolerance_source"])
    if within:
        parts = [f"'{x['description']}' at {_m(x['invoice_unit_price'])} vs PO {_m(x['po_unit_price'])} (+{x['variance_pct']}%)"
                 for x in within]
        return _r("R10", W, "Small price variance (within tolerance)",
                  "; ".join(parts) + f". That's inside the {tol}% tolerance ({rc['tolerance_source']}), so it can be paid, "
                  "but it is worth telling procurement.", tolerance_pct=tol)
    under = [x for x in rc["lines"] if x["price_status"] == "under"]
    return _r("R10", P, "Prices match PO",
              f"All {len(rc['lines'])} line prices match the PO" + (" (some are below PO price)." if under else " exactly."))


def r11_qty(c: RuleContext) -> RuleResult:
    rc = c.recon or {}
    if not rc.get("performed") or rc.get("mode") != "line":
        return _r("R11", I, "Quantities not compared", "Not evaluated at line level.")
    bad = [x for x in rc["lines"] if not x["qty_ok"]]
    if bad:
        parts = [f"'{x['description']}' bills {x['qty']} units but only {x['qty_remaining']} of {x['qty_ordered']} remain "
                 f"unbilled on the PO" for x in bad]
        return _r("R11", H, "Quantity exceeds PO", "; ".join(parts) + ".")
    return _r("R11", P, "Quantities within PO", "Every billed quantity is within what remains on the PO.")


def r12_balance(c: RuleContext) -> RuleResult:
    rc = c.recon or {}
    if not rc.get("performed"):
        return _r("R12", I, "PO balance not checked", "No PO matched.")
    h = rc["header"]
    po = c.po
    assert po is not None
    prior = h.get("prior_invoices", [])
    names = ", ".join(str(p["invoice_no"]) for p in prior)
    already = (f" ({_m(h['billed'])} already approved" + (f" on {names}" if names else "") + ")")         if Decimal(h["billed"]) > 0 else ""
    if not h["within_tolerance"]:
        return _r("R12", H, "Over-billing the PO",
                  f"Invoice bills {_m(h['invoice_pretax'])} (pre-tax) but {po['po_number']} has {_m(h['remaining'])} "
                  f"remaining{already}. Over by {_m(h['over_by'])}; allowed slack is {_m(h['tolerance_amount'])}.",
                  **h)
    if not h["within_balance"]:
        return _r("R12", W, "Slightly over PO balance (within tolerance)",
                  f"Invoice bills {_m(h['invoice_pretax'])} vs {_m(h['remaining'])} remaining on {po['po_number']}: "
                  f"{_m(h['over_by'])} over, within the {_m(h['tolerance_amount'])} tolerance ({h['tolerance_basis']}).", **h)
    after = Decimal(h["remaining"]) - Decimal(h["invoice_pretax"])
    return _r("R12", P, "Within PO balance",
              f"Invoice bills {_m(h['invoice_pretax'])} (pre-tax) against {_m(h['remaining'])} remaining on "
              f"{po['po_number']}{already}. {_m(after)} will remain after this invoice.", **h)


def _status(status: str | None) -> str:
    return (status or "processed").replace("_", " ")


def _earlier_facts(m: dict[str, Any]) -> str:
    """' (dated X, total Y)' with only the facts that exist; never a raw None or a lone dash."""
    facts = [f"dated {m['invoice_date']}" if m.get("invoice_date") else "",
             f"total {_m(m['total'])}" if m.get("total") else ""]
    facts = [f for f in facts if f]
    return f" ({', '.join(facts)})" if facts else "; the earlier copy has not been read yet"


def r13_duplicate(c: RuleContext) -> RuleResult:
    d = c.dup or {}
    pol = c.policy.duplicates
    if not d:
        return _r("R13", I, "Duplicate check not run", "Duplicate check did not run.")
    m = d.get("match") or {}
    if d.get("tier") in (1, 2):
        if d["tier"] == 1:
            name = m.get("invoice_no") or f"the one in run #{m.get('run_id')}"
            why = f"This is the exact same file as {name}"
        else:
            why = (f"Invoice number '{c.inv.invoice_no if c.inv else ''}' is a cosmetic variant of {m.get('invoice_no')} "
                   f"(both reduce to '{c.inv.invoice_no_norm if c.inv else ''}')")
        return _r("R13", B, "Duplicate invoice",
                  f"{why}, which was already {_status(m.get('status'))}{_earlier_facts(m)}. "
                  "Paying it would pay the vendor twice.", tier=d["tier"], match=m)
    score = Decimal(str(d.get("score", 0)))
    if score >= pol.fuzzy_block_score:
        return _r("R13", B, "Near-certain duplicate",
                  f"Same vendor, same amount and same lines as {m.get('invoice_no')} ({m.get('status')}); similarity "
                  f"{score:.2f} ≥ block threshold {pol.fuzzy_block_score}.", tier=3, match=m, score=str(score))
    if score >= pol.fuzzy_hold_score:
        return _r("R13", H, "Possible duplicate",
                  f"Looks very similar to {m.get('invoice_no')} ({m.get('status')}, {_m(m.get('total'))}); similarity "
                  f"{score:.2f} ≥ review threshold {pol.fuzzy_hold_score}.", tier=3, match=m, score=str(score))
    return _r("R13", P, "Not a duplicate",
              f"Checked against {d.get('compared', 0)} prior invoices; closest similarity {score:.2f}.")


def r14_gst_type(c: RuleContext) -> RuleResult:
    inv = c.inv
    assert inv is not None
    our_state = c.policy.company.state_code
    v_state = (c.vendor or {}).get("state_code") or G.state_code(inv.vendor_gstin)
    types = {t.type for t in inv.tax_lines}
    if not types:
        return _r("R14", W, "No GST lines", "No GST is shown on the invoice; confirm the supply is exempt.")
    if not v_state:
        return _r("R14", W, "Vendor state unknown", "Couldn't determine the vendor's state to check the GST type.")
    if v_state == our_state:
        ok = {"CGST", "SGST"} <= types and "IGST" not in types
        expected = "CGST + SGST (intra-state)"
    else:
        ok = "IGST" in types and not (types & {"CGST", "SGST"})
        expected = "IGST (inter-state)"
    charged = " + ".join(sorted(types))
    if not ok:
        return _r("R14", H, "Wrong GST type",
                  f"Vendor is in {G.state_name(v_state)} and we are in {G.state_name(our_state)}, so the invoice should charge {expected}, "
                  f"but it charges {charged}. We couldn't claim input tax credit on this.",
                  vendor_state=v_state, buyer_state=our_state, charged=sorted(types))
    return _r("R14", P, "GST type correct", f"{charged} is correct for a {G.state_name(v_state)} → {G.state_name(our_state)} supply.")


def r15_dates(c: RuleContext) -> RuleResult:
    inv = c.inv
    assert inv is not None
    if not inv.invoice_date:
        return _r("R15", I, "Date not checked", "No invoice date to check.")
    pol = c.policy.dates
    age = (c.today - inv.invoice_date).days
    issues = []
    if age < -pol.allow_future_days:
        issues.append(f"dated {inv.invoice_date.isoformat()}, {-age} days in the future")
    if age > pol.max_age_days:
        issues.append(f"dated {inv.invoice_date.isoformat()}, {age} days old (limit {pol.max_age_days})")
    if inv.due_date and inv.due_date < inv.invoice_date:
        issues.append("due date is before the invoice date")
    if issues:
        return _r("R15", W, "Unusual dates", "Invoice is " + "; ".join(issues) + ".")
    return _r("R15", P, "Dates sensible", f"Invoice dated {inv.invoice_date.isoformat()} ({age} days ago).")


def r16_currency(c: RuleContext) -> RuleResult:
    inv, po = c.inv, c.po
    assert inv is not None
    if not po:
        return _r("R16", I, "Currency not compared", "No PO matched.")
    if inv.currency != po["currency"]:
        return _r("R16", H, "Currency mismatch", f"Invoice is in {inv.currency} but {po['po_number']} is in {po['currency']}.")
    return _r("R16", P, "Currency matches", f"Invoice and PO are both in {po['currency']}"
              + ("" if inv.currency_printed else " (currency not printed; assumed INR)") + ".")


RULES: list[Callable[[RuleContext], RuleResult]] = [
    r00_extraction, r01_required, r02_arithmetic, r03_grounding, r04_vendor, r05_gstin, r06_bank,
    r07_po_match, r08_po_vendor, r09_po_open, r10_price, r11_qty, r12_balance, r13_duplicate,
    r14_gst_type, r15_dates, r16_currency,
]

CATALOGUE = [
    ("R00", "EXTRACTION_FAILED", "The invoice could not be read by any extractor", "HOLD"),
    ("R01", "REQUIRED_FIELDS", "Invoice number, date, total and vendor must be present", "HOLD"),
    ("R02", "ARITHMETIC_INTEGRITY", "Lines × prices, subtotal, tax and total must reconcile", "HOLD"),
    ("R03", "GROUNDING", "Extracted values must appear in the PDF text layer (digital PDFs)", "HOLD (scans: WARN)"),
    ("R04", "VENDOR_KNOWN / APPROVED", "Vendor must be in the master and approved (name-only match: NOTE)", "HOLD / BLOCK / WARN"),
    ("R05", "GSTIN_VALID", "GSTIN passes checksum and matches the vendor master; billed to our GSTIN", "HOLD"),
    ("R06", "BANK_DETAILS_MATCH", "Bank account / IFSC must match the vendor master (fraud flag)", "HOLD"),
    ("R07", "PO_MATCH", "Invoice must quote a PO that exists; inferred / ambiguous matches go to a human", "HOLD"),
    ("R08", "PO_VENDOR_CONSISTENT", "The PO must belong to the invoicing vendor", "BLOCK"),
    ("R09", "PO_OPEN", "The PO must be open and not fully billed", "BLOCK"),
    ("R10", "PRICE_VARIANCE", "Unit price vs PO: exact → pass, within tolerance → note, over → hold", "WARN / HOLD"),
    ("R11", "QTY_WITHIN_REMAINING", "Billed quantity cannot exceed what remains on the PO line", "HOLD"),
    ("R12", "PO_BALANCE", "Pre-tax amount ≤ remaining PO balance + tolerance (over balance but within tolerance: NOTE)", "HOLD / WARN"),
    ("R13", "DUPLICATE", "Exact file / normalized number → block; fuzzy similarity → block or hold", "BLOCK / HOLD"),
    ("R14", "GST_TAX_TYPE", "Same state ⇒ CGST + SGST; different state ⇒ IGST", "HOLD"),
    ("R15", "DATE_SANITY", "Not future-dated beyond allowance, not older than max age", "WARN"),
    ("R16", "CURRENCY_MATCH", "Invoice currency must match the PO currency", "HOLD"),
]


def run_rules(c: RuleContext) -> list[RuleResult]:
    if not c.extraction_ok or c.inv is None:
        # nothing was read, so only the checks that need no fields: extraction itself, and the same file
        # (by SHA-256, found at ingest) having been submitted before
        same_file = [r13_duplicate(c)] if (c.dup or {}).get("tier") == 1 else []
        return [r00_extraction(c), *same_file]
    return [rule(c) for rule in RULES]
