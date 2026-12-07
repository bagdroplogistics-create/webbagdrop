import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/adminAuth";
import { prodClient } from "@/lib/supabaseProd";

/** Undo an accidental Cancel on a bagdrop.co PRODUCTION booking (a lead's
 *  linked booking, surfaced in Shipments inbox — src/lib/supabaseProd.ts).
 *  Cancel (Inbox.tsx) only ever PATCHes the booking's own status to
 *  "cancelled" via src/app/api/admin/production-leads/[id]/route.ts →
 *  bagdrop-web's own /api/admin/bookings/:id — it never touches the lead
 *  row, and there is no native bagdrop-new booking in this flow at all.
 *  Restore mirrors that exactly: it reverts only the production booking's
 *  status, the same way and through the same proxy.
 *
 *  bagdrop-web's generic PATCH (app/api/admin/bookings/[id]/route.ts)
 *  appends every status change to the booking's own status_history
 *  ({from, to, timestamp, changed_by, note}) before overwriting `status` —
 *  nothing is lost on Cancel. Restore reads that history (read-only, via
 *  prodClient()) to find the most recent entry whose `to` is "cancelled"
 *  and reverts to its own `from` value — the exact prior status, not a
 *  guess. Falls back to FALLBACK_STATUS only for the rare booking with no
 *  such history entry (e.g. cancelled before status_history existed).
 *
 *  Sent with admin_approve — bagdrop-web's own "staff correcting a step,
 *  don't message the customer" flag (see that route's own admin_approve
 *  comment) — rather than as a normal forward move: Cancel's own
 *  WhatsApp/email already told the customer it was cancelled, so Restore
 *  should not immediately follow with another automatic status message
 *  for what is, from their side, staff fixing a mistake. Staff can still
 *  manually re-send a status message afterward if they want to. */

const FALLBACK_STATUS = "accepted";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAdminRequest())) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const siteUrl = process.env.PROD_SITE_URL;
  const key = process.env.PROD_ADMIN_API_KEY;
  if (!siteUrl || !key) return NextResponse.json({ error: "PROD_ADMIN_API_NOT_CONFIGURED" }, { status: 503 });

  const sb = prodClient();
  if (!sb) return NextResponse.json({ error: "PROD_SUPABASE_NOT_CONFIGURED" }, { status: 503 });

  const { id } = await params;
  let body: { bookingId?: string };
  try { body = await req.json(); } catch { body = {}; }

  const { data: lead, error: leadErr } = await sb.from("leads").select("id, booking_id").eq("id", id).maybeSingle();
  if (leadErr) return NextResponse.json({ error: leadErr.message }, { status: 500 });
  if (!lead) return NextResponse.json({ error: "LEAD_NOT_FOUND" }, { status: 404 });

  const bookingId = body.bookingId || lead.booking_id;
  if (!bookingId) return NextResponse.json({ error: "NO_LINKED_BOOKING", detail: "This lead has no linked booking." }, { status: 400 });

  const { data: booking, error: bookErr } = await sb.from("bookings")
    .select("id, status, status_history")
    .eq("id", bookingId).maybeSingle();
  if (bookErr) return NextResponse.json({ error: bookErr.message }, { status: 500 });
  if (!booking) return NextResponse.json({ error: "BOOKING_NOT_FOUND" }, { status: 404 });
  if (booking.status !== "cancelled") {
    return NextResponse.json({ error: "NOT_CANCELLED", detail: `Booking status is "${booking.status}" — only a cancelled booking can be restored.` }, { status: 409 });
  }

  const history = Array.isArray(booking.status_history) ? (booking.status_history as { from?: string | null; to?: string }[]) : [];
  const lastCancel = [...history].reverse().find((h) => h.to === "cancelled");
  const fromHistory = !!(lastCancel?.from && lastCancel.from !== "cancelled");
  const restoreTo = fromHistory ? (lastCancel!.from as string) : FALLBACK_STATUS;

  const r = await fetch(`${siteUrl}/api/admin/bookings/${bookingId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "x-admin-key": key },
    body: JSON.stringify({ status: restoreTo, admin_approve: true, reason: "Restored — Cancel was a mistake" }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return NextResponse.json({ error: j?.error ?? `PROD_HTTP_${r.status}` }, { status: r.status });

  return NextResponse.json({ ok: true, restoredTo: restoreTo, fromHistory, booking: j.booking });
}
