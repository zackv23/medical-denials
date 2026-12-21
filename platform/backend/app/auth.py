"""Request authentication.

Clerk session tokens (RS256) are verified against the instance JWKS, whose URL is derived from the
publishable key, or against CLERK_JWT_KEY (PEM) when set. Data is scoped to the Clerk user id.
If Clerk is not configured, APP_ACCESS_TOKEN acts as a single shared bearer token.
"""
from __future__ import annotations

import base64
import hmac
from functools import lru_cache

import jwt
from fastapi import Header, HTTPException, Request

from .config import settings


def clerk_frontend_api() -> str:
    pk = settings.clerk_publishable_key
    if not pk.startswith(("pk_test_", "pk_live_")):
        return ""
    enc = pk.split("_", 2)[2]
    enc += "=" * (-len(enc) % 4)
    try:
        return base64.b64decode(enc).decode().rstrip("$")
    except Exception:
        return ""


@lru_cache(maxsize=1)
def _jwks_client() -> jwt.PyJWKClient | None:
    fapi = clerk_frontend_api()
    return jwt.PyJWKClient(f"https://{fapi}/.well-known/jwks.json", cache_keys=True, lifespan=3600) if fapi else None


def _verify_clerk(token: str, request: Request) -> str:
    if settings.clerk_jwt_key:
        key = settings.clerk_jwt_key.replace("\\n", "\n")
    else:
        client = _jwks_client()
        if client is None:
            raise HTTPException(401, "Sign-in is not configured.")
        key = client.get_signing_key_from_jwt(token).key
    try:
        claims = jwt.decode(token, key, algorithms=["RS256"], options={"require": ["exp", "sub"]}, leeway=10)
    except jwt.PyJWTError as e:
        raise HTTPException(401, f"Invalid session: {e}") from e
    fapi = clerk_frontend_api()
    if fapi and claims.get("iss") not in (f"https://{fapi}",):
        raise HTTPException(401, "Session issuer mismatch.")
    azp = claims.get("azp")
    if azp:
        allowed = set(settings.clerk_authorized_parties) | {str(request.base_url).rstrip("/"), request.headers.get("origin", "")}
        if azp not in allowed and not azp.startswith(("http://localhost", "http://127.0.0.1")):
            raise HTTPException(401, "Session was issued for another site.")
    return f"clerk:{claims['sub']}"


def current_owner(request: Request, authorization: str = Header(default="")) -> str:
    token = authorization[7:].strip() if authorization.lower().startswith("bearer ") else request.cookies.get("__session", "")
    if settings.clerk_publishable_key:
        if not token:
            raise HTTPException(401, "Sign in to continue.")
        return _verify_clerk(token, request)
    if settings.access_token:
        if token and hmac.compare_digest(token, settings.access_token):
            return "token:shared"
        raise HTTPException(401, "Access token required.")
    raise HTTPException(503, "Authentication is not configured: set CLERK_PUBLISHABLE_KEY or APP_ACCESS_TOKEN in .env.master.")
