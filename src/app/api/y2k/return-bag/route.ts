import { NextResponse } from "next/server";
import type { Booking } from "@/lib/types";
import { handlePOST as saveWeddingBookingPOST } from "@/app/api/wedding/booking/route";
import { retryOnConflict } from "@/lib/bookingStore";

/** Standalone Y2K Wedding Return-Bag booking (Udaipur -> Mumbai, one way).
 *  Same pipeline as the full wedding wizard (/api/wedding/booking): this
 *  builds a real Y2K-WED admin-1 booking (so it shows in Weddings & events,
 *  gets a Y2K- id, and mirrors into the old system exactly the same way as
 *  every onward family booking) — the only difference from an onward
 *  booking is a single return-only guest, flagged via
 *  doc.wedding.state.returnOnly=true, which lets it through without an
 *  onward booking and after the onward booking window has closed (see the
 *  returnOnly check in /api/wedding/booking/route.ts). */

const EVENT_CODE = "Y2K-WED";
const ALPHA = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const newCode = () => "Y2K-FR" + Array.from(crypto.getRandomValues(new Uint8Array(5)), (n) => ALPHA[n % ALPHA.length]).join("");

const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function phoneOk(v: string): boolean {
  return /^[6-9]\d{9}$/.test(v.replace(/\D/g, "").slice(-10)) && v.replace(/\D/g, "").length <= 12;
}

function isoDate(raw: string): string {
  const m = raw.match(/(\d{1,2})\s*Dec/);
  return m ? `2026-12-${String(m[1]).padStart(2, "0")}` : "2026-12-19";
}

export async function POST(req: Request) {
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
  if (!retDateRaw) return NextResponse.json({ error: "Choose a pickup date" }, { status: 400 });
  if (!retSlot) return NextResponse.json({ error: "Choose a pickup time" }, { status: 400 });
  if (!totalBags) return NextResponse.json({ error: "Enter a valid number of bags" }, { status: 400 });
  if (!ackProhibited) return NextResponse.json({ error: "Please acknowledge the prohibited-items list" }, { status: 400 });

  const now = new Date().toISOString();
  const id = newCode();
  const bags = Array.from({ length: totalBags }, (_, i) => ({
    id: `b${i + 1}`, owner: "g1", pickup: "p1", type: "large", ret: true, retDate: retDateRaw, retSlot,
  }));
  const notes = [
    `Standalone return-bag request (Udaipur -> Mumbai), no onward leg required.`,
    `Existing onward booking: ${hasOnwardBooking === "yes" ? `Yes${onwardBookingId ? ` (${onwardBookingId})` : " (ID not given)"}` : "No"}`,
    whatsapp && `WhatsApp: ${whatsapp}`,
    bagDetails && `Bag details: ${bagDetails}`,
  ].filter(Boolean).join("\n");

  const state = {
    returnOnly: true,
    family: { familyName: `${name} (return only)`, lead: name, phone: phoneDigits, email },
    members: [{ id: "g1", name }],
    pickups: [{ id: "p1", label: pickupAddress, address: pickupAddress, date: retDateRaw, slot: retSlot, members: ["g1"] }],
    bags,
    notes,
  };

  const doc = {
    id, created: now, status: "submitted",
    uc: "wed", ucName: "Wedding · #Y2K", mode: "road",
    from: "Udaipur", to: "Mumbai",
    pickAddr: pickupAddress, dropAddr: deliveryAddress,
    zo: "NOR", zd: "MUM", date: isoDate(retDateRaw), ref: EVENT_CODE, slot: retSlot,
    bags: totalBags, oversize: 0, billed: Math.max(totalBags, 1),
    traveller: { name, mobile: phoneDigits, email: email || undefined, res: "in" },
    payer: { name: "Host account · #Y2K", contact: "" },
    note: notes,
    source: "wedding desk · #Y2K return",
    quote: { qid: null, total: 0, breakdown: { internal: true, hostBilled: true } },
    identity: { ok: true, at: now, method: "Declarations signed on the standalone return-bag form", score: 0.9 },
    pay: null, admin: {},
    events: [{ at: now, by: "customer", text: `Standalone return-bag request · ${totalBags} bag(s) · pickup ${retDateRaw} ${retSlot}` }],
    eventCode: EVENT_CODE, eventName: "Yashna & Yash wedding",
    family: { name: `${name} (return only)`, side: "", guests: 1 },
    wedding: { bookingId: id, state, bagStatus: {}, createdAt: now, updatedAt: now },
  } as Booking;

  const fakeReq = new Request(req.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ doc }),
  });
  const res = await retryOnConflict(saveWeddingBookingPOST)(fakeReq);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("[y2k/return-bag] wedding booking save failed:", res.status, data);
    return NextResponse.json({ error: data.detail || data.error || "Could not save your request. Please try again, or message us on WhatsApp." }, { status: res.status === 409 ? 502 : res.status });
  }
  return NextResponse.json({ ok: true, reference: id });
}
