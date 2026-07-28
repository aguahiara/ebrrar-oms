import { NextResponse } from "next/server";
import { submitPublicOrder, type PublicOrderRequest } from "@/lib/public-ordering";
import { checkRateLimit } from "@/lib/rate-limit";

const MAX_BODY_BYTES = 64 * 1024; // 64 KB request-body cap.

function clientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  return (xff?.split(",")[0]?.trim()) || request.headers.get("x-real-ip") || "unknown";
}

// Public submission endpoint. No login. All security + pricing is server-side.
export async function POST(request: Request) {
  const ip = clientIp(request);

  // Rate limit (application-level; see lib/rate-limit.ts limitations).
  const rl = checkRateLimit(`public-order:${ip}`, 10, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } },
    );
  }

  // Body-size guard before parsing.
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Your order is too large." }, { status: 413 });
  }

  let body: PublicOrderRequest;
  try {
    body = JSON.parse(raw) as PublicOrderRequest;
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  if (!body?.token || !body?.service_day || !body?.idempotency_key || !body?.customer) {
    return NextResponse.json({ error: "Missing required order details." }, { status: 400 });
  }

  try {
    const result = await submitPublicOrder(body, {
      ip,
      userAgent: request.headers.get("user-agent"),
    });
    if (!result.ok) {
      // Validation / catalogue-change messages are public-safe by construction.
      return NextResponse.json(
        { error: result.message, reviewErrors: result.reviewErrors ?? [] },
        { status: 409 },
      );
    }
    return NextResponse.json({
      order_reference: result.order_reference,
      grand_total: result.grand_total,
      payment_status: result.payment_status,
      idempotent: result.idempotent,
    });
  } catch {
    // Never leak database or internal errors to the public.
    return NextResponse.json(
      { error: "We could not place your order right now. Please try again shortly." },
      { status: 500 },
    );
  }
}
