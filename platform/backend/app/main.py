from __future__ import annotations

import json
from collections import Counter
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel
from sqlalchemy import func, select, text

from . import __version__
from .auth import clerk_frontend_api, current_owner
from .config import settings
from . import billing
from .db import Account, AuditEvent, Batch, Claim, SessionLocal, init_db
from .era import PATH_LABEL
from .rules import CATEGORY_LABEL, R, check_claim
from .era import parse_835, triage
from .x12 import X12Error, parse_837, tokenize

@asynccontextmanager
async def lifespan(_app):
    init_db()
    yield


app = FastAPI(title="Proclaim Claim Precheck API", version=__version__, docs_url="/api/docs", openapi_url="/api/openapi.json", lifespan=lifespan)
if settings.cors_origins:
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["*"], allow_headers=["*"], allow_credentials=True)


def _audit(db, owner: str, action: str, target: str = "") -> None:
    db.add(AuditEvent(owner_id=owner, action=action, target=target))


@app.get("/api/health")
def health():
    try:
        with SessionLocal() as db:
            db.execute(text("select 1"))
        dbok = "ok"
    except Exception as e:  # pragma: no cover
        dbok = f"error: {type(e).__name__}"
    return {
        "status": "ok" if dbok == "ok" else "degraded",
        "version": __version__,
        "database": dbok,
        "database_engine": settings.database_url.split(":", 1)[0],
        "auth": "clerk" if settings.clerk_publishable_key else ("token" if settings.access_token else "not_configured"),
        "rules": len(R),
        "billing": billing.mode(),
    }


@app.get("/api/config")
def config():
    return {"clerk_publishable_key": settings.clerk_publishable_key, "clerk_frontend_api": clerk_frontend_api(),
            "auth": "clerk" if settings.clerk_publishable_key else ("token" if settings.access_token else "none"),
            "max_upload_mb": settings.max_upload_mb, "billing": billing.mode()}


@app.get("/api/rules")
def rules():
    return [{"id": r.id, "category": r.category, "category_label": CATEGORY_LABEL[r.category], "severity": r.severity,
             "probability": r.probability, "carc": r.carc, "title": r.title, "remediation": r.remediation} for r in R.values()]


def _claim_summary(c: Claim) -> dict:
    return {"id": c.id, "batch_id": c.batch_id, "kind": c.kind, "claim_id": c.claim_id, "form": c.form, "paid": c.paid, "denied": c.denied, "deadline": c.deadline, "payer_name": c.payer_name, "payer_type": c.payer_type,
            "patient_name": c.patient_name, "service_date": c.service_date, "total_charge": c.total_charge,
            "estimated_recovery": c.estimated_recovery, "denial_risk": c.denial_risk, "risk_level": c.risk_level,
            "finding_count": c.finding_count, "status": c.status,
            "categories": sorted({f["category"] for f in c.findings})}


def _batch_summary(b: Batch) -> dict:
    return {"id": b.id, "kind": b.kind, "payer_name": b.payer_name, "denied_total": b.denied_total, "paid_total": b.paid_total, "filename": b.filename, "form": b.form, "version": b.version, "test_file": b.test_file, "claim_count": b.claim_count,
            "flagged_count": b.flagged_count, "total_charge": b.total_charge, "estimated_recovery": b.estimated_recovery,
            "created_at": b.created_at.isoformat()}


