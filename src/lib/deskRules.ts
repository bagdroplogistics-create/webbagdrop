/** Quote desk rules shared by the server (lib/inquiryEdit.ts) and the
 *  screen (admin/QuotesAndPayments.tsx) — no server-only imports here. */
import { isHostBilled, isPaid } from "./payState";
import type { Booking } from "./types";

/** Statuses the quote desk works on. "accepted" stays open until the
 *  customer pays, so an approved price can still be revised. */
export const DESK_STATUSES: Booking["status"][] = ["submitted", "revised", "quoted", "identified", "accepted"];

/** Why a booking can't be changed from the quote desk, or null if it can.
 *  `changeKeys` — the field names on screen that actually differ from the
 *  saved booking — lets a host-billed (wedding) family's bag count still be
 *  corrected here: there's no price to protect, and "the guest added a
 *  bag" is a routine, frequent correction. Everything else about a hosted
 *  booking still needs the Shipments inbox. */
export function deskLock(b: Booking, changeKeys?: string[]): string | null {
  if (isPaid(b)) return "Payment is verified — changes now go through Shipments.";
  if (b.payer) {
    const bagsOnly = isHostBilled(b) && !!changeKeys?.length && changeKeys.every((k) => k === "bags" || k === "oversize");
    if (!bagsOnly) return "Billed to a partner or to the wedding hosts — confirm it in the Shipments inbox.";
  }
  if (b.pay?.status === "submitted") return "The customer has sent payment proof — verify or reject it in Finance first.";
  if (!DESK_STATUSES.includes(b.status)) return `This booking is ${b.status.replace("_", " ")} — it can no longer be changed here.`;
  return null;
}
