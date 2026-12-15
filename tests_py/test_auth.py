from tradinglab import auth
from tradinglab.auth import sign, verify

SECRET = "test-secret"
# Shared vector: tests/py-token.test.ts must produce exactly this token.
VECTOR = sign({"sub": "FelipeMachado25", "exp": 2000000000}, SECRET)


def test_vector_is_stable():
    assert VECTOR == "eyJzdWIiOiJGZWxpcGVNYWNoYWRvMjUiLCJleHAiOjIwMDAwMDAwMDB9.-vXEfSYUxoetFrhOLdaOuh1blrE_jy3fYQviM0gPwCQ"


def test_valid_token_for_allowed_login():
    assert verify(VECTOR, SECRET, "felipemachado25", now=1_900_000_000)


def test_rejections():
    assert not verify(VECTOR, SECRET, "someone-else", now=1_900_000_000)
    assert not verify(VECTOR, "other-secret", "FelipeMachado25", now=1_900_000_000)
    assert not verify(VECTOR, SECRET, "FelipeMachado25", now=2_000_000_001)  # expired
    assert not verify(VECTOR, SECRET, "", now=1)  # allowlist not configured
    assert not verify(VECTOR, None, "FelipeMachado25", now=1)  # secret not configured
    assert not verify(None, SECRET, "FelipeMachado25", now=1)
    assert not verify("garbage", SECRET, "FelipeMachado25", now=1)
    body, mac = VECTOR.split(".")
    assert not verify(body[:-2] + "xx." + mac, SECRET, "FelipeMachado25", now=1)  # tampered


def test_several_logins_and_local_mode():
    tok = auth.sign({"sub": "ana", "exp": 2_000_000_000}, "s")
    assert auth.verify(tok, "s", "felipe-gh, Ana", now=0)
    assert not auth.verify(tok, "s", "felipe-gh,an", now=0)
    assert auth.allowed_logins({"AUTH_MODE": "local", "ALLOWED_GITHUB_LOGIN": "x"}) == "local"
    assert auth.allowed_logins({"ALLOWED_GITHUB_LOGIN": "x"}) == "x"
    assert auth.verify(auth.sign({"sub": "local", "exp": 2_000_000_000}, "s"), "s", auth.allowed_logins({"AUTH_MODE": "local"}), now=0)