@app.post("/api/claims/upload")
async def upload(file: UploadFile = File(...), owner: str = Depends(current_owner)):
    data = await file.read(settings.max_upload_mb * 1024 * 1024 + 1)
    if len(data) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, f"File is larger than {settings.max_upload_mb} MB.")
    try:
        text_ = data.decode("utf-8")
    except UnicodeDecodeError:
        text_ = data.decode("latin-1")
    try:
        segs, _, _ = tokenize(text_)
        st = next((x[1].strip() for x in segs if x[0] == "ST" and len(x) > 1), "")
        if st == "835":
            return _ingest_835(text_, file.filename or "upload.835", len(data), owner)
        parsed, meta = parse_837(text_)
    except X12Error as e:
        raise HTTPException(422, str(e)) from e
    with SessionLocal() as db:
        batch = Batch(owner_id=owner, filename=(file.filename or "upload.837")[:255], form=meta["form"], version=meta["version"],
                      test_file=meta["test_file"], size_bytes=len(data))
        db.add(batch)
        db.flush()
        total = recovery = 0.0
        flagged = 0
        for pc in parsed:
            res = check_claim(pc)
            total += pc.total_charge
            recovery += res["estimated_recovery"]
            flagged += 1 if res["findings"] else 0
            detail = {
                "payer": {"name": pc.payer.last_or_org, "id": pc.payer.id, "filing_indicator": pc.claim_filing_indicator, "type": res["payer_type"]},
                "patient": {"name": pc.patient.name, "dob": pc.patient.dob, "sex": pc.patient.sex, "age": res["age"]},
                "subscriber": {"name": pc.subscriber.name, "member_id": pc.subscriber.id},
                "billing_provider": {"name": pc.billing_provider.name, "npi": pc.billing_provider.id, "taxonomy": pc.billing_provider.taxonomy},
                "rendering_provider": {"name": pc.rendering_provider.name, "npi": pc.rendering_provider.id} if pc.rendering_provider else None,
                "attending_provider": {"name": pc.attending_provider.name, "npi": pc.attending_provider.id} if pc.attending_provider else None,
                "place_of_service": pc.facility_code if pc.form == "837P" else "", "type_of_bill": pc.type_of_bill,
                "frequency": pc.frequency_code, "diagnoses": pc.diagnoses, "prior_auth": pc.prior_auth, "referral": pc.referral_number,
                "clia": pc.clia_number, "attachments": pc.attachments,
                "lines": [{"number": l.number, "code": l.code, "modifiers": l.modifiers, "revenue_code": l.revenue_code, "units": l.units,
                           "charge": l.charge, "dos": l.dos_from, "dx_pointers": l.dx_pointers, "ndc": l.ndc} for l in pc.lines],
            }
            db.add(Claim(batch_id=batch.id, owner_id=owner, claim_id=pc.claim_id[:64], form=pc.form, payer_name=pc.payer.last_or_org[:255],
                         payer_id=pc.payer.id[:64], payer_type=res["payer_type"][:64], patient_name=pc.patient.name[:255], service_date=pc.first_dos,
                         total_charge=pc.total_charge, estimated_recovery=res["estimated_recovery"], denial_risk=res["denial_risk"],
                         risk_level=res["risk_level"], finding_count=len(res["findings"]), detail=detail, findings=res["findings"]))
        batch.claim_count, batch.flagged_count = len(parsed), flagged
        batch.total_charge, batch.estimated_recovery = round(total, 2), round(recovery, 2)
        _audit(db, owner, "upload", f"batch:{batch.id}")
        db.commit()
        return {"batch": _batch_summary(batch), "meta": meta}


def _ingest_835(text_: str, filename: str, size: int, owner: str) -> dict:
    claims, meta = parse_835(text_)
    with SessionLocal() as db:
        batch = Batch(owner_id=owner, kind="post", filename=filename[:255], form="835", version=meta["version"], test_file=meta["test_file"],
                      size_bytes=size, payer_name=meta["payer"][:255])
        db.add(batch)
        db.flush()
        billed = recovery = denied = paid = 0.0
        flagged = 0
        for c in claims:
            t = triage(c, meta["payer"], meta["check_date"])
            billed += c.billed
            paid += c.paid
            denied += t["denied"]
            recovery += t["estimated_recovery"]
            flagged += 1 if t["findings"] else 0
            payer_type = "AHCCCS (AZ Medicaid)" if t["ahcccs"] else {"MB": "Medicare Part B", "MA": "Medicare Part A", "MC": "Medicaid", "16": "Medicare Advantage HMO", "HM": "HMO", "BL": "Blue Cross Blue Shield", "CI": "Commercial", "12": "PPO"}.get(c.filing_indicator, c.filing_indicator or "Unknown")
            detail = {"payer": {"name": meta["payer"], "filing_indicator": c.filing_indicator, "type": payer_type, "state": meta["payer_state"]},
                      "patient": {"name": c.patient_name}, "subscriber": {"member_id": c.member_id}, "payer_icn": c.payer_icn, "status": c.status,
                      "status_label": t["status_label"], "billed": c.billed, "paid": c.paid, "patient_resp": t["patient_resp"], "contractual": t["contractual"],
                      "claim_adjustments": [a.__dict__ for a in c.adjustments], "rarcs": c.rarcs, "check_number": meta["check_number"],
                      "check_date": meta["check_date"], "lines": t["lines"]}
            db.add(Claim(batch_id=batch.id, owner_id=owner, kind="post", claim_id=c.claim_id[:64], form="835", payer_name=meta["payer"][:255],
                         payer_type=payer_type[:64], patient_name=c.patient_name[:255], service_date=c.service_date, total_charge=c.billed,
                         paid=c.paid, denied=t["denied"], deadline=t["deadline"] if t["findings"] else "",
                         estimated_recovery=t["estimated_recovery"], denial_risk=t["denial_risk"], risk_level=t["risk_level"],
                         finding_count=len(t["findings"]), detail=detail, findings=t["findings"]))
        batch.claim_count, batch.flagged_count = len(claims), flagged
        batch.total_charge, batch.estimated_recovery = round(billed, 2), round(recovery, 2)
        batch.denied_total, batch.paid_total = round(denied, 2), round(paid, 2)
        _audit(db, owner, "upload_835", f"batch:{batch.id}")
        db.commit()
        return {"batch": _batch_summary(batch), "meta": meta}


