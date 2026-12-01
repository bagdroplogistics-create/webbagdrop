/** Which stages a booking's Centralised Booking Workflow goes through —
 *  one small, declarative list per track, consuming only real backend
 *  classification (isHostBilled, never a name/label heuristic). See
 *  src/lib/workflow.ts for the pure derivation that fills these in. */
import { isHostBilled } from "./payState";
import type { Booking } from "./types";

export type Track = "normal" | "y2k_wed";

export function trackOf(b: Booking): Track {
  return isHostBilled(b) ? "y2k_wed" : "normal";
}

export type StageKey =
  | "new_inquiry" | "quote_created" | "quote_sent" | "booking_confirmed"
  | "payment_requested" | "payment_received"
  | "internal_quote_recorded"
  | "indemnity_bond_sent" | "indemnity_bond_signed"
  | "y2k_bond_sent" | "y2k_bond_signed"
  | "pickup_scheduled" | "pickup_completed" | "trip_assigned"
  | "out_for_delivery" | "delivery_completed"
  | "invoice_generated" | "booking_completed";

export const STAGE_LABEL: Record<StageKey, string> = {
  new_inquiry: "New inquiry", quote_created: "Quote created", quote_sent: "Quote sent",
  booking_confirmed: "Booking confirmed", payment_requested: "Payment requested", payment_received: "Payment received",
  internal_quote_recorded: "Internal quote recorded (no price shown)",
  indemnity_bond_sent: "Indemnity bond sent", indemnity_bond_signed: "Indemnity bond signed",
  y2k_bond_sent: "Indemnity bond sent", y2k_bond_signed: "Indemnity bond signed",
  pickup_scheduled: "Pickup scheduled", pickup_completed: "Pickup completed", trip_assigned: "Trip assigned",
  out_for_delivery: "Out for delivery", delivery_completed: "Delivery completed",
  invoice_generated: "Invoice generated", booking_completed: "Booking completed",
};

/** No "Quote Accepted" stage — status "accepted" already means both team
 *  approval and confirmation; there is no distinct customer-accept action
 *  anywhere in the codebase (see src/lib/types.ts BookingStatus). No
 *  "Tripsheet" document stage — src/lib/types.ts's DocType.TR is declared
 *  but never generated anywhere; "Trip assigned" below derives from the
 *  real linehaul leg assignment instead (src/lib/opsModel.ts). */
export const TRACK_STAGES: Record<Track, StageKey[]> = {
  normal: [
    "new_inquiry", "quote_created", "quote_sent", "booking_confirmed",
    "payment_requested", "payment_received",
    "indemnity_bond_sent", "indemnity_bond_signed",
    "pickup_scheduled", "pickup_completed", "trip_assigned",
    "out_for_delivery", "delivery_completed",
    "invoice_generated", "booking_completed",
  ],
  y2k_wed: [
    "new_inquiry", "internal_quote_recorded", "booking_confirmed",
    "y2k_bond_sent", "y2k_bond_signed",
    "pickup_scheduled", "pickup_completed", "trip_assigned",
    "out_for_delivery", "delivery_completed",
    "booking_completed",
  ],
};
