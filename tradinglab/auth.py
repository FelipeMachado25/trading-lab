"""Short-lived tokens minted by the Next.js app (src/lib/auth/pyToken.ts) for the Python API.

Format: base64url(json {"sub": login, "exp": unix_seconds}) + "." + base64url(HMAC-SHA256(payload_b64)).
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time


def _b64d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def sign(payload: dict, secret: str) -> str:
    body = _b64e(json.dumps(payload, separators=(",", ":")).encode())
    mac = hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest()
    return f"{body}.{_b64e(mac)}"


def allowed_logins(env) -> str | None:
    """Mirror of src/lib/auth/mode.ts: AUTH_MODE=local → "local"; otherwise ALLOWED_GITHUB_LOGIN (comma-separated)."""
    return "local" if (env.get("AUTH_MODE") or "").strip().lower() == "local" else env.get("ALLOWED_GITHUB_LOGIN")


def verify(token: str | None, secret: str | None, allowed_login: str | None, now: float | None = None) -> bool:
    allowed = {s.strip().lower() for s in (allowed_login or "").split(",") if s.strip()}
    if not token or not secret or not allowed:
        return False
    try:
        body, mac = token.split(".", 1)
        want = hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest()
        if not hmac.compare_digest(want, _b64d(mac)):
            return False
        payload = json.loads(_b64d(body))
    except Exception:
        return False
    if not isinstance(payload, dict) or not isinstance(payload.get("exp"), (int, float)):
        return False
    if payload["exp"] < (now if now is not None else time.time()):
        return False
    sub = payload.get("sub")
    return isinstance(sub, str) and sub.strip().lower() in allowed
