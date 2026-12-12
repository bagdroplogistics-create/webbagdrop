import { NextResponse } from "next/server";

/** Standalone Y2K Wedding Return-Bag booking (Udaipur -> Mumbai, one way).
 *  Separate from the full wedding wizard (/api/wedding/booking): guests here
 *  don't need an onward booking, don't go through bookingOpen() event-closed
 *  gating (the onward window has closed; this facility stays open on its
 *  own), and nothing is saved in THIS project's own Supabase — there is no
 *  wizard state, KYC or indemnity to carry for a return-only inquiry.
 *
 *  Forwards straight into the OLD system (bagdrop-web/bagdrop.co) via the
 *  same server-to-server mirror the full wizard already uses
 *  (src/lib/forwardToOldSystem.ts -> /api/y2k/forward), so these bookings
 *  land in the same Leads tab + ops WhatsApp ping the team already checks
 *  for every other Y2K booking. Never auto-confirmed, no price shown.
 */

const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function phoneOk(v: string): boolean {
  return /^[6-9]\d{9}$/.test(v.replace(/\D/g, "").slice(-10)) && v.replace(/\D/g, "").length <= 12;
}

export async function POST(req: Request) {
  const secret = process.env.Y2K_FORWARD_SECRET;
  if (!secret) return NextResponse.json({ error: "NOT_CONFIGURED" }, { status: 503 });

  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return NextResponse.json({ error: "BAD_JSON" }, { status: 400 });
  }

  const name = str(b.name, 200);
  const phoneDigits = str(b.phone, 20).replace(/\D/g, "");
  const whatsapp = str(b.whatsapp, 20);
  const email = str(b.email, 200);
  const hasOnwardBooking = b.hasOnwardBooking === "yes" ? "yes" : b.hasOnwardBooking === "no" ? "no" : "";
  const onwardBookingId = str(b.onwardBookingId, 80);
  const pickupAddress = str(b.pickupAddress, 600);
  const deliveryAddress = str(b.deliveryAddress, 600);
  const retDateRaw = str(b.retDate, 20);
  // The old system's `bookings.pickup_date` column is a real Postgres date,
  // so "18 Dec"/"19 Dec" (this form's own choices — see RET_DATES in
  // ReturnBag.tsx) must become ISO before forwarding, or the insert 500s
  // with "invalid input syntax for type date".
  const RET_DATE_ISO: Record<string, string> = { "18 Dec": "2026-12-18", "19 Dec": "2026-12-19" };
  const retDate = RET_DATE_ISO[retDateRaw] ?? retDateRaw;
  const retSlot = str(b.retSlot, 60);
  const totalBags = Math.max(1, Math.min(50, parseInt(String(b.totalBags ?? ""), 10) || 0));
  const bagDetails = str(b.bagDetails, 1000);
  const ackProhibited = b.ackProhibited === true;

  if (!name) return NextResponse.json({ error: "Name is required" }, { status: 400 });
  if (!phoneOk(phoneDigits)) return NextResponse.json({ error: "Enter a valid 10-digit mobile number" }, { status: 400 });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "Enter a valid email" }, { status: 400 });
  if (!hasOnwardBooking) return NextResponse.json({ error: "Let us know if you have an existing onward booking" }, { status: 400 });
  if (!pickupAddress) return NextResponse.json({ error: "Udaipur pickup address is required" }, { status: 400 });
  if (!deliveryAddress) return NextResponse.json({ error: "Mumbai delivery address is required" }, { status: 400 });
  if (!retDate) return NextResponse.json({ error: "Choose a pickup date" }, { status: 400 });
  if (!retSlot) return NextResponse.json({ error: "Choose a pickup time" }, { status: 400 });
  if (!totalBags) return NextResponse.json({ error: "Enter a valid number of bags" }, { status: 400 });
  if (!ackProhibited) return NextResponse.json({ error: "Please acknowledge the prohibited-items list" }, { status: 400 });

  const y2kId = `Y2K-RTN-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const details = [
    `#Y2K wedding — standalone RETURN-BAG booking (Udaipur -> Mumbai), no onward leg required.`,
    `Existing onward booking: ${hasOnwardBooking === "yes" ? `Yes${onwardBookingId ? ` (${onwardBookingId})` : " (ID not given)"}` : "No"}`,
    whatsapp && `WhatsApp: ${whatsapp}`,
    `Udaipur pickup: ${pickupAddress}`,
    `Mumbai delivery: ${deliveryAddress}`,
    bagDetails && `Bag details: ${bagDetails}`,
    `Prohibited-items list acknowledged.`,
  ].filter(Boolean).join("\n");

  const base = (process.env.OLD_SYSTEM_URL || "https://www.bagdrop.co").replace(/\/$/, "");
  const controller = new AbortController();
  // The old system sends ops WhatsApp pings to 3 numbers sequentially after
  // saving (Meta fails over to Fast2SMS for each, ~3-4s apiece) before it
  // responds — observed ~11s end to end. 10s aborted here while the booking
  // had already saved, wrongly telling the guest it failed. 25s gives margin.
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(`${base}/api/y2k/forward`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forward-secret": secret },
      signal: controller.signal,
      body: JSON.stringify({
        id: y2kId,
        name,
        phone: phoneDigits,
        email,
        from: "Udaipur",
        to: "Mumbai",
        pickupAddress,
        date: retDate,
        slot: retSlot,
        bags: totalBags,
        guests: 1,
        eventName: "Y2K Wedding — Return Bag (Udaipur -> Mumbai)",
        retBags: totalBags,
        retDate: retDateRaw,
        retSlot,
        retTo: deliveryAddress,
        details,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error("[y2k/return-bag] forward failed:", res.status, data);
      return NextResponse.json({ error: "Could not save your request. Please try again, or message us on WhatsApp." }, { status: 502 });
    }
    return NextResponse.json({ ok: true, reference: data.trackingId ?? y2kId });
  } catch (e) {
    console.error("[y2k/return-bag] forward error:", e);
    return NextResponse.json({ error: "Could not save your request. Please try again, or message us on WhatsApp." }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}
