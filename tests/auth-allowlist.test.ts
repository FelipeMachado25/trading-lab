import { describe, expect, it } from "vitest";
import { isAllowedLogin } from "@/lib/auth/allowlist";

describe("login allowlist (fase 0 · prueba 3)", () => {
  const allowed = "felipe-gh";

  it("accepts the allowed account, ignoring case and spaces", () => {
    expect(isAllowedLogin("felipe-gh", allowed)).toBe(true);
    expect(isAllowedLogin("Felipe-GH", allowed)).toBe(true);
    expect(isAllowedLogin(" felipe-gh ", ` ${allowed} `)).toBe(true);
  });

  it("rejects any other account", () => {
    for (const other of ["someone", "felipe-gh2", "felipe", "felipe-gh.evil", ""]) {
      expect(isAllowedLogin(other, allowed)).toBe(false);
    }
  });

  it("rejects missing or non-string logins", () => {
    for (const bad of [undefined, null, 42, {}, ["felipe-gh"]]) {
      expect(isAllowedLogin(bad, allowed)).toBe(false);
    }
  });

  it("accepts several accounts separated by commas, and nothing else", () => {
    expect(isAllowedLogin("ana", "felipe-gh, Ana ,bob")).toBe(true);
    expect(isAllowedLogin("bob", "felipe-gh,ana,bob")).toBe(true);
    expect(isAllowedLogin("an", "felipe-gh,ana,bob")).toBe(false);
    expect(isAllowedLogin("", "felipe-gh,,")).toBe(false);
  });

  it("denies everyone when the allowlist is not configured", () => {
    expect(isAllowedLogin("felipe-gh", undefined)).toBe(false);
    expect(isAllowedLogin("felipe-gh", "")).toBe(false);
    expect(isAllowedLogin("felipe-gh", "   ")).toBe(false);
  });
});

import { allowedLogins, isLocalHost, isLocalMode, localRequestAllowed } from "@/lib/auth/mode";

describe("AUTH_MODE=local (self-hosted, no login)", () => {
  it("is off unless asked for, and then the Python API accepts the 'local' subject", () => {
    expect(isLocalMode({})).toBe(false);
    expect(isLocalMode({ AUTH_MODE: "github" })).toBe(false);
    expect(isLocalMode({ AUTH_MODE: " Local " })).toBe(true);
    expect(allowedLogins({ AUTH_MODE: "local", ALLOWED_GITHUB_LOGIN: "x" })).toBe("local");
    expect(allowedLogins({ ALLOWED_GITHUB_LOGIN: "x" })).toBe("x");
  });

  it("only accepts requests from this machine unless explicitly allowed", () => {
    for (const h of ["localhost:3000", "127.0.0.1", "[::1]:3000", "LOCALHOST"]) expect(isLocalHost(h)).toBe(true);
    for (const h of ["example.com", "192.168.1.10:3000", "localhost.evil.com", "", null]) expect(isLocalHost(h)).toBe(false);
    expect(localRequestAllowed("192.168.1.10:3000", {})).toBe(false);
    expect(localRequestAllowed("192.168.1.10:3000", { AUTH_LOCAL_ALLOW_REMOTE: "1" })).toBe(true);
  });
});
