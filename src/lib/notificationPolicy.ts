/** Documentation only — the notification-event policy matrix. Records
 *  which existing TEMPLATES key (src/lib/automation.ts) is customer-facing
 *  vs internal/staff-only, and on which channels. Produced by reading the
 *  existing TEMPLATES object and its real call sites; changes ZERO send
 *  logic. notify() always writes a WhatsApp + email outbox-row pair for
 *  every template (one exception per row below is noted), so "channels"
 *  here means "what notify() always attempts," not a per-send choice. */

export interface NotificationPolicyEntry {
  customerFacing: boolean;
  channels: ("wa" | "email")[];
  internalOnly: boolean;
  note: string;
}

export const NOTIFICATION_POLICY: Record<string, NotificationPolicyEntry> = {
  inquiry_ack: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "New inquiry/booking acknowledgement. Approved Fast2SMS template." },
  instant_ack: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Instant-booking hold confirmation." },
  instant_lapsed: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Instant hold expired unpaid." },
  payment_received: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Payment captured." },
  ms_assign: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Pickup captain assigned. Approved Fast2SMS template (driver_details_shared_v2)." },
  captain_pickup_brief: { customerFacing: false, channels: ["wa", "email"], internalOnly: true, note: "To the captain themselves, not the traveller — everything needed on site." },
  ms_dcaptain: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Delivery captain assigned. Approved Fast2SMS template (driver_details_shared_v2)." },
  ms_problem: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Exception/problem update." },
  ms_picked: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Picked up & sealed. Approved Fast2SMS template (bags_picked_up)." },
  ms_inscan: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Reached hub. Approved Fast2SMS template (bags_reached_hub)." },
  ms_depart: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "In transit. Approved Fast2SMS template (bags_in_transit)." },
  ms_arrive: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Arrived destination." },
  ms_ofd: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Out for delivery. Approved Fast2SMS template (out_for_delivery)." },
  ms_pod: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Delivered. Approved Fast2SMS template (bags_delivered_review) — Marketing-category, carries a Google-review ask; stricter consent rules than the Utility templates above." },
  quote_ready: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Quote issued (lead import, requote, WA bot)." },
  quote_nudge: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "1h unpaid-quote nudge." },
  quote_expiring: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Quote expiring within 4h." },
  follow_up: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Rate-pending follow-up (day 1/3)." },
  otp_code: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Not actually sent via notify() by any call site today — real OTP sends go directly through sendWhatsAppOtp()/sendEmail(), bypassing the outbox by design (see src/app/api/otp/route.ts, src/app/api/kyc/route.ts)." },
  verify_identity: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Ask to sign the indemnity bond after payment — only sent while AADHAAR_REQUIRED is on." },
  kyc_issue: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Identity/KYC problem." },
  kyc_due: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Pickup day reached, bond unsigned." },
  identity_done: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Identity verified." },
  booking_cancelled: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Booking cancelled." },
  booking_restored: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Booking restored." },
  quote_amended_topup: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Amendment — extra payment due." },
  quote_amended_credit: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Amendment — credit note issued." },
  quote_amended_same: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Amendment — price unchanged." },
  ops_alert: { customerFacing: false, channels: ["wa", "email"], internalOnly: true, note: "Internal-only envelope template — body set by the caller (opsNotify/notifyInquiryDesk/every internal mirror)." },
  booking_approved: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Admin decision: approved." },
  wedding_reply: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Reply to a wedding guest about their bags." },
  wedding_guest_message: { customerFacing: false, channels: ["wa", "email"], internalOnly: true, note: "Guest's message forwarded to staff/event company, not the guest." },
  wedding_confirmed: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Hosted (Y2K-WED) wedding family confirmed — no price field by template construction. Approved Fast2SMS template (wedding_booking_confirmed)." },
  booking_rejected: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Admin decision: rejected." },
  booking_on_hold: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Admin decision: on hold." },
  driver_link: { customerFacing: false, channels: ["wa", "email"], internalOnly: true, note: "/d/ driver GPS-share link, to the captain — gated off entirely unless DRIVER_APP_ENABLED (phase.ts)." },
  move_pass: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Move Pass ready. Approved Fast2SMS template (move_pass_ready)." },
  delivery_otp: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "OTP to hand over bags at delivery." },
  booking_rescheduled: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Leg date moved." },
  booking_info_needed: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Admin decision: needs more info." },
  quote_revised: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Admin decision: revised quote." },
  payment_rejected: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Payment proof not matched." },
  payment_refunded: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Refund processed." },
  agent_update: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "To the B2B booking agent, not the traveller — still an external party, treated as customer-facing for policy purposes." },
  topup_verified: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "Extra-bags payment verified." },
  y2k_bond_sign: { customerFacing: true, channels: ["wa", "email"], internalOnly: false, note: "DRAFT — Y2K-WED bond signing link. Not yet an approved Fast2SMS template, so free-text only (24h customer-service-window limited). Only sent while Y2K_BOND_WORKFLOW_ENABLED is on, or when staff hand-triggers it from the Y2K Bond Desk." },
};

/** Templates with a real, Meta-approved Fast2SMS WhatsApp template behind
 *  them today — kept here only as a cross-reference; the live source of
 *  truth is FAST2SMS_TEMPLATE_MAP in src/lib/automation.ts. */
export const APPROVED_FAST2SMS_TEMPLATES = [
  "inquiry_ack", "wedding_confirmed", "ms_assign", "ms_dcaptain", "ms_picked",
  "ms_depart", "ms_ofd", "ms_pod", "move_pass", "ms_inscan",
] as const;
