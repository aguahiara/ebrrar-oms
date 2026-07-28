// Types and pure helpers for the Direct Customer Ordering module (Phase 1).
//
// This module is intentionally free of any database import so it can be unit
// tested in isolation (mirrors lib/kitchen-types.ts + lib/kitchen-calculation.ts).
// Row shapes correspond to migrations 031–034. Money is represented as a number
// but always stored/compared at 2 decimal places (numeric(12,2)).

// ─── Controlled vocabularies ──────────────────────────────────────────────────

export const FULFILMENT_STATUSES = [
  "submitted",
  "under_review",
  "confirmed",
  "approved_for_production",
  "in_production",
  "packed",
  "dispatched",
  "delivered",
  "on_hold",
  "amendment_required",
  "declined",
  "cancelled",
  "failed_delivery",
] as const;
export type FulfilmentStatus = (typeof FULFILMENT_STATUSES)[number];

export const PAYMENT_STATUSES = [
  "payment_pending",
  "partially_paid",
  "paid",
  "payment_on_delivery",
  "invoiced",
  "waived",
  "refunded",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const DISPATCH_STATUSES = [
  "pending",
  "assigned",
  "dispatched",
  "in_transit",
  "delivered",
  "failed",
  "returned",
] as const;
export type DispatchStatus = (typeof DISPATCH_STATUSES)[number];

export type StatusDomain = "fulfilment" | "payment" | "dispatch" | "release";

export type ItemType = "combo" | "custom_meal" | "standalone_item";
export type ComponentType =
  | "main"
  | "soup"
  | "protein"
  | "side"
  | "swallow"
  | "drink"
  | "extra";
export type SourceKind = "menu_item" | "menu_component" | "protein" | "swallow";
export type OperationalTreatment = "kitchen_line" | "protein_line" | "addon_summary";
export type PriceSource = "combo_fixed" | "component_sum";
export type FulfilmentMethod = "pickup" | "delivery";
export type PaymentTxnType = "payment" | "refund" | "reversal" | "adjustment";
export type PaymentMethod =
  | "cash"
  | "bank_transfer"
  | "pos"
  | "card"
  | "ussd"
  | "wallet"
  | "on_delivery"
  | "invoice"
  | "waived"
  | "other";

// ─── Catalogue row types (migration 031) ──────────────────────────────────────

export type MenuComponent = {
  id: string;
  component_type: "side" | "drink" | "extra";
  name: string;
  description: string | null;
  meal_category_id: string | null;
  default_unit: "Scoops" | "Grams" | "Slices" | "Pieces" | "Each";
  default_operational_treatment: OperationalTreatment;
  status: "active" | "inactive";
  image_ref: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string | null;
};

export type DeliveryZone = {
  id: string;
  name: string;
  description: string | null;
  default_delivery_charge: number;
  currency: string;
  status: "active" | "inactive";
  sort_order: number;
  created_at: string;
  updated_at: string | null;
};

export type DirectCombo = {
  id: string;
  name: string;
  slug: string | null;
  description: string | null;
  image_ref: string | null;
  fixed_price: number;
  currency: string;
  status: "active" | "inactive" | "archived";
  available_from: string | null;
  available_to: string | null;
  applicable_menu_version_id: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string | null;
};

export type DirectComboComponent = {
  id: string;
  direct_combo_id: string;
  component_type: ComponentType;
  menu_item_id: string | null;
  menu_component_id: string | null;
  protein_name: string | null;
  swallow_name: string | null;
  name_snapshot: string;
  default_cut: string | null;
  default_size: string | null;
  default_subtype: string | null;
  quantity: number;
  operational_treatment: OperationalTreatment;
  is_extra: boolean;
  extra_price: number;
  sort_order: number;
};

export type RetailPriceList = {
  id: string;
  name: string;
  status: "draft" | "active" | "superseded";
  currency: string;
  effective_from: string;
  effective_to: string | null;
  is_default: boolean;
  applicable_menu_version_id: string | null;
  notes: string | null;
};

export type RetailPrice = {
  id: string;
  retail_price_list_id: string;
  priceable_type: SourceKind;
  menu_item_id: string | null;
  menu_component_id: string | null;
  protein_name: string | null;
  swallow_name: string | null;
  unit_price: number;
  currency: string;
  is_available_for_direct: boolean;
};

// ─── Customer / link row types (migration 032) ────────────────────────────────

export type DirectCustomer = {
  id: string;
  full_name: string;
  mobile_raw: string;
  mobile_normalized: string;
  email: string | null;
  email_normalized: string | null;
  default_address: string | null;
  default_delivery_zone_id: string | null;
  status: "active" | "blocked" | "merged";
  merged_into_id: string | null;
  source: "public" | "staff";
  notes: string | null;
  created_at: string;
  updated_at: string | null;
};

export type DirectOrderLink = {
  id: string;
  token: string;
  slug: string | null;
  name: string;
  status: "active" | "inactive" | "expired";
  starts_at: string | null;
  expires_at: string | null;
  location: string | null;
  service_date_from: string | null;
  service_date_to: string | null;
  daily_order_limit: number | null;
  total_order_limit: number | null;
  orders_count: number;
  /** Retail price list the link prices against (migration 039). */
  retail_price_list_id: string | null;
  /** Ordering cutoff timestamp (migration 039). */
  ordering_cutoff: string | null;
  created_at: string;
  updated_at: string | null;
};

/** Link ↔ delivery-zone association (migration 039). */
export type DirectOrderLinkZone = {
  id: string;
  direct_order_link_id: string;
  delivery_zone_id: string;
  created_at: string;
};

// ─── Order row types (migration 033) ──────────────────────────────────────────

export type DirectOrder = {
  id: string;
  order_reference: string;
  direct_customer_id: string;
  direct_order_link_id: string | null;
  service_day: string;
  menu_version_id: string | null;
  retail_price_list_id: string | null;
  fulfilment_status: FulfilmentStatus;
  payment_status: PaymentStatus;
  fulfilment_method: FulfilmentMethod;
  currency: string;
  subtotal: number;
  discount_total: number;
  discount_reason: string | null;
  discount_authorised_by: string | null;
  delivery_charge: number;
  tax_rate_snapshot: number;
  tax_total: number;
  grand_total: number;
  amount_paid: number;
  balance_due: number;
  pricing_snapshot: unknown | null;
  order_batch_id: string | null;
  exploded_at: string | null;
  regeneration_required: boolean;
  regeneration_reason: string | null;
  customer_notes: string | null;
  internal_notes: string | null;
  idempotency_key: string | null;
  request_ip: string | null;
  request_user_agent: string | null;
  submitted_at: string;
  approved_at: string | null;
  approved_by: string | null;
  created_at: string;
  updated_at: string | null;
};

export type DirectOrderItem = {
  id: string;
  direct_order_id: string;
  item_type: ItemType;
  direct_combo_id: string | null;
  name_snapshot: string;
  description_snapshot: string | null;
  image_ref_snapshot: string | null;
  quantity: number;
  unit_price_snapshot: number;
  line_total_snapshot: number;
  price_source: PriceSource;
  currency: string;
  revision_no: number;
  is_current: boolean;
  superseded_at: string | null;
  superseded_by_item_id: string | null;
  sort_order: number;
};

export type DirectOrderItemComponent = {
  id: string;
  direct_order_id: string;
  direct_order_item_id: string;
  component_type: ComponentType;
  source_kind: SourceKind;
  menu_item_id: string | null;
  menu_component_id: string | null;
  name_snapshot: string;
  quantity: number;
  cut: string | null;
  size: string | null;
  subtype: string | null;
  unit_price_snapshot: number;
  line_total_snapshot: number;
  retail_price_id: string | null;
  is_priced: boolean;
  operational_treatment: OperationalTreatment;
  sort_order: number;
};

export type DirectOrderComponentLink = {
  id: string;
  direct_order_item_component_id: string;
  order_line_id: string;
  order_protein_line_id: string | null;
  link_role: "anchor" | "side" | "swallow" | "protein";
  created_at: string;
};

export type DirectOrderStatusHistory = {
  id: string;
  direct_order_id: string;
  status_domain: StatusDomain;
  from_status: string | null;
  to_status: string;
  reason: string | null;
  notes: string | null;
  changed_by: string | null;
  changed_at: string;
};

// ─── Payment / delivery row types (migration 034) ─────────────────────────────

export type DirectOrderPayment = {
  id: string;
  direct_order_id: string;
  txn_type: PaymentTxnType;
  amount: number;
  currency: string;
  payment_date: string;
  payment_method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  evidence_ref: string | null;
  reverses_payment_id: string | null;
  recorded_by: string;
  recorded_at: string;
};

export type DirectOrderDelivery = {
  id: string;
  direct_order_id: string;
  fulfilment_method: FulfilmentMethod;
  delivery_zone_id: string | null;
  address: string | null;
  landmark: string | null;
  preferred_window_start: string | null;
  preferred_window_end: string | null;
  delivery_instructions: string | null;
  assigned_to: string | null;
  dispatch_status: DispatchStatus;
  dispatched_at: string | null;
  delivered_at: string | null;
  recipient_name: string | null;
  delivery_confirmation_notes: string | null;
  delivery_charge_snapshot: number;
  created_at: string;
  updated_at: string | null;
};

// ─── Fulfilment status machine (pure) ─────────────────────────────────────────

/** Allowed next fulfilment statuses from each status. Terminal states map to []. */
export const FULFILMENT_TRANSITIONS: Record<FulfilmentStatus, FulfilmentStatus[]> = {
  submitted: ["under_review", "on_hold", "declined", "cancelled"],
  under_review: ["confirmed", "amendment_required", "on_hold", "declined", "cancelled"],
  amendment_required: ["under_review", "declined", "cancelled"],
  confirmed: ["approved_for_production", "amendment_required", "on_hold", "declined", "cancelled"],
  on_hold: ["under_review", "confirmed", "declined", "cancelled"],
  approved_for_production: ["in_production", "amendment_required", "cancelled"],
  in_production: ["packed", "cancelled"],
  packed: ["dispatched", "cancelled"],
  dispatched: ["delivered", "failed_delivery"],
  delivered: [],
  failed_delivery: ["dispatched", "cancelled"],
  declined: [],
  cancelled: [],
};

export function isTerminalFulfilment(status: FulfilmentStatus): boolean {
  return FULFILMENT_TRANSITIONS[status].length === 0;
}

export function isValidFulfilmentTransition(
  from: FulfilmentStatus,
  to: FulfilmentStatus,
): boolean {
  return FULFILMENT_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Statuses at/after which an approved order has entered (or passed) production. */
export function contributesToProduction(status: FulfilmentStatus): boolean {
  return (
    status === "approved_for_production" ||
    status === "in_production" ||
    status === "packed" ||
    status === "dispatched" ||
    status === "delivered"
  );
}

// ─── Dispatch status machine (pure) ───────────────────────────────────────────

export const DISPATCH_TRANSITIONS: Record<DispatchStatus, DispatchStatus[]> = {
  pending: ["assigned", "dispatched", "failed"],
  assigned: ["dispatched", "failed"],
  dispatched: ["in_transit", "delivered", "failed"],
  in_transit: ["delivered", "failed"],
  delivered: [],
  failed: ["assigned", "returned"],
  returned: [],
};

export function isValidDispatchTransition(from: DispatchStatus, to: DispatchStatus): boolean {
  return DISPATCH_TRANSITIONS[from]?.includes(to) ?? false;
}

// ─── Payment status (pure) ────────────────────────────────────────────────────

/**
 * Derive the payment status from money alone. Only the three computed states are
 * returned; the explicit business states (payment_on_delivery, invoiced, waived,
 * refunded) are set deliberately by staff and are never inferred here.
 * Compares at 2 dp to avoid floating-point edge cases.
 */
export function computePaymentStatus(input: {
  grandTotal: number;
  amountPaid: number;
}): Extract<PaymentStatus, "payment_pending" | "partially_paid" | "paid"> {
  const grand = round2(input.grandTotal);
  const paid = round2(input.amountPaid);
  if (paid <= 0) return "payment_pending";
  if (paid + 0.005 < grand) return "partially_paid";
  return "paid";
}

/**
 * Net amount paid from a list of payment transactions:
 * Σ(payment) − Σ(refund + reversal). 'adjustment' rows are signed by convention
 * in `amount` being applied as a payment; callers that need signed adjustments
 * should model them as refund/reversal instead. Rounded to 2 dp.
 */
export function computeAmountPaid(
  txns: Array<{ txn_type: PaymentTxnType; amount: number }>,
): number {
  let total = 0;
  for (const t of txns) {
    if (t.txn_type === "refund" || t.txn_type === "reversal") total -= t.amount;
    else total += t.amount;
  }
  return round2(total);
}

// ─── Idempotency key (pure) ───────────────────────────────────────────────────

/**
 * Deterministic idempotency key for a direct-order submission. Stable for the
 * same logical submission (same customer mobile, link, service day, and ordered
 * item signature) so a double-tap does not create two orders. NOT a security
 * token — duplicate control only.
 */
export function buildDirectOrderIdempotencyKey(input: {
  mobileNormalized: string;
  serviceDay: string;
  linkId?: string | null;
  itemSignature: string;
}): string {
  const canonical = [
    input.mobileNormalized,
    input.serviceDay,
    input.linkId ?? "",
    input.itemSignature,
  ].join("|");
  return `dco_${djb2(canonical)}`;
}

/** Stable order-independent signature for a set of item lines. */
export function buildItemSignature(
  items: Array<{ ref: string; quantity: number }>,
): string {
  return items
    .map((i) => `${i.ref}x${i.quantity}`)
    .sort()
    .join(",");
}

// ─── Shared numeric helper ────────────────────────────────────────────────────

/** Round half-up to 2 decimal places (money). */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function djb2(str: string): string {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 33) ^ str.charCodeAt(i);
  }
  // Unsigned 32-bit hex.
  return (hash >>> 0).toString(16).padStart(8, "0");
}
