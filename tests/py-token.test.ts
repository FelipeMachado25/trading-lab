import { describe, expect, it } from "vitest";
import { mintPyToken, signPyToken, PY_TOKEN_TTL_S } from "@/lib/auth/pyToken";

describe("token for the Python API", () => {
  it("matches the vector in tests_py/test_auth.py byte for byte", () => {
    expect(signPyToken({ sub: "FelipeMachado25", exp: 2000000000 }, "test-secret")).toBe(
      "eyJzdWIiOiJGZWxpcGVNYWNoYWRvMjUiLCJleHAiOjIwMDAwMDAwMDB9.-vXEfSYUxoetFrhOLdaOuh1blrE_jy3fYQviM0gPwCQ",
    );
  });

  it("expires after the TTL", () => {
    const { exp } = mintPyToken("x", "s", 1_000_000_000_000);
    expect(exp).toBe(1_000_000_000 + PY_TOKEN_TTL_S);
  });
});
