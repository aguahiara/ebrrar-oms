/**
 * Protein parsing, default resolution, and cut/size conversion for the
 * Kitchen Quantity Estimation module (Phase 1).
 *
 * Pure functions — no database access — so the whole module is unit-testable.
 * Database plumbing lives in lib/kitchen-calculation.ts.
 *
 * Responsibilities:
 *   • Split multi-protein order text ("Chicken and Beef") into protein lines.
 *   • Extract explicit quantity / chicken cut / turkey size / fish type from
 *     each protein token ("2 pieces Cut 8", "Small Turkey", "Titus Fish").
 *   • Resolve missing values from the customer's portion_protein_rules and
 *     the global defaults (Turkey → Large, Fish → Hake), recording every
 *     applied default as a CalculationAssumption.
 *   • Convert chicken cuts to whole-chicken equivalents
 *     (Cut 4 = ¼, Cut 8 = ⅛, Cut 10 = ⅒; so 2 × Cut 8 = 0.25 whole).
 */

import { KNOWN_PROTEIN_NAMES, resolveProteinAlias } from "./parse-order";
import {
  CHICKEN_CUT_FRACTIONS,
  FISH_DEFAULT_SUBTYPE,
  TURKEY_DEFAULT_SIZE,
  type AssumptionSeverity,
  type ChickenCut,
  type ParsedProteinLine,
  type PortionProteinRule,
  type ResolvedProteinLine,
  type TurkeySize,
} from "./kitchen-types";