@app.get("/api/batches")
def batches(owner: str = Depends(current_owner)):
    with SessionLocal() as db:
        rows = db.scalars(select(Batch).where(Batch.owner_id == owner).order_by(Batch.id.desc()).limit(200)).all()
        return [_batch_summary(b) for b in rows]


@app.get("/api/batches/{batch_id}")
def batch(batch_id: int, owner: str = Depends(current_owner)):
    with SessionLocal() as db:
        b = db.get(Batch, batch_id)
        if not b or b.owner_id != owner:
            raise HTTPException(404, "Batch not found.")
        rows = db.scalars(select(Claim).where(Claim.batch_id == b.id).order_by(Claim.estimated_recovery.desc(), Claim.id)).all()
        by_rule: Counter = Counter()
        by_cat: Counter = Counter()
        titles: dict[str, str] = {}
        for c in rows:
            for f in c.findings:
                by_rule[f["rule"]] += 1
                by_cat[f.get("path") or f["category"]] += 1
                titles[f["rule"]] = f["title"]
        return {"batch": _batch_summary(b), "claims": [_claim_summary(c) for c in rows],
                "by_rule": [{"rule": k, "title": titles[k], "count": v} for k, v in by_rule.most_common()],
                "by_category": [{"category": k, "label": CATEGORY_LABEL.get(k, PATH_LABEL.get(k, k)), "count": v} for k, v in by_cat.most_common()]}


@app.delete("/api/batches/{batch_id}")
def delete_batch(batch_id: int, owner: str = Depends(current_owner)):
    with SessionLocal() as db:
        b = db.get(Batch, batch_id)
        if not b or b.owner_id != owner:
            raise HTTPException(404, "Batch not found.")
        db.delete(b)
        _audit(db, owner, "delete_batch", f"batch:{batch_id}")
        db.commit()
    return {"deleted": batch_id}


@app.get("/api/claims/{claim_pk}")
def claim(claim_pk: int, owner: str = Depends(current_owner)):
    with SessionLocal() as db:
        c = db.get(Claim, claim_pk)
        if not c or c.owner_id != owner:
            raise HTTPException(404, "Claim not found.")
        _audit(db, owner, "view_claim", f"claim:{c.id}")
        db.commit()
        return {**_claim_summary(c), "detail": c.detail, "findings": c.findings}


class StatusIn(BaseModel):
    status: str


@app.patch("/api/claims/{claim_pk}")
def set_status(claim_pk: int, body: StatusIn, owner: str = Depends(current_owner)):
    if body.status not in ("open", "fixed", "submitted"):
        raise HTTPException(422, "status must be open, fixed or submitted")
    with SessionLocal() as db:
        c = db.get(Claim, claim_pk)
        if not c or c.owner_id != owner:
            raise HTTPException(404, "Claim not found.")
        c.status = body.status
        _audit(db, owner, "set_status", f"claim:{c.id}:{body.status}")
        db.commit()
        return _claim_summary(c)


@app.get("/api/claims")
def list_claims(owner: str = Depends(current_owner), kind: str | None = None, risk: str | None = None, status: str | None = None, limit: int = Query(100, le=500)):
    with SessionLocal() as db:
        q = select(Claim).where(Claim.owner_id == owner)
        if kind:
            q = q.where(Claim.kind == kind)
        if risk:
            q = q.where(Claim.risk_level == risk)
        if status:
            q = q.where(Claim.status == status)
        rows = db.scalars(q.order_by(Claim.estimated_recovery.desc()).limit(limit)).all()
        return [_claim_summary(c) for c in rows]


