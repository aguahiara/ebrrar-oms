// Secure public-link token + slug generation for Direct Customer Ordering links.
// Pure and dependency-free (Web Crypto global — available in Node, the browser,
// and Vitest). The token is a high-entropy, non-sequential secret; internal row
// ids are never used as the public access token.

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

/**
 * Generate a public ordering-link token: prefix + 24 random bytes (48 hex
 * chars). Non-sequential and unguessable; safe to place in a public URL.
 */
export function generateOrderingLinkToken(): string {
  return `lnk_${randomHex(24)}`;
}

/** URL-friendly slug from a human name (no secret value). */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/**
 * Human-friendly slug with a short random suffix so slugs stay unique and are
 * not guessable from the name alone. The slug is a convenience label — the
 * token remains the access secret.
 */
export function generateOrderingLinkSlug(name: string): string {
  const base = slugify(name) || "link";
  return `${base}-${randomHex(3)}`;
}

/** Basic shape check for a generated token. */
export function isWellFormedToken(token: string): boolean {
  return /^lnk_[0-9a-f]{48}$/.test(token);
}
