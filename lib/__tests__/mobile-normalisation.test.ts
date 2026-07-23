import { describe, expect, it } from "vitest";
import { normaliseEmail, normaliseMobile } from "../mobile-normalisation";

describe("normaliseMobile — Nigerian numbers", () => {
  it("converts a local 0-prefixed number to 234 form", () => {
    const r = normaliseMobile("08012345678");
    expect(r).toMatchObject({ ok: true, normalized: "2348012345678", isNigerian: true });
  });

  it("normalises +234 with spaces", () => {
    const r = normaliseMobile("+234 801 234 5678");
    expect(r).toMatchObject({ ok: true, normalized: "2348012345678" });
  });

  it("leaves an already-normalised 234 number unchanged", () => {
    const r = normaliseMobile("2348012345678");
    expect(r).toMatchObject({ ok: true, normalized: "2348012345678" });
  });

  it("strips brackets, hyphens and dots", () => {
    expect(normaliseMobile("(0801) 234-5678")).toMatchObject({ ok: true, normalized: "2348012345678" });
    expect(normaliseMobile("0801.234.5678")).toMatchObject({ ok: true, normalized: "2348012345678" });
  });

  it("accepts a bare 10-digit national mobile", () => {
    expect(normaliseMobile("8012345678")).toMatchObject({ ok: true, normalized: "2348012345678" });
  });

  it("preserves the entered value as raw", () => {
    const r = normaliseMobile("  08012345678 ");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.raw).toBe("08012345678");
  });
});

describe("normaliseMobile — rejects invalid values", () => {
  it("rejects empty", () => {
    expect(normaliseMobile("").ok).toBe(false);
    expect(normaliseMobile("   ").ok).toBe(false);
  });

  it("rejects non-digits", () => {
    expect(normaliseMobile("0801ABC5678").ok).toBe(false);
  });

  it("rejects too-short numbers", () => {
    expect(normaliseMobile("0801234").ok).toBe(false);
  });

  it("rejects a non-mobile Nigerian prefix (not 7/8/9)", () => {
    expect(normaliseMobile("02012345678").ok).toBe(false);
  });
});

describe("normaliseMobile — international numbers are not coerced", () => {
  it("keeps an explicit non-Nigerian international number as digits", () => {
    const r = normaliseMobile("+1 415 555 2671");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.isNigerian).toBe(false);
      expect(r.normalized).toBe("14155552671");
      expect(r.normalized.startsWith("234")).toBe(false);
    }
  });
});

describe("normaliseEmail", () => {
  it("lowercases and trims", () => {
    expect(normaliseEmail("  Foo@Bar.COM ")).toBe("foo@bar.com");
  });
  it("returns null for empty/undefined", () => {
    expect(normaliseEmail("")).toBeNull();
    expect(normaliseEmail(null)).toBeNull();
    expect(normaliseEmail(undefined)).toBeNull();
  });
});
