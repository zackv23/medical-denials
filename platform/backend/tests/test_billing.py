import hashlib
import hmac
import json
import os
import time

os.environ.setdefault("DATABASE_URL", "sqlite:///./test-proclaim.db")
os.environ.setdefault("APP_ACCESS_TOKEN", "test-token")

from fastapi.testclient import TestClient  # noqa: E402

from app import billing  # noqa: E402
from app.config import settings  # noqa: E402
from app.main import app  # noqa: E402

H = {"Authorization": "Bearer test-token"}


def sign(payload: bytes, secret: str, t: int | None = None) -> str:
    t = t or int(time.time())
    return f"t={t},v1=" + hmac.new(secret.encode(), f"{t}.".encode() + payload, hashlib.sha256).hexdigest()


def test_billing_off_until_keys(monkeypatch):
    monkeypatch.setattr(settings, "stripe_secret_key", "")
    with TestClient(app) as c:
        assert c.get("/api/config").json()["billing"] == "off"
        b = c.get("/api/billing", headers=H).json()
        assert b["configured"] is False and b["status"] == "none" and b["pricing"]["prior_auth_rate"] == 0.03
        r = c.post("/api/billing/checkout", headers=H, json={"clinic_name": "Test Peds", "email": "billing@example.test"})
        assert r.status_code == 503


def test_checkout_confirm_and_webhook(monkeypatch):
    calls = []

    def fake(method, path, data=None):
        calls.append((method, path, data))
        if path == "/customers":
            return {"id": "cus_TEST1"}
        if path == "/checkout/sessions":
            assert data["mode"] == "setup" and data["customer"] == "cus_TEST1"
            return {"id": "cs_test_1", "url": "https://checkout.stripe.test/cs_test_1"}
        if path.startswith("/checkout/sessions/cs_test_1"):
            return {"id": "cs_test_1", "customer": "cus_TEST1", "status": "complete", "setup_intent": {"status": "succeeded", "payment_method": "pm_1"}}
        if path.startswith("/setup_intents/"):
            return {"status": "succeeded", "payment_method": "pm_2"}
        raise AssertionError(path)

    monkeypatch.setattr(settings, "stripe_secret_key", "sk_test_x")
    monkeypatch.setattr(settings, "stripe_webhook_secret", "whsec_test")
    monkeypatch.setattr(billing, "stripe", fake)
    with TestClient(app) as c:
        assert c.post("/api/billing/checkout", headers=H, json={"clinic_name": "", "email": "x"}).status_code == 422
        r = c.post("/api/billing/checkout", headers=H, json={"clinic_name": "Test Peds", "email": "billing@example.test", "providers": 2})
        assert r.status_code == 200 and r.json()["url"].startswith("https://checkout.stripe.test/")
        assert c.get("/api/billing", headers=H).json()["status"] == "pending"
        assert c.post("/api/billing/confirm?session_id=cs_test_1", headers=H).json()["status"] == "active"
        payload = json.dumps({"type": "checkout.session.completed", "data": {"object": {
            "mode": "setup", "customer": "cus_TEST1", "client_reference_id": "token:shared", "status": "complete", "setup_intent": "seti_1"}}}).encode()
        assert c.post("/api/billing/webhook", content=payload, headers={"stripe-signature": "t=1,v1=bad"}).status_code == 400
        assert c.post("/api/billing/webhook", content=payload, headers={"stripe-signature": sign(payload, "whsec_test")}).status_code == 200


def test_flatten():
    assert billing._flatten({"a": {"b": 1}, "c": ["x", "y"], "d": None, "e": True}) == [("a[b]", "1"), ("c[0]", "x"), ("c[1]", "y"), ("e", "true")]
