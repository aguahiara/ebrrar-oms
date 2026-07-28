import { describe, expect, it } from "vitest";
import {
  generateOrderingLinkSlug,
  generateOrderingLinkToken,
  isWellFormedToken,
  slugify,
} from "../ordering-link-token";
import { NEW_ORDERING_LINK_STATUS } from "../ordering-links-constants";

describe("ordering-link token generation", () => {
  it("produces a well-formed, prefixed, hex token", () => {
    const t = generateOrderingLinkToken();
    expect(isWellFormedToken(t)).toBe(true);
    expect(t.startsWith("lnk_")).toBe(true);
  });

  it("is non-sequential — successive tokens differ", () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateOrderingLinkToken()));
    expect(tokens.size).toBe(50);
  });

  it("never reuses an internal id shape (high entropy, not guessable)", () => {
    const t = generateOrderingLinkToken();
    // 24 random bytes = 48 hex chars of entropy.
    expect(t.replace("lnk_", "")).toHaveLength(48);
  });
});

describe("slug generation", () => {
  it("slugifies a name", () => {
    expect(slugify("Week of 27 Jul — Lekki!")).toBe("week-of-27-jul-lekki");
  });
  it("appends a random suffix for uniqueness", () => {
    const a = generateOrderingLinkSlug("Lekki");
    const b = generateOrderingLinkSlug("Lekki");
    expect(a).not.toBe(b);
    expect(a.startsWith("lekki-")).toBe(true);
  });
});

describe("new links default to inactive", () => {
  it("uses inactive as the created status", () => {
    expect(NEW_ORDERING_LINK_STATUS).toBe("inactive");
  });
});
