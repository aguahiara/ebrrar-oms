// Pure constants for ordering links (safe to import from tests and the browser).
// The service module (lib/ordering-links.ts) is server-only; this holds the
// values that need to be shared without pulling in the DB layer.

/** New ordering links ALWAYS start inactive — activation is gated on readiness. */
export const NEW_ORDERING_LINK_STATUS = "inactive" as const;
