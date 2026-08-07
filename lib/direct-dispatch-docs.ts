// Pure print-optimised HTML builders for Activity 8C documents (Part K). No
// database or server import — unit-testable. Each renders Ebrrar identity, a
// clear title, service/dispatch dates, a generated timestamp, page-break-friendly
// layout, public references (never UUIDs), and "Not a Tax Invoice" where money is
// shown. Callers fetch the data (lib/direct-delivery-ops.ts) and pass it here.

import type { RunSheet, ReconciliationRow, Reconciliation, ExceptionRow } from "@/lib/direct-delivery-ops";
import { EXCEPTION_CATEGORY_LABELS, RESOLUTION_OUTCOME_LABELS, type ExceptionCategory, type ResolutionOutcome } from "@/lib/direct-dispatch-status";

const EBRRAR_IDENTITY = "Ebrrar Kitchen";

function esc(s: string | number | null | undefined): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string),
  );
}
function ngn(n: number): string {
  return `₦${(Number(n) || 0).toLocaleString()}`;
}
function now(): string {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

const BASE_STYLE = `
  body{font-family:system-ui,Arial,sans-serif;margin:1.5rem;color:#111}
  h1{font-size:1.35rem;margin:0}
  .muted{color:#555;font-size:.8rem}
  table{border-collapse:collapse;width:100%;margin-top:.75rem;font-size:.82rem}
  th,td{border:1px solid #bbb;padding:.35rem .5rem;text-align:left;vertical-align:top}
  th{background:#f2f2f2}
  .warn{color:#a30000;font-weight:600}
  .right{text-align:right}
  .foot{margin-top:1.5rem;font-size:.72rem;color:#777}
  tr{break-inside:avoid}
  @media print{body{margin:0}.pagebreak{break-before:page}}
`;

function doc(title: string, ref: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)} — ${esc(ref)}</title>
<style>${BASE_STYLE}</style></head><body>${body}
<p class="foot">${esc(EBRRAR_IDENTITY)} · Generated ${esc(now())}</p></body></html>`;
}

// ─── Driver run sheet (Part D/K) ──────────────────────────────────────────────

export function renderRunSheetHtml(rs: RunSheet): string {
  const rows = rs.stops
    .map(
      (s) => `<tr>
      <td class="right">${esc(s.sequence ?? "")}</td>
      <td>${esc(s.orderReference)}</td>
      <td>${esc(s.customerName)}<br><span class="muted">${esc(s.mobile)}</span></td>
      <td>${esc(s.address) || "—"}${s.deliveryInstructions ? `<br><span class="muted">${esc(s.deliveryInstructions)}</span>` : ""}</td>
      <td>${esc(s.packageCount ?? "—")}</td>
      <td>${s.itemSummary.map(esc).join("<br>") || "—"}</td>
      <td>${s.amountToCollect > 0 ? `<span class="warn">${ngn(s.amountToCollect)}</span>` : esc(s.paymentStatus)}</td>
      <td>${esc(s.dispatchStatus)}${s.recipientName ? `<br><span class="muted">${esc(s.recipientName)}</span>` : ""}${s.exceptionNote ? `<br><span class="warn">${esc(s.exceptionNote)}</span>` : ""}</td>
    </tr>`,
    )
    .join("");

  const body = `
  <h1>${esc(EBRRAR_IDENTITY)} — Driver Run Sheet</h1>
  <p class="muted">Batch ${esc(rs.batchReference)} · Service date ${esc(rs.serviceDate)} · Status ${esc(rs.status)}</p>
  <p class="muted">Driver: ${esc(rs.driverName) || "—"} · Vehicle: ${esc(rs.vehicleRegistration) || "—"} · Route/zone: ${esc(rs.routeOrZone) || "—"}</p>
  <p class="muted">Planned: ${esc(rs.plannedDispatchTime) || "—"} · Dispatched: ${esc(rs.actualDispatchTime) || "—"}</p>
  <table>
    <thead><tr><th>#</th><th>Order</th><th>Customer</th><th>Address</th><th>Pkgs</th><th>Items</th><th>Collect</th><th>Status / recipient</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="8">No stops</td></tr>`}</tbody>
  </table>
  <p class="muted">Amounts shown are for collection only — this run sheet is NOT a tax invoice.</p>`;
  return doc("Run Sheet", rs.batchReference, body);
}

// ─── Delivery exception report (Part K) ───────────────────────────────────────

export function renderExceptionReportHtml(serviceDate: string, rows: ExceptionRow[]): string {
  const body = `
  <h1>${esc(EBRRAR_IDENTITY)} — Failed Delivery / Exception Report</h1>
  <p class="muted">Service date ${esc(serviceDate)} · ${rows.length} exception(s)</p>
  <table>
    <thead><tr><th>Order</th><th>Customer</th><th>Category</th><th>Details</th><th>Status</th><th>Resolution</th><th>Next action</th></tr></thead>
    <tbody>${
      rows
        .map(
          (r) => `<tr>
        <td>${esc(r.orderReference)}</td>
        <td>${esc(r.customerName)}</td>
        <td>${esc(EXCEPTION_CATEGORY_LABELS[r.category as ExceptionCategory] ?? r.category)}</td>
        <td>${esc(r.details) || "—"}</td>
        <td>${esc(r.status)}${r.managementReviewRequired ? '<br><span class="warn">mgmt review</span>' : ""}</td>
        <td>${r.resolutionOutcome ? esc(RESOLUTION_OUTCOME_LABELS[r.resolutionOutcome as ResolutionOutcome] ?? r.resolutionOutcome) : "—"}${r.resolutionReason ? `<br><span class="muted">${esc(r.resolutionReason)}</span>` : ""}</td>
        <td>${esc(r.nextActionDate) || "—"}</td>
      </tr>`,
        )
        .join("") || `<tr><td colspan="7">No exceptions</td></tr>`
    }</tbody>
  </table>`;
  return doc("Exception Report", serviceDate, body);
}

// ─── Daily collection reconciliation (Part J/K) ───────────────────────────────

export function renderReconciliationHtml(recon: Reconciliation): string {
  const rowsHtml = recon.rows
    .map(
      (r: ReconciliationRow) => `<tr>
      <td>${esc(r.driverName) || "—"}</td>
      <td>${esc(r.batchReference) || "—"}</td>
      <td>${esc(r.orderReference)}</td>
      <td>${esc(r.customerName)}</td>
      <td class="right">${ngn(r.amountExpected)}</td>
      <td class="right">${ngn(r.amountCollected)}</td>
      <td>${r.methods.map(esc).join(", ") || "—"}</td>
      <td>${esc(r.ledgerStatus)}</td>
      <td class="right ${r.variance > 0.005 ? "warn" : ""}">${ngn(r.variance)}</td>
      <td>${esc(r.reconciliationStatus)}</td>
    </tr>`,
    )
    .join("");
  const t = recon.totals;
  const body = `
  <h1>${esc(EBRRAR_IDENTITY)} — Daily Collection Reconciliation</h1>
  <p class="muted">Service date ${esc(recon.serviceDate)} · reconciled against the payment ledger</p>
  <table>
    <thead><tr><th>Driver</th><th>Batch</th><th>Order</th><th>Customer</th><th>Expected</th><th>Collected</th><th>Method</th><th>Ledger</th><th>Variance</th><th>Status</th></tr></thead>
    <tbody>${rowsHtml || `<tr><td colspan="10">No delivery orders</td></tr>`}</tbody>
  </table>
  <table style="margin-top:1rem;max-width:22rem">
    <tbody>
      <tr><th>Total expected</th><td class="right">${ngn(t.expected)}</td></tr>
      <tr><th>Total collected</th><td class="right">${ngn(t.collected)}</td></tr>
      <tr><th>Total outstanding</th><td class="right warn">${ngn(t.outstanding)}</td></tr>
      <tr><th>Cash</th><td class="right">${ngn(t.cash)}</td></tr>
      <tr><th>POS</th><td class="right">${ngn(t.pos)}</td></tr>
      <tr><th>Transfer</th><td class="right">${ngn(t.transfer)}</td></tr>
      <tr><th>Unresolved variances</th><td class="right">${esc(t.unresolvedVariances)}</td></tr>
    </tbody>
  </table>
  <p class="muted">This reconciliation is an operational record only — NOT a tax invoice.</p>`;
  return doc("Collection Reconciliation", recon.serviceDate, body);
}
