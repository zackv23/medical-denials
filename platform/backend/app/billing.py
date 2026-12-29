"""Stripe billing for the platform: Checkout in setup mode saves a clinic's card; nothing is charged at signup.

Fees are a share of denied claims worked (3% prior-auth denials, 1/3 other denials), invoiced later against the saved card.
Configured only by STRIPE_SECRET_KEY (+ STRIPE_WEBHOOK_SECRET). Without them every endpoint reports billing as not configured.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import time
import urllib.parse
import urllib.request

from .config import settings

API = "https://api.stripe.com/v1"


def configured() -> bool:
    return bool(settings.stripe_secret_key)


def mode() -> str:
    k = settings.stripe_secret_key
    return "live" if k.startswith(("sk_live_", "rk_live_")) else ("test" if k else "off")


def _flatten(d: dict, prefix: str = "") -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for k, v in d.items():
        key = f"{prefix}[{k}]" if prefix else k
        if isinstance(v, dict):
            out += _flatten(v, key)
        elif isinstance(v, list):
            for i, x in enumerate(v):
                out += _flatten(x, f"{key}[{i}]") if isinstance(x, dict) else [(f"{key}[{i}]", str(x))]
        elif v is not None:
            out.append((key, "true" if v is True else "false" if v is False else str(v)))
    return out


def stripe(method: str, path: str, data: dict | None = None) -> dict:
    body = urllib.parse.urlencode(_flatten(data or {})).encode() if data else None
    req = urllib.request.Request(f"{API}{path}", data=body, method=method, headers={
        "Authorization": f"Bearer {settings.stripe_secret_key}", "Stripe-Version": "2025-03-31.basil",
        "Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read()).get("error", {}).get("message", "")
        except Exception:
            msg = ""
        raise RuntimeError(msg or f"Stripe error {e.code}") from None


def create_customer(owner: str, email: str, clinic: str) -> str:
    return stripe("POST", "/customers", {"email": email or None, "name": clinic or None, "metadata": {"owner_id": owner}})["id"]


def checkout_setup(customer: str, owner: str, base_url: str) -> str:
    s = stripe("POST", "/checkout/sessions", {
        "mode": "setup", "customer": customer, "currency": "usd", "payment_method_types": ["card", "us_bank_account"],
        "client_reference_id": owner, "metadata": {"owner_id": owner},
        "success_url": f"{base_url}/billing?status=success&session_id={{CHECKOUT_SESSION_ID}}",
        "cancel_url": f"{base_url}/billing?status=cancel"})
    return s["url"]


def portal(customer: str, base_url: str) -> str:
    return stripe("POST", "/billing_portal/sessions", {"customer": customer, "return_url": f"{base_url}/billing"})["url"]


def session(session_id: str) -> dict:
    return stripe("GET", f"/checkout/sessions/{urllib.parse.quote(session_id)}?expand[]=setup_intent")


def verify_webhook(payload: bytes, header: str, secret: str, tolerance: int = 300) -> dict:
    parts = dict(p.split("=", 1) for p in header.split(",") if "=" in p)
    sigs = [p.split("=", 1)[1] for p in header.split(",") if p.startswith("v1=")]
    t = parts.get("t", "")
    if not t.isdigit() or abs(time.time() - int(t)) > tolerance:
        raise ValueError("timestamp outside tolerance")
    want = hmac.new(secret.encode(), f"{t}.".encode() + payload, hashlib.sha256).hexdigest()
    if not any(hmac.compare_digest(want, s) for s in sigs):
        raise ValueError("bad signature")
    return json.loads(payload)