// Local plain-text normaliser (lowercase, strip punctuation, collapse spaces).
// Deliberately NOT lib/matchMeal's normalize(): matchMeal imports via "@/"
// path aliases, which vitest cannot resolve (this module follows
// lib/parse-order.ts's convention of staying alias-free so tests can load it).
function normalize(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[().,;:!?'"-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ─── Protein text splitting ───────────────────────────────────────────────────

/**
 * Separators between protein choices within a protein phrase.
 * Mirrors lib/parse-order.ts conventions: `+`, `,`, `/`, `&`, and word "and".
 */
const PROTEIN_SEP_RE = /\s*\+\s*|\s*,\s*|\s*\/\s*|\s*&\s*|\s+and\s+/i;

/** Sentinel written by the upload pipeline when a line needs no protein. */
const NO_PROTEIN_SENTINEL = "(no protein)";

/**
 * Split a raw protein phrase into individual protein tokens.
 * "Chicken and Beef"        → ["Chicken", "Beef"]
 * "Fish, Beef & Assorted"   → ["Fish", "Beef", "Assorted"]
 * "(No protein)" / "" / null → []
 */
export function splitProteinText(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === NO_PROTEIN_SENTINEL) return [];

  return trimmed
    .split(PROTEIN_SEP_RE)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

// ─── Token attribute extraction ───────────────────────────────────────────────

/** "cut 4" / "cut4" / "cut-8" / "cut of 10" → canonical ChickenCut label. */
const CUT_RE = /\bcut\s*(?:of\s*)?[- ]?(4|8|10)\b/i;

/** Leading or embedded quantity: "2 pieces", "x2", "2pcs", "3 cuts". */
const QTY_RE = /(?:^|\s|x)(\d+(?:\.\d+)?)\s*(?:x\s)?(?:pieces?|pcs?|cuts?|portions?)?\b/i;

/** Turkey size words. */
const SIZE_RE = /\b(small|large)\b/i;

/**
 * Known fish types. Used to recognise an explicit fish subtype inside a
 * token such as "Titus Fish" or "Fish (Croaker)". Extend as vocabulary grows.
 */
const FISH_TYPES = [
  "Hake",
  "Titus",
  "Croaker",
  "Mackerel",
  "Tilapia",
  "Catfish",
  "Panla",
  "Kote",
];

function extractCut(token: string): ChickenCut | null {
  const m = CUT_RE.exec(token);
  if (!m) return null;
  return `Cut ${m[1]}` as ChickenCut;
}

function extractQuantity(token: string): number | null {
  // Ignore digits that belong to a cut label ("Cut 8" is not a quantity).
  const withoutCut = token.replace(CUT_RE, " ");
  const m = QTY_RE.exec(withoutCut);
  if (!m) return null;
  const qty = Number(m[1]);
  return Number.isFinite(qty) && qty > 0 ? qty : null;
}

function extractSize(token: string): TurkeySize | null {
  const m = SIZE_RE.exec(token);
  if (!m) return null;
  return (m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()) as TurkeySize;
}

function extractFishSubtype(token: string): string | null {
  const core = normalize(token);
  for (const type of FISH_TYPES) {
    const typeCore = normalize(type);
    if (
      core === typeCore ||
      core.startsWith(`${typeCore} `) ||
      core.includes(` ${typeCore} `) ||
      core.endsWith(` ${typeCore}`)
    ) {
      return type;
    }
  }
  return null;
}

// ─── Canonical protein identification ────────────────────────────────────────
//
// Reuses lib/parse-order.ts's alias resolution and KNOWN_PROTEIN_NAMES —
// the single source of truth for protein vocabulary (Business Rule §12).
// One portioning-specific addition: fish-type canonicals ("Titus", "Hake",
// "Croaker", …) identify as "Fish", with the type captured as the subtype,
// because portion rules are defined per protein family, not per fish type.

const FISH_TYPE_SET = new Set(FISH_TYPES.map((t) => t.toLowerCase()));

/** Case-corrected lookup for canonical names ("assorted meat" → "Assorted Meat"). */
const KNOWN_PROTEIN_BY_LOWER = new Map(
  KNOWN_PROTEIN_NAMES.map((n) => [n.toLowerCase(), n]),
);

/** Strip quantity / cut / size annotations, leaving only the protein words. */
function stripAttributeWords(token: string): string {
  return normalize(
    token
      .replace(CUT_RE, " ")
      .replace(QTY_RE, " ")
      .replace(SIZE_RE, " ")
      .replace(/\b(pieces?|pcs?|cuts?|portions?|x)\b/gi, " "),
  );
}

/** Map a canonical protein name to its portioning identity (fish types → Fish). */
function toPortionIdentity(canonical: string): string {
  return FISH_TYPE_SET.has(canonical.toLowerCase()) ? "Fish" : canonical;
}

/**
 * Identify the canonical protein type inside a token.
 * "2 pieces Cut 8 Chicken" → "Chicken"; "Titus Fish" / "Titus" → "Fish";
 * "assorted" → "Assorted Meat". Falls back to the day's protein vocabulary
 * (e.g. "Cowleg", "Peppered Pomo"); returns null when nothing matches.
 */
export function identifyProteinType(
  token: string,
  vocabNames: string[] = [],
): string | null {
  const stripped = stripAttributeWords(token);
  if (!stripped) return null;

  // 1. Exact / starts-with alias resolution on the attribute-free token.
  const aliased = resolveProteinAlias(stripped);
  const cased = KNOWN_PROTEIN_BY_LOWER.get(aliased);
  if (cased) return toPortionIdentity(cased);

  // 2. Containment scan over canonical names and the day's vocabulary,
  //    longest first so "Assorted Meat" wins over shorter names.
  const candidates = [...KNOWN_PROTEIN_NAMES, ...vocabNames].sort(
    (a, b) => b.length - a.length,
  );
  for (const name of candidates) {
    const nameCore = normalize(name);
    if (!nameCore) continue;
    if (
      stripped === nameCore ||
      stripped.startsWith(`${nameCore} `) ||
      stripped.includes(` ${nameCore} `) ||
      stripped.endsWith(` ${nameCore}`)
    ) {
      return toPortionIdentity(name);
    }
  }

  return null;
}

// ─── Parsing ──────────────────────────────────────────────────────────────────

export type ParseProteinResult = {
  lines: ParsedProteinLine[];
  /** Tokens that could not be identified as any known protein. */
  unknownTokens: string[];
};

/**
 * Parse a raw protein phrase into structured protein lines.
 * Returns explicit values only — defaults are applied by resolveProteinLines.
 */
export function parseProteinText(
  raw: string | null | undefined,
  vocabNames: string[] = [],
): ParseProteinResult {
  const tokens = splitProteinText(raw);
  const lines: ParsedProteinLine[] = [];
  const unknownTokens: string[] = [];

  for (const token of tokens) {
    const proteinType = identifyProteinType(token, vocabNames);
    if (!proteinType) {
      unknownTokens.push(token);
      continue;
    }
    lines.push({
      proteinType,
      quantity: extractQuantity(token),
      cut: extractCut(token),
      size: proteinType === "Turkey" ? extractSize(token) : null,
      subtype: proteinType === "Fish" ? extractFishSubtype(token) : null,
    });
  }

  return { lines, unknownTokens };
}

// ─── Chicken conversion ───────────────────────────────────────────────────────

/**
 * Whole-chicken equivalent of `pieces` of chicken at the given cut.
 * 2 × Cut 8 → 0.25; 50 × Cut 4 → 12.5. Returns null for unknown cuts.
 */
export function chickenWholeEquivalent(
  cut: string | null | undefined,
  pieces: number,
): number | null {
  if (!cut) return null;
  const fraction = CHICKEN_CUT_FRACTIONS[cut as ChickenCut];
  if (fraction === undefined) return null;
  return pieces * fraction;
}

// ─── Default resolution ───────────────────────────────────────────────────────

export type AssumptionDraft = {
  issue: string;
  system_action: string;
  severity: AssumptionSeverity;
};

export type ResolveProteinResult = {
  line: ResolvedProteinLine;
  assumptions: AssumptionDraft[];
};

/** Find the portion rule matching a protein type (normalised comparison). */
export function findProteinRule(
  proteinType: string,
  rules: PortionProteinRule[],
): PortionProteinRule | null {
  const core = normalize(proteinType);
  return rules.find((r) => normalize(r.protein_type) === core) ?? null;
}

/**
 * Apply customer defaults and global rules to a parsed protein line.
 *
 * Default rules (spec §4):
 *   • Turkey size unstated   → Large              (Assumption)
 *   • Fish type unstated     → Hake               (Assumption)
 *   • Chicken cut unstated   → customer default   (Assumption; Warning if none)
 *   • Quantity unstated      → customer default   (Assumption; Warning if none)
 */
export function resolveProteinLine(
  parsed: ParsedProteinLine,
  rule: PortionProteinRule | null,
): ResolveProteinResult {
  const assumptions: AssumptionDraft[] = [];
  const isChicken = normalize(parsed.proteinType) === "chicken";
  const isTurkey = normalize(parsed.proteinType) === "turkey";
  const isFish = normalize(parsed.proteinType) === "fish";

  let isFromDefault = false;

  // ── Quantity ────────────────────────────────────────────────────────────────
  let quantity: number;
  if (parsed.quantity !== null) {
    quantity = parsed.quantity;
  } else if (rule) {
    quantity = rule.default_quantity;
    isFromDefault = true;
    assumptions.push({
      issue: `${parsed.proteinType} quantity not stated`,
      system_action: `Customer default quantity applied (${rule.default_quantity} ${rule.unit})`,
      severity: "Assumption",
    });
  } else {
    quantity = 1;
    isFromDefault = true;
    assumptions.push({
      issue: `${parsed.proteinType} quantity not stated and no customer default exists`,
      system_action: "Fallback quantity of 1 applied — review portion profile",
      severity: "Warning",
    });
  }

  // ── Chicken cut ─────────────────────────────────────────────────────────────
  let cut: string | null = parsed.cut;
  if (isChicken && !cut) {
    if (rule?.default_cut) {
      cut = rule.default_cut;
      isFromDefault = true;
      assumptions.push({
        issue: "Chicken cut not stated",
        system_action: `Customer default ${rule.default_cut} applied`,
        severity: "Assumption",
      });
    } else {
      assumptions.push({
        issue: "Chicken cut not stated and no customer default exists",
        system_action: "Whole-chicken equivalent cannot be calculated — review portion profile",
        severity: "Warning",
      });
    }
  }

  // ── Turkey size ─────────────────────────────────────────────────────────────
  let size: string | null = parsed.size;
  if (isTurkey && !size) {
    if (rule?.default_size) {
      size = rule.default_size;
      isFromDefault = true;
      assumptions.push({
        issue: "Turkey size not stated",
        system_action: `Customer default ${rule.default_size} applied`,
        severity: "Assumption",
      });
    } else {
      size = TURKEY_DEFAULT_SIZE;
      isFromDefault = true;
      assumptions.push({
        issue: "Turkey size not stated",
        system_action: `${TURKEY_DEFAULT_SIZE} turkey assumed`,
        severity: "Assumption",
      });
    }
  }

  // ── Fish type ───────────────────────────────────────────────────────────────
  let subtype: string | null = parsed.subtype;
  if (isFish && !subtype) {
    if (rule?.default_subtype) {
      subtype = rule.default_subtype;
      isFromDefault = true;
      assumptions.push({
        issue: "Fish type not stated",
        system_action: `Customer default ${rule.default_subtype} applied`,
        severity: "Assumption",
      });
    } else {
      subtype = FISH_DEFAULT_SUBTYPE;
      isFromDefault = true;
      assumptions.push({
        issue: "Fish type not stated",
        system_action: `${FISH_DEFAULT_SUBTYPE} fish assumed`,
        severity: "Assumption",
      });
    }
  }

  return {
    line: {
      proteinType: parsed.proteinType,
      quantity,
      unit: rule?.unit ?? "Pieces",
      cut,
      size,
      subtype,
      isFromDefault,
      wholeChickenEquivalent: isChicken ? chickenWholeEquivalent(cut, quantity) : null,
    },
    assumptions,
  };
}

/**
 * Parse and resolve a raw protein phrase in one step.
 * Unknown tokens produce Error-severity assumption drafts (spec §8: unknown
 * protein type → flagged for review, excluded from totals).
 */
export function resolveProteinText(
  raw: string | null | undefined,
  rules: PortionProteinRule[],
  vocabNames: string[] = [],
): { lines: ResolvedProteinLine[]; assumptions: AssumptionDraft[] } {
  const { lines: parsed, unknownTokens } = parseProteinText(raw, vocabNames);

  const lines: ResolvedProteinLine[] = [];
  const assumptions: AssumptionDraft[] = [];

  for (const p of parsed) {
    const { line, assumptions: drafts } = resolveProteinLine(
      p,
      findProteinRule(p.proteinType, rules),
    );
    lines.push(line);
    assumptions.push(...drafts);
  }

  for (const token of unknownTokens) {
    assumptions.push({
      issue: `Unknown protein type: "${token}"`,
      system_action: "Item flagged for review — excluded from production totals",
      severity: "Error",
    });
  }

  return { lines, assumptions };
}

// ─── Display helpers ──────────────────────────────────────────────────────────

/** Variant label for the Protein Summary ("Cut 4", "Large", "Hake", "Standard"). */
export function proteinVariantLabel(line: {
  cut: string | null;
  size: string | null;
  subtype: string | null;
}): string {
  return line.cut ?? line.size ?? line.subtype ?? "Standard";
}

/** Human-readable kitchen equivalent for a protein summary row. */
export function kitchenEquivalentLabel(
  proteinType: string,
  variant: string,
  totalPieces: number,
  wholeChickenEquivalent: number | null,
): string {
  if (wholeChickenEquivalent !== null) {
    const rounded = Math.round(wholeChickenEquivalent * 100) / 100;
    return `${rounded} whole chicken${rounded === 1 ? "" : "s"}`;
  }
  if (normalize(proteinType) === "turkey") {
    return `${totalPieces} ${variant.toLowerCase()} pieces`;
  }
  return `${totalPieces} pieces`;
}

/**
 * Distribute protein display labels across the manifest's three protein
 * columns. A fourth (or later) protein is folded into Protein 3 so nothing
 * is silently dropped.
 */
export function toProteinColumns(labels: string[]): {
  protein1: string | null;
  protein2: string | null;
  protein3: string | null;
} {
  return {
    protein1: labels[0] ?? null,
    protein2: labels[1] ?? null,
    protein3: labels.length > 3 ? labels.slice(2).join(", ") : (labels[2] ?? null),
  };
}

/** Manifest display text for one protein line, e.g. "Chicken (Cut 8 ×2)". */
export function proteinDisplayLabel(line: {
  protein_type: string;
  quantity: number;
  cut: string | null;
  size: string | null;
  subtype: string | null;
}): string {
  const variant = line.cut ?? line.size ?? line.subtype;
  const qty = line.quantity !== 1 ? ` ×${line.quantity}` : "";
  return variant
    ? `${line.protein_type} (${variant}${qty})`
    : `${line.protein_type}${qty}`;
}
