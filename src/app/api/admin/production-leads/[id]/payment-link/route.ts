import { NextResponse } from "next/server";
import { isAdminRequest, actorName } from "@/lib/adminAuth";
import { prodClient } from "@/lib/supabaseProd";
import { createPaymentLink, razorpayConfigured } from "@/lib/razorpay";
import { notify, kickSweep } from "@/lib/automation";
import { inr } from "@/lib/pricing";

/** Generate a real Razorpay Payment Link for a bagdrop.co PRODUCTION
 *  booking (one linked to a lead in Shipments inbox — src/lib/supabaseProd.ts)
 *  and send it to the customer, reusing the SAME Razorpay credentials and
 *  notify() outbox this app already uses for its own native bookings
 *  (src/lib/paymentLinks.ts, src/app/api/admin/decision/route.ts) — not a
 *  new integration. Read-only against production otherwise: the link is
 *  never written back to bagdrop-web's `bookings` row (no column exists
 *  for it there, and this route makes no production-leads PATCH), so
 *  reconciling payment stays exactly how staff already do it today —
 *  bagdrop-web's own Payments desk once the customer pays and shares the
 *  UTR. Nothing here marks a booking paid. */

/** Booking statuses (bagdrop-web's own, observed in production — see
 *  Inbox.tsx's own PROD_BOOKING_TONE comment) where a quote is accepted
 *  and payment is still outstanding. Never offered once paid or closed. */
const AWAITING_PAYMENT = ["accepted", "quote_sent", "payment_pending"];

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAdminRequest())) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (!razorpayConfigured()) return NextResponse.json({ error: "GATEWAY_NOT_CONFIGURED" }, { status: 503 });

  const sb = prodClient();
  if (!sb) return NextResponse.json({ error: "PROD_SUPABASE_NOT_CONFIGURED" }, { status: 503 });

  const { id } = await params;
  let body: { bookingId?: string };
  try { body = await req.json(); } catch { body = {}; }

  const { data: lead, error: leadErr } = await sb.from("leads").select("id, name, phone, email, booking_id").eq("id", id).maybeSingle();
  if (leadErr) return NextResponse.json({ error: leadErr.message }, { status: 500 });
  if (!lead) return NextResponse.json({ error: "LEAD_NOT_FOUND" }, { status: 404 });

  const bookingId = body.bookingId || lead.booking_id;
  if (!bookingId) return NextResponse.json({ error: "NO_LINKED_BOOKING", detail: "This lead has no linked booking yet." }, { status: 400 });

  const { data: booking, error: bookErr } = await sb.from("bookings")
    .select("id, tracking_id, status, total_amount, from_city, to_city, customer_name, customer_phone, customer_email")
    .eq("id", bookingId).maybeSingle();
  if (bookErr) return NextResponse.json({ error: bookErr.message }, { status: 500 });
  if (!booking) return NextResponse.json({ error: "BOOKING_NOT_FOUND" }, { status: 404 });
  if (!AWAITING_PAYMENT.includes(booking.status ?? "")) {
    return NextResponse.json({ error: "NOT_AWAITING_PAYMENT", detail: `Booking status is "${booking.status}" — a payment link only makes sense once the quote is accepted and before it's paid.` }, { status: 409 });
  }
  const amount = Number(booking.total_amount ?? 0);
  if (!(amount > 0)) return NextResponse.json({ error: "NO_AMOUNT", detail: "This booking has no amount to charge yet — set a price first." }, { status: 400 });

  const name = (booking.customer_name || lead.name || "Customer") as string;
  const mobile = (booking.customer_phone || lead.phone || "") as string;
  const email = (booking.customer_email || lead.email || undefined) as string | undefined;
  const ref = (booking.tracking_id || booking.id) as string;
  const lane = `${booking.from_city ?? "?"} → ${booking.to_city ?? "?"}`;

  let created: { id: string; url: string };
  try {
    created = await createPaymentLink({
      amountInr: amount,
      referenceId: `${ref}-${Date.now().toString(36)}`.slice(0, 40),
      description: `Bagdrop ${ref} · ${lane}`,
      expireBy: Math.floor(Date.now() / 1000) + 7 * 86400,
      customer: { name, contact: mobile || undefined, email },
      notes: { prodBookingId: booking.id, prodLeadId: lead.id },
    });
  } catch (e) {
    return NextResponse.json({ error: "GATEWAY_ERROR", detail: e instanceof Error ? e.message.slice(0, 200) : String(e) }, { status: 502 });
  }

  const who = await actorName();
  await notify("production_payment_link", { name, mobile: mobile || undefined, email },
    { ref, lane, amount: inr(amount), paylink: created.url },
    `prodpaylink:${booking.id}:${created.id}`);
  kickSweep();

  return NextResponse.json({ ok: true, url: created.url, id: created.id, sentBy: who });
}