@app.get("/api/stats")
def stats(owner: str = Depends(current_owner)):
    return {"pre": _stats(owner, "pre"), "post": _stats(owner, "post")}


def _stats(owner: str, kind: str) -> dict:
    with SessionLocal() as db:
        agg = db.execute(select(func.count(Claim.id), func.coalesce(func.sum(Claim.total_charge), 0), func.coalesce(func.sum(Claim.estimated_recovery), 0),
                                func.count(Claim.id).filter(Claim.finding_count > 0)).where(Claim.owner_id == owner, Claim.kind == kind)).one()
        levels = dict(db.execute(select(Claim.risk_level, func.count()).where(Claim.owner_id == owner, Claim.kind == kind).group_by(Claim.risk_level)).all())
        statuses = dict(db.execute(select(Claim.status, func.count()).where(Claim.owner_id == owner, Claim.kind == kind).group_by(Claim.status)).all())
        payers = db.execute(select(Claim.payer_type, func.count(), func.sum(Claim.estimated_recovery)).where(Claim.owner_id == owner, Claim.kind == kind)
                            .group_by(Claim.payer_type).order_by(func.sum(Claim.estimated_recovery).desc()).limit(8)).all()
        denied = db.scalar(select(func.coalesce(func.sum(Claim.denied), 0)).where(Claim.owner_id == owner, Claim.kind == kind))
        paid = db.scalar(select(func.coalesce(func.sum(Claim.paid), 0)).where(Claim.owner_id == owner, Claim.kind == kind))
        rule_counts: Counter = Counter()
        rule_meta: dict[str, tuple[str, str]] = {}
        rule_value: Counter = Counter()
        for (fs,) in db.execute(select(Claim.findings).where(Claim.owner_id == owner, Claim.kind == kind, Claim.finding_count > 0)).all():
            for f in fs:
                rule_counts[f["rule"]] += 1
                rule_value[f["rule"]] += f.get("expected_loss", 0)
                rule_meta[f["rule"]] = (f["title"], f.get("path_label") or CATEGORY_LABEL.get(f["category"], f["category"]))
        batches = db.scalar(select(func.count(Batch.id)).where(Batch.owner_id == owner, Batch.kind == kind))
    return {
        "claims": agg[0], "denied": round(denied, 2), "paid": round(paid, 2), "total_charge": round(agg[1], 2), "estimated_recovery": round(agg[2], 2), "flagged": agg[3], "batches": batches,
        "risk_levels": levels, "statuses": statuses,
        "payers": [{"payer_type": p or "Unknown", "claims": n, "estimated_recovery": round(v or 0, 2)} for p, n, v in payers],
        "top_rules": [{"rule": k, "title": rule_meta[k][0], "category": rule_meta[k][1], "count": v, "value": round(rule_value[k], 2)} for k, v in rule_counts.most_common(10)],
    }


# ---------- static Next.js export ----------
STATIC = Path(settings.static_dir)


PRICING = {"prior_auth_rate": 0.03, "other_rate": 1 / 3, "setup_fee": 0, "monthly_minimum": 0,
           "prior_auth_carcs": ["15", "197", "198"]}


class BillingIn(BaseModel):
    clinic_name: str = ""
    email: str = ""
    providers: int = 1


def _account_out(a: Account | None) -> dict:
    return {"configured": billing.configured(), "mode": billing.mode(), "pricing": PRICING,
            "status": a.billing_status if a else "none", "clinic_name": a.clinic_name if a else "",
            "email": a.email if a else "", "providers": a.providers if a else 1,
            "has_customer": bool(a and a.stripe_customer_id)}


def _base_url(request: Request) -> str:
    if settings.public_base_url:
        return settings.public_base_url
    proto = request.headers.get("x-forwarded-proto", request.url.scheme)
    host = request.headers.get("x-forwarded-host", request.headers.get("host", request.url.netloc))
    return f"{proto}://{host}"


@app.get("/api/pricing")
def pricing():
    return PRICING


@app.get("/api/billing")
def billing_status(owner: str = Depends(current_owner)):
    with SessionLocal() as db:
        return _account_out(db.get(Account, owner))


