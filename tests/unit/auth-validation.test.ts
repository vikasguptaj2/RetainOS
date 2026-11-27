import { describe, expect, it } from "vitest";
import { sanitizeNextRedirect } from "@/lib/validation/auth";

describe("auth validation", () => {
  it("allows only local relative redirect paths", () => {
    expect(sanitizeNextRedirect("/merchant/returns")).toBe("/merchant/returns");
    expect(sanitizeNextRedirect("https://evil.example")).toBe("/account");
    expect(sanitizeNextRedirect("//evil.example")).toBe("/account");
    expect(sanitizeNextRedirect(undefined)).toBe("/account");
  });
});