@app.post("/api/billing/checkout")
def billing_checkout(body: BillingIn, request: Request, owner: str = Depends(current_owner)):
    if not billing.configured():
        raise HTTPException(503, "Card setup is not open yet. Your scans stay free until it is.")
    clinic, email = body.clinic_name.strip()[:255], body.email.strip()[:255]
    if not clinic or "@" not in email:
        raise HTTPException(422, "Enter the clinic name and a billing email.")
    with SessionLocal() as db:
        a = db.get(Account, owner) or Account(owner_id=owner)
        a.clinic_name, a.email, a.providers = clinic, email, max(1, min(body.providers, 500))
        try:
            if not a.stripe_customer_id:
                a.stripe_customer_id = billing.create_customer(owner, email, clinic)
            url = billing.checkout_setup(a.stripe_customer_id, owner, _base_url(request))
        except RuntimeError as e:
            raise HTTPException(502, f"Stripe: {e}")
        if a.billing_status != "active":
            a.billing_status = "pending"
        db.add(a)
        _audit(db, owner, "billing.checkout", a.stripe_customer_id)
        db.commit()
    return {"url": url}


@app.post("/api/billing/confirm")
def billing_confirm(session_id: str = Query(..., max_length=255), owner: str = Depends(current_owner)):
    if not billing.configured():
        raise HTTPException(503, "Billing is not configured.")
    try:
        s = billing.session(session_id)
    except RuntimeError as e:
        raise HTTPException(502, f"Stripe: {e}")
    with SessionLocal() as db:
        a = db.get(Account, owner)
        if not a or s.get("customer") != a.stripe_customer_id:
            raise HTTPException(404, "Checkout session not found.")
        _apply_session(a, s)
        db.commit()
        return _account_out(a)


def _apply_session(a: Account, s: dict) -> None:
    si = s.get("setup_intent") or {}
    if s.get("status") == "complete" and (not isinstance(si, dict) or si.get("status") in (None, "succeeded")):
        a.billing_status = "active"
        if isinstance(si, dict) and si.get("payment_method"):
            a.payment_method = str(si["payment_method"])


@app.post("/api/billing/portal")
def billing_portal(request: Request, owner: str = Depends(current_owner)):
    with SessionLocal() as db:
        a = db.get(Account, owner)
    if not billing.configured() or not a or not a.stripe_customer_id:
        raise HTTPException(404, "No billing account yet.")
    try:
        return {"url": billing.portal(a.stripe_customer_id, _base_url(request))}
    except RuntimeError as e:
        raise HTTPException(502, f"Stripe: {e}")


@app.post("/api/billing/webhook", include_in_schema=False)
async def billing_webhook(request: Request):
    if not settings.stripe_webhook_secret:
        raise HTTPException(503, "Webhook secret not set.")
    payload = await request.body()
    try:
        ev = billing.verify_webhook(payload, request.headers.get("stripe-signature", ""), settings.stripe_webhook_secret)
    except (ValueError, json.JSONDecodeError) as e:
        raise HTTPException(400, f"Invalid webhook: {e}")
    obj = ev.get("data", {}).get("object", {})
    if ev.get("type") == "checkout.session.completed" and obj.get("mode") == "setup":
        owner = obj.get("client_reference_id") or obj.get("metadata", {}).get("owner_id")
        with SessionLocal() as db:
            a = db.get(Account, owner) if owner else None
            if a and obj.get("customer") == a.stripe_customer_id:
                si = obj.get("setup_intent")
                if isinstance(si, str):
                    try:
                        obj = {**obj, "setup_intent": billing.stripe("GET", f"/setup_intents/{si}")}
                    except RuntimeError:
                        obj = {**obj, "setup_intent": None}
                _apply_session(a, obj)
                _audit(db, owner, "billing.active", a.stripe_customer_id)
                db.commit()
    return {"received": True}


@app.api_route("/{path:path}", methods=["GET", "HEAD"], include_in_schema=False)
def spa(path: str):
    if path.startswith("api/"):
        return JSONResponse({"detail": "Not found"}, status_code=404)
    if not STATIC.is_dir():
        return JSONResponse({"detail": "Frontend not built"}, status_code=404)
    root = STATIC.resolve()
    for cand in (path, f"{path}.html", f"{path}/index.html"):
        f = (STATIC / cand).resolve() if cand else STATIC / "index.html"
        if cand and root in f.parents and f.is_file():
            return FileResponse(f)
    if not path:
        return FileResponse(STATIC / "index.html")
    nf = STATIC / "404.html"
    return FileResponse(nf, status_code=404) if nf.is_file() else JSONResponse({"detail": "Not found"}, status_code=404)
