/** The automation backbone — outbox, notify(), template pairs, providers,
 *  and the sweep passes. Server-only (service role).
 *
 *  Design (six-sigma control plan):
 *  · Every event is an OUTBOX ROW with a deterministic idempotency key as
 *    its id — a replayed webhook, double sweep or second click can never
 *    double-send or double-process (insert conflicts are ignored).
 *  · notify() always emits a TEMPLATE PAIR: one WhatsApp + one email event
 *    per message. Nothing informs on one channel only.
 *  · Providers degrade gracefully: with no API keys configured, a send
 *    completes as a logged "stub" carrying the ready wa.me/mailto link, so
 *    the team can fire it manually until the keys arrive — the flow shape
 *    never changes, only the last hop.
 *  · A row failing MAX_ATTEMPTS lands in status "dead" (the dead-letter
 *    queue) — never silently dropped. The admin Automation desk shows it. */
import { LR_CONFIRMED, buildLr, withLrMilestone } from "./lrIssue";
import { AADHAAR_REQUIRED, DRIVER_APP_ENABLED, Y2K_BOND_NOTIFY_ENABLED, Y2K_BOND_WORKFLOW_ENABLED, sincePhase1 } from "./phase";
import { Y2K_BOND_VERSION } from "./y2kIndemnity";
import { mutateBooking } from "./bookingStore";
import { bagJourneyPass } from "./bagJourney";
import { serviceClient } from "./supabaseAdmin";
import { MILESTONES, opsOf, pcsLabel, type MilestoneKey } from "./opsModel";
import { inspect, DEFAULT_DEPARTMENTS, type DeptContact } from "./inspector";
import { COMPANY } from "./company";
import type { Booking, CrmActivity, Inquiry } from "./types";
import { isHostBilled, isPaid } from "./payState";
import { loadAgents } from "./partners";
import { confirmLinkPayment, ensurePaymentLink } from "./paymentLinks";
import { cancelPaymentLink, gatewayLinkOf, razorpayConfigured } from "./razorpay";
import { isTrackable, LEG_END, LEG_NAME, type TrackLeg } from "./tracking";
import { bondPath, driverPath, passPath, trackPath } from "./trackLinks";
import { promoteDue } from "./pricingSettings";
import { dailyRecon, loadRecon } from "./gatewayRecon";
import { istToday } from "./services";
import { decisionOf } from "./clientView";
import { after } from "next/server";

const MAX_ATTEMPTS = 5;

/** Obvious QA/test traffic hitting the live booking + payment flow — "CTO
 *  TEST A", "QR Test Client", "Prod Webhook Test family", etc. Real
 *  travellers are never named this. Every sweep pass skips SENDING a
 *  notification for one of these (the booking itself still saves and shows
 *  in the admin lists) so test runs against production don't burn the
 *  email/WhatsApp provider's daily quota that real customers need. */
export const looksLikeTestName = (name: string): boolean => /\btest\b/i.test(name || "");
export const looksLikeTestBooking = (b: Booking): boolean => looksLikeTestName(b.traveller.name);

export interface OutboxDoc {
  kind: string;                 // send.wa | send.email | note
  key: string;                  // idempotency key == row id
  to?: string;                  // mobile or email
  name?: string;
  template?: string;
  templateVars?: string[];      // set only when `template` has a Fast2SMS-approved match (see FAST2SMS_TEMPLATE_MAP) — computed at notify() time, from the same structured data `text` was rendered from, since by drain time only the rendered string survives
  text?: string;                // rendered body
  html?: string;                // branded HTML body, for send.email only
  subject?: string;
  status: "queued" | "sending" | "done" | "dead";
  stub?: boolean;               // completed without a provider (link logged)
  link?: string;                // wa.me/mailto link when stubbed
  attempts: number;
  lastError?: string;
  createdAt: string;
  doneAt?: string;
  waId?: string;                 // Meta's wamid — the API accepted it; this is NOT delivery
  waStatus?: "sent" | "delivered" | "read" | "failed"; // from the delivery-status webhook, once it reports
  waError?: string;              // Meta's failure reason, when waStatus is "failed"
}

/* ================= templates — the WhatsApp + email pairs ================= */
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
type T = { wa: (d: Record<string, string>) => string; subject: (d: Record<string, string>) => string };

/** One shared branded wrapper every outgoing email uses, instead of the raw
 *  WhatsApp text pasted as the whole email body. Same wording, same facts —
 *  just a real HTML layout: orange masthead, the message as paragraphs,
 *  every URL in it turned into a proper button instead of a pasted link.
 *  Keeps one message per event (notify()) instead of a second HTML-only
 *  copy of every template to maintain. */
function emailHtml(text: string, subject = "", template = ""): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const urlRe = /(https?:\/\/\S+)/g;
  const internal = template === "ops_alert" || template === "captain_pickup_brief" || template === "driver_link";
  const buttonLabel = (url: string) => /rzp\.io|razorpay/i.test(url) ? "Pay now" : /\/account\b/.test(url) ? "View your bookings" : /\/q\//.test(url) ? "View your quote" : /\/bd\//.test(url) ? "Sign your bond" : /\/t\//.test(url) ? "Track your bags" : /\/p\//.test(url) ? "View Move Pass" : /\/verify\//.test(url) ? "Verify now" : /\/admin/.test(url) ? "Open BAGDROP OS" : "Open link";
  const btn = (url: string) => `<a href="${esc(url)}" style="display:inline-block;padding:12px 24px;background:#EA580C;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;font-size:14px">${buttonLabel(url)}</a>`;
  const P = (h: string) => `<p style="margin:0 0 14px;color:#292524;font-size:15px;line-height:1.65">${h}</p>`;
  const table = (rows: [string, string][]) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;border:1px solid #E7E2DC;border-radius:10px;border-collapse:separate;overflow:hidden">${rows.map(([k, v], i) => `<tr><td valign="top" style="padding:10px 14px;width:32%;background:#FAF8F5;color:#78716C;font-size:12px;${i ? "border-top:1px solid #F0ECE7;" : ""}">${esc(k)}</td><td style="padding:10px 14px;color:#292524;font-size:14px;font-weight:600;${i ? "border-top:1px solid #F0ECE7;" : ""}">${esc(v)}</td></tr>`).join("")}</table>`;
  const callout = (h: string) => `<div style="margin:4px 0 18px;padding:13px 16px;background:#FFF7ED;border-left:4px solid #EA580C;border-radius:6px;color:#7C2D12;font-size:14px;line-height:1.6;font-weight:600">${h}</div>`;
  const labelFor = (seg: string, i: number): string =>
    /^[A-Z][A-Z0-9]{1,4}-[A-Z0-9-]{3,}$/.test(seg) ? "Booking" : /→/.test(seg) ? "Route" : /₹/.test(seg) ? "Amount" : /payment|accepted|paid|verified|received|confirmed/i.test(seg) ? "Status" : i === 0 ? "Customer" : "Detail";

  const buttons: string[] = [];
  const blocks: string[] = [];
  let kvRun: [string, string][] = [];
  const flushKv = () => { if (kvRun.length) { blocks.push(table(kvRun)); kvRun = []; } };
  const sentences = (s: string) => s.length > 190 ? s.split(/(?<=[.!?])\s+(?=[A-Z"])/) : [s];

  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  lines.forEach((line, idx) => {
    // 1) a line carrying a link → text + a proper button
    if (urlRe.test(line)) {
      urlRe.lastIndex = 0;
      flushKv();
      const parts = line.split(urlRe);
      const lead = parts.filter((_, i) => i % 2 === 0).join(" ").replace(/\s*[:—-]\s*$/, "").trim();
      const urls = parts.filter((_, i) => i % 2 === 1);
      if (lead && !/^(track live|your bookings|payment page with qr|pay securely here)\b/i.test(lead)) sentences(lead).forEach((s) => blocks.push(P(esc(s))));
      urls.forEach((u) => buttons.push(btn(u)));
      return;
    }
    urlRe.lastIndex = 0;
    // 2) "Label: value" run → details table (pickup brief, etc.)
    const kv = /^([A-Za-z][A-Za-z /]{1,22}):\s+(\S.*)$/.exec(line);
    if (kv && !/^(hi|note|reason)\b/i.test(kv[1])) { kvRun.push([kv[1], kv[2]]); return; }
    flushKv();
    // 3) internal alert line "headline · fact · fact — action" → headline, facts table, action callout
    if (internal && (line.match(/ · /g) ?? []).length >= 2) {
      const segs = line.split(" · ").map((s) => s.trim());
      let action = "";
      const last = segs[segs.length - 1];
      const dash = last.indexOf(" — ");
      if (dash > -1) { action = last.slice(dash + 3).trim(); segs[segs.length - 1] = last.slice(0, dash).trim(); }
      const head = segs.shift()!;
      blocks.push(`<p style="margin:0 0 14px;color:#1C1917;font-size:17px;line-height:1.5;font-weight:800">${esc(head)}</p>`);
      let ci = 0;
      const rows: [string, string][] = segs.filter(Boolean).map((s) => { const l = labelFor(s, ci); if (l === "Customer") ci++; return [l, s]; });
      if (rows.length) blocks.push(table(rows));
      if (action) blocks.push(callout(`Next step: ${esc(action.charAt(0).toUpperCase() + action.slice(1))}`));
      return;
    }
    // 4) OTP / verification codes get a big code box
    const code = /otp|code/.test(template) ? /\b(\d{4,8})\b/.exec(line)?.[1] : "";
    if (code && idx < 3) {
      blocks.push(P(esc(line.replace(code, "the code below"))));
      blocks.push(`<div style="margin:4px 0 18px;text-align:center;padding:16px;background:#FAF8F5;border:1px dashed #D6CFC7;border-radius:10px;font-family:Consolas,Menlo,monospace;font-size:30px;font-weight:800;letter-spacing:.3em;color:#1C1917">${code}</div>`);
      return;
    }
    // 5) ordinary paragraph(s); greeting gets its own line
    const g = /^(Hi [^,]{1,40},)\s+(.+)$/.exec(line);
    if (g) { blocks.push(`<p style="margin:0 0 12px;color:#1C1917;font-size:16px;font-weight:700">${esc(g[1])}</p>`); sentences(g[2]).forEach((s) => blocks.push(P(esc(s.charAt(0).toUpperCase() + s.slice(1))))); }
    else sentences(line).forEach((s) => blocks.push(P(esc(s))));
  });
  flushKv();
  if (internal && !buttons.length) buttons.push(btn(`${(process.env.SITE_URL || "https://www.bagdrop.co").replace(/\/$/, "")}/admin-1/admin`));

  const title = subject ? `<div style="font-size:11px;font-weight:800;letter-spacing:.14em;color:#78716C;text-transform:uppercase">${internal ? "Bagdrop team alert" : "Booking update"}</div><div style="font-size:22px;font-weight:800;color:#1C1917;line-height:1.3;margin:6px 0 0">${esc(subject)}</div>` : "";
  return `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:0;background:#F5F3F0;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F3F0;padding:24px 0">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.08);font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
<tr><td style="background:#EA580C;padding:22px 28px">
<div style="color:#ffffff;font-size:21px;font-weight:800;letter-spacing:.01em;font-family:Georgia,serif">BAGDROP</div>
<div style="color:#ffffff;opacity:.9;font-size:10px;font-weight:600;letter-spacing:.15em;margin-top:3px">INDIA'S FIRST DIGITAL BAGGAGE INFRASTRUCTURE</div>
</td></tr>
${title ? `<tr><td style="padding:24px 28px 4px">${title}<div style="height:1px;background:#E7E2DC;margin-top:16px"></div></td></tr>` : ""}
<tr><td style="padding:20px 28px 6px">${blocks.join("")}</td></tr>
${buttons.length ? `<tr><td style="padding:0 28px 22px">${buttons.join("&nbsp;&nbsp;")}</td></tr>` : ""}
<tr><td style="padding:16px 28px 24px;border-top:1px solid #E7E2DC;color:#78716C;font-size:11px;line-height:1.6">
${esc(COMPANY.name)}<br>${esc(COMPANY.address)}<br>${esc(COMPANY.phone)} &middot; ${esc(COMPANY.email)} &middot; ${esc(COMPANY.web)}
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}

export const TEMPLATES: Record<string, T> = {
  inquiry_ack: {
    wa: (d) => `Dear ${d.name},\n\nThank you for contacting Bagdrop.\n\nWe have successfully received your inquiry with the following details:\nReference: ${d.ref}\nRoute: ${d.lane}\n\nOur team will review the details and get in touch with you shortly.\n\nIf you have any additional information or questions, feel free to reply to this message.\n\nThank you for choosing Bagdrop. We look forward to assisting you.\n\nRegards,\nBagdrop Team`,
    subject: () => "Bagdrop — we have your request",
  },
  instant_ack: {
    wa: (d) => `Hi ${d.name}, your Bagdrop booking ${d.ref} (${d.lane}) is reserved for you at ${d.amount} (GST 5% included). Pay within ${d.mins} minutes to confirm it instantly — UPI, card or netbanking: ${d.paylink || d.dashboard}${d.paylink ? `\nYour bookings: ${d.dashboard}` : ""}`,
    subject: (d) => `Pay ${d.amount} to confirm ${d.ref} instantly`,
  },
  instant_lapsed: {
    wa: (d) => `Hi ${d.name}, the instant hold on your Bagdrop booking ${d.ref} (${d.lane}) has lapsed unpaid. No problem — our team will confirm your booking shortly and send the payment details. Your bookings: ${d.dashboard}`,
    subject: (d) => `About your booking ${d.ref}`,
  },
  payment_received: {
    wa: (d) => `Hi ${d.name}, payment of ${d.amount} received for ${d.ref} (${d.lane}). Your tax invoice follows. Your bags are on the plan — live tracking on your booking page.`,
    subject: (d) => `Payment received · ${d.ref}`,
  },
  ms_assign: { wa: (d) => `Bagdrop ${d.ref}: your pickup captain has been assigned.\nCaptain: ${d.captain}${d.captainPhone ? ` (${d.captainPhone})` : ""}\nPickup date: ${d.date}\nTime window: ${d.slot}\n\nPlease keep your bags packed and ready.${d.track ? `\nTrack live: ${d.track}` : ""}`, subject: (d) => `Pickup captain assigned · ${d.ref}` },
  /* to the CAPTAIN themselves, not the customer — everything needed on
   * site, the moment they're assigned to a pickup. */
  captain_pickup_brief: {
    wa: (d) => `BAGDROP PICKUP BRIEF\nLR/Ref: ${d.lr}\nLane: ${d.lane}\nPieces: ${d.pieces}\nDate: ${d.date} · window ${d.slot}\nPickup: ${d.pickAddr}\nDeliver: ${d.dropAddr}\nContact: ${d.custName} ${d.custMobile}\nAt pickup: tag and seal every bag, weigh it, photograph it, get the customer's signature — then go to the desk; the desk records the pickup.`,
    subject: (d) => `New pickup assigned to you · ${d.lr}`,
  },
  ms_dcaptain: { wa: (d) => `Bagdrop ${d.ref}: your bags are with us in ${d.to}.\nDelivery captain: ${d.captain}${d.captainPhone ? ` (${d.captainPhone})` : ""}\n\nThey hand the bags over against a delivery OTP sent to your phone.${d.track ? `\nTrack live: ${d.track}` : ""}`, subject: (d) => `Delivery captain assigned · ${d.ref}` },
  ms_problem: { wa: (d) => `Bagdrop ${d.ref}: an update on your bags.\n${d.kind}: ${d.note}${d.eta ? `\nNew expected time: ${d.eta}` : ""}\n\nOur team is on it and will keep you posted. Reply here with any question.${d.track ? `\nTrack live: ${d.track}` : ""}`, subject: (d) => `Update on your bags · ${d.ref}` },
  ms_picked: { wa: (d) => `Bagdrop ${d.ref}: ${d.pieces} picked up and sealed with you. Every bag is tagged and scan-tracked from here.${d.pass ? `\nMove Pass: ${d.pass}` : ""}${d.track ? `\nTrack live: ${d.track}` : ""}`, subject: (d) => `Picked up & sealed · ${d.ref}` },
  ms_inscan: { wa: (d) => `Bagdrop ${d.ref}: your bags have reached our hub — all pieces scanned and accounted for.\nCurrent hub: ${d.hub || d.from}\nNext stop: ${d.to}${d.track ? `\n\nTrack live: ${d.track}` : ""}`, subject: (d) => `Reached our hub · ${d.ref}` },
  ms_depart: { wa: (d) => `Bagdrop ${d.ref}: on the move.\nFrom: ${d.from}\nTo: ${d.to}${d.mode ? `\nMode: ${d.mode}` : ""}${d.eta ? `\nETA at ${d.to}: ${d.eta}` : ""}${d.track ? `\n\nTrack live: ${d.track}` : ""}`, subject: (d) => `In transit · ${d.ref}` },
  ms_arrive: { wa: (d) => `Bagdrop ${d.ref}: arrived at ${d.to} — all pieces scanned in. Delivery is next.${d.track ? `\nTrack live: ${d.track}` : ""}`, subject: (d) => `Arrived ${d.to} · ${d.ref}` },
  ms_ofd: { wa: (d) => `Bagdrop ${d.ref}: out for delivery in ${d.to}.${d.eta ? `\nExpected by: ${d.eta}` : ""}\n\nThe captain hands your bags over to you or the person you name at the door.${d.track ? `\nTrack live: ${d.track}` : ""}`, subject: (d) => `Out for delivery · ${d.ref}` },
  ms_pod: { wa: (d) => `Bagdrop ${d.ref}: delivered${d.receiver ? ` to ${d.receiver}` : ""}. ${d.pieces}, every tag scanned end to end.\n\nThank you for travelling light — we'd love your feedback.`, subject: (d) => `Delivered · ${d.ref}` },
  quote_ready: {
    wa: (d) => `Hi ${d.name}, your Bagdrop quote for ${d.lane} is ready: ${d.amount}, locked for 24 hours.\nPay securely here: ${d.link}\nRef: ${d.ref}.`,
    subject: (d) => `Your Bagdrop quote · ${d.amount} · ${d.lane}`,
  },
  quote_nudge: {
    wa: (d) => `Hi ${d.name}, just a nudge — your Bagdrop quote of ${d.amount} for ${d.lane} is still locked for you. Pay here when ready: ${d.link}`,
    subject: (d) => `Your quote is waiting · ${d.ref}`,
  },
  quote_expiring: {
    wa: (d) => `Hi ${d.name}, your locked Bagdrop price of ${d.amount} for ${d.lane} expires in a few hours. Secure it now: ${d.link}`,
    subject: (d) => `Price lock expiring · ${d.ref}`,
  },
  follow_up: {
    wa: (d) => `Hi ${d.name}, following up on your Bagdrop request for ${d.lane} — our team is finalising your rate. Anything we should know meanwhile, reply here. Ref: ${d.ref}.`,
    subject: (d) => `About your Bagdrop request · ${d.ref}`,
  },
  otp_code: {
    wa: (d) => `${d.code} is your Bagdrop verification code. Valid 10 minutes — never share it with anyone, including Bagdrop staff.`,
    subject: (d) => `${d.code} is your Bagdrop code`,
  },
  verify_identity: {
    wa: (d) => `Hi ${d.name}, payment verified for ${d.ref} (${d.lane}). One step left before pickup: sign the baggage indemnity bond — tick the prohibited-items declarations and sign with your Aadhaar OTP (international guests upload passport + visa). Your bags move only against a signed bond. Sign here: ${d.link}`,
    subject: (d) => `Action needed before pickup · verify your identity · ${d.ref}`,
  },
  kyc_issue: {
    wa: (d) => `Hi ${d.name}, about your Bagdrop booking ${d.ref}: ${d.note}\nFinish or check your verification here: ${d.link} — or reply on WhatsApp and our team will help.`,
    subject: (d) => `Action needed before pickup · ${d.ref}`,
  },
  kyc_due: {
    wa: (d) => `Hi ${d.name}, your Bagdrop pickup for ${d.ref} (${d.lane}) is on ${d.date}, but the indemnity bond isn't signed yet. Pickup can't happen until it is — it takes two minutes: ${d.link}`,
    subject: (d) => `Sign before pickup · ${d.ref}`,
  },
  identity_done: {
    wa: (d) => `Hi ${d.name}, identity verified for ${d.ref} — you're all set. The captain seals your bags with you at pickup on ${d.date}.`,
    subject: (d) => `Identity verified · ${d.ref}`,
  },
  booking_cancelled: {
    wa: (d) => `Hi ${d.name}, your Bagdrop booking ${d.ref} (${d.lane}) has been cancelled. Reason: ${d.reason}\nIf this isn't right, reply here and we'll put it straight back. Your bookings: ${d.dashboard}`,
    subject: (d) => `Booking cancelled · ${d.ref}`,
  },
  booking_restored: {
    wa: (d) => `Hi ${d.name}, good news — your Bagdrop booking ${d.ref} (${d.lane}) is back on, exactly where it was. Nothing else changes on your side. Your bookings: ${d.dashboard}`,
    subject: (d) => `Booking restored · ${d.ref}`,
  },
  quote_amended_topup: {
    wa: (d) => `Hi ${d.name}, your Bagdrop booking ${d.ref} (${d.lane}) has been updated: ${d.changes}. The new total is ${d.total}; ${d.amount} more is due. Pay the difference from your bookings page: ${d.dashboard}`,
    subject: (d) => `Booking updated · ${d.amount} more due · ${d.ref}`,
  },
  quote_amended_credit: {
    wa: (d) => `Hi ${d.name}, your Bagdrop booking ${d.ref} (${d.lane}) has been updated: ${d.changes}. The new total is ${d.total}, so we've issued you credit note ${d.cn} for ${d.amount}, valid till ${d.expires}. Use it on any Bagdrop booking. Your bookings: ${d.dashboard}`,
    subject: (d) => `Booking updated · credit note ${d.cn} · ${d.ref}`,
  },
  quote_amended_same: {
    wa: (d) => `Hi ${d.name}, your Bagdrop booking ${d.ref} (${d.lane}) has been updated: ${d.changes}. The price stays ${d.total}. Your bookings: ${d.dashboard}`,
    subject: (d) => `Booking updated · ${d.ref}`,
  },
  /* internal — the ops alert channel renders its own text */
  ops_alert: {
    wa: (d) => d.text,
    subject: (d) => d.subject,
  },
  /* ---- booking decisions (admin → client) ---- */
  booking_approved: {
    wa: (d) => d.paylink
      ? `Hi ${d.name}, good news — your Bagdrop booking ${d.ref} (${d.lane}) is APPROVED. Amount payable: ${d.amount} (GST 5% included).\nPay securely here — UPI, card or netbanking, confirmed instantly: ${d.paylink}\nYour bookings: ${d.dashboard}`
      : `Hi ${d.name}, good news — your Bagdrop booking ${d.ref} (${d.lane}) is APPROVED. Amount payable: ${d.amount} (GST 5% included).\nPay by UPI to ${d.upi}${d.bank ? ` or bank transfer to ${d.bank}` : ""}, then upload your payment screenshot in your dashboard: ${d.dashboard}\nPayment page with QR: ${d.link}`,
    subject: (d) => `Approved · pay ${d.amount} to confirm ${d.ref}`,
  },
  /* a bagdrop.co lead/booking (production — see src/lib/supabaseProd.ts)
   * whose quote the team accepted there, paid by Razorpay payment link.
   * No `dashboard`/`upi`/`bank` fallback like booking_approved above: this
   * customer has no bagdrop-new account, and the link is the only way to
   * pay (bagdrop-web's own payment desk is manual UPI/bank entry only). */
  production_payment_link: {
    wa: (d) => `Hi ${d.name}, your Bagdrop quote ${d.ref} (${d.lane}) is confirmed. Amount payable: ${d.amount} (GST 5% included).\nPay securely here — UPI, card or netbanking, confirmed instantly: ${d.paylink}`,
    subject: (d) => `Pay ${d.amount} to confirm ${d.ref}`,
  },
  /* wedding desk messages: a reply to the guest, and a guest's message to the event company */
  wedding_reply: {
    wa: (d) => `Hi ${d.name}, ${d.from} replied about your bags (${d.ref}):\n"${d.text}"\nSee your bags and reply here: ${d.link}`,
    subject: (d) => `Reply about your bags · ${d.ref}`,
  },
  wedding_guest_message: {
    wa: (d) => `Guest message · ${d.family} (${d.ref})${d.tag ? ` · bag ${d.tag}` : ""}:\n"${d.text}"\nReply in the event desk: ${d.portal}`,
    subject: (d) => `Guest message · ${d.family} · ${d.ref}`,
  },
  /* hosted wedding family: confirmed by the team, nothing to pay. Mirrors
   * the approved WhatsApp template wedding_booking_confirmed (FAST2SMS_
   * TEMPLATE_MAP below) field-for-field, so the email/fallback-WhatsApp
   * text and the real template never drift apart. */
  wedding_confirmed: {
    wa: (d) => `Hi ${d.name}, good news — your bags for ${d.event} are confirmed.\nBooking: ${d.ref} (${d.lane})\nBags: ${d.bagsCount}\nPickup address: ${d.pickAddr}\nPickup time: ${d.date}, ${d.slot}\nReturn: ${d.returnSummary}\n\nThis is billed to your host, so there is nothing to pay. We'll message you again before our captain arrives to collect your bags.`,
    subject: (d) => `Bags confirmed · ${d.ref}`,
  },
  booking_rejected: {
    wa: (d) => `Hi ${d.name}, we're sorry — we can't take booking ${d.ref} (${d.lane}). Reason: ${d.note}. Reply here and our team will help with an alternative.`,
    subject: (d) => `About your Bagdrop booking ${d.ref}`,
  },
  booking_on_hold: {
    wa: (d) => `Hi ${d.name}, your Bagdrop booking ${d.ref} (${d.lane}) is on hold for a moment: ${d.note}. We'll update you shortly — no action needed yet.`,
    subject: (d) => `Booking on hold · ${d.ref}`,
  },
  driver_link: {
    wa: (d) => `Bagdrop job ${d.ref} · ${d.leg} · ${d.lane} · ${d.date}${d.slot ? `, ${d.slot}` : ""} · ${d.pieces}.\nOpen this link and tap "Start trip" so the customer and our team can see the move live. Keep the page open until you tap Done: ${d.link}`,
    subject: (d) => `Bagdrop job ${d.ref} · ${d.leg} · driver link`,
  },
  move_pass: {
    wa: (d) => `Hi ${d.name}, your Bagdrop Move Pass for ${d.ref} (${d.lane}) is ready — pickup ${d.date}${d.slot ? `, ${d.slot}` : ""}. It's your boarding pass for your bags: show it at pickup and at delivery. ${d.pass}`,
    subject: (d) => `Your Move Pass · ${d.ref} · ${d.lane}`,
  },
  delivery_otp: {
    wa: (d) => `Bagdrop ${d.ref}: your delivery OTP is ${d.otp}. Give it to captain ${d.captain} only after every bag has been handed over and matched to your Move Pass. Valid 30 minutes. Never share it on a call.`,
    subject: (d) => `Delivery OTP for ${d.ref}`,
  },
  booking_rescheduled: {
    wa: (d) => `Hi ${d.name}, the ${d.leg} for your Bagdrop booking ${d.ref} (${d.lane}) has moved to ${d.when} (was ${d.was}). Reason: ${d.note}.\nIf this doesn't suit you, just reply here and we'll sort it out. Your bookings: ${d.dashboard}`,
    subject: (d) => `New ${d.leg} date for ${d.ref} · ${d.when}`,
  },
  booking_info_needed: {
    wa: (d) => `Hi ${d.name}, to process booking ${d.ref} (${d.lane}) we need a little more from you: ${d.note}\nReply here, or update it in your dashboard: ${d.dashboard}`,
    subject: (d) => `We need a detail for ${d.ref}`,
  },
  quote_revised: {
    wa: (d) => `Hi ${d.name}, your Bagdrop quote for ${d.ref} (${d.lane}) is ready: ${d.amount} (GST 5% included).${d.note ? ` Note: ${d.note}.` : ""} You'll receive payment details once the booking is approved. Dashboard: ${d.dashboard}`,
    subject: (d) => `Your quote · ${d.amount} · ${d.ref}`,
  },
  payment_rejected: {
    wa: (d) => `Hi ${d.name}, we couldn't match your payment for ${d.ref} to our bank receipt${d.note ? ` (${d.note})` : ""}. Please check and re-upload the payment proof in your dashboard: ${d.dashboard}`,
    subject: (d) => `Payment not verified · ${d.ref}`,
  },
  payment_refunded: {
    wa: (d) => `Hi ${d.name}, ${d.amount} for your booking ${d.ref} has been refunded${d.note ? ` (${d.note})` : ""}. It should reflect in your original payment method within a few business days.`,
    subject: (d) => `Refund processed · ${d.amount} · ${d.ref}`,
  },
  /* ---- B2B: the booking agent hears every step of their client's booking ---- */
  agent_update: {
    wa: (d) => `Hi ${d.name}, Bagdrop partner update · ${d.ref} · ${d.client} (${d.lane}): ${d.update}\nAll your bookings, live: ${d.portal}`,
    subject: (d) => `${d.headline} · ${d.ref} · ${d.client}`,
  },
  topup_verified: {
    wa: (d) => `Hi ${d.name}, the extra payment of ${d.amount} for ${d.ref} is verified. Your updated bag count is confirmed.`,
    subject: (d) => `Extra payment verified · ${d.ref}`,
  },
  /* DRAFT (2026-12-01) — Y2K-WED indemnity bond signing link. Not yet
   * approved on Fast2SMS (see FAST2SMS_TEMPLATE_MAP below), and not sent
   * anywhere in production: Y2K_BOND_WORKFLOW_ENABLED is OFF. See
   * src/lib/y2kIndemnity.ts and the project plan before relying on this. */
  y2k_bond_sign: {
    wa: (d) => `Hi ${d.name}, please sign the Y2K-WED indemnity bond for booking ${d.ref} (${d.event}) before pickup. Jewellery and valuables are NOT accepted — please do not pack them. Sign here: ${d.bond}${d.note ? `\n\nNote from our team: ${d.note}` : ""}`,
    subject: (d) => `Please sign your indemnity bond · ${d.ref}`,
  },
};

/** 2026-11-06 — every one of the TEMPLATES above is free-form text, sent
 *  via direct-Meta's "text" message type (see sendWhatsApp below), which
 *  only reaches a customer within 24h of their last message to Bagdrop —
 *  confirmed broken outside that window with a real OAuthException
 *  (code 10, error_subcode 2593181) on the SAME token, caught while fixing
 *  WhatsApp OTP. The fix for OTP was an approved Authentication template
 *  via Fast2SMS; the same fix applies here ONLY where (a) one of the
 *  already-approved Fast2SMS templates genuinely matches the event's
 *  wording, and (b) the call site has the exact right data for every one
 *  of that template's {{n}} slots — getting a slot wrong sends a WRONG
 *  fact to a real customer, worse than the current silent failure.
 *  Wired so far (2026-11-26): inquiry_ack, wedding_confirmed, ms_assign +
 *  ms_dcaptain (pickup AND delivery-leg captain assigned, both verified
 *  from the live Fast2SMS dashboard to use the same `driver_details_shared_v2`
 *  template despite its body reading "delivery is on the way"), ms_picked
 *  (→ `bags_picked_up`), ms_depart (→ `bags_in_transit`), ms_ofd
 *  (→ `out_for_delivery`), ms_pod (→ `bags_delivered_review`), move_pass
 *  (→ `move_pass_ready`), ms_inscan (→ `bags_reached_hub`) — all confirmed
 *  Approved in the Fast2SMS dashboard. `bags_delivered_review` is a
 *  Marketing-category template (bakes in a Google-review ask), which
 *  carries stricter opt-in/consent rules than the Utility templates above —
 *  flagged to the founder before relying on it for every delivery. Every
 *  other internal template either has no approved match (delivery_otp,
 *  booking_cancelled/restored/rescheduled/on_hold/rejected,
 *  the quote_amended_* trio, payment_rejected, booking_info_needed,
 *  instant_ack/instant_lapsed — proposed, not created, pending approval),
 *  is internal/staff-only (ops_alert, captain_pickup_brief, driver_link,
 *  wedding_reply/wedding_guest_message — not worth a template, staff can
 *  message the bot first), or has a real approved match but the call site
 *  doesn't yet pass every field that match's body needs verified correct
 *  (payment_received's approved template wants a Payment Date the call
 *  sites don't currently track separately from the booking/pickup date) —
 *  add an entry below only once that's been verified, not just because a
 *  template with a similar name exists. */
const FAST2SMS_TEMPLATE_MAP: Partial<Record<string, { name: string; vars: (d: Record<string, string>, firstName: string) => string[] }>> = {
  inquiry_ack: { name: "inquiry_acknowledgment", vars: (_d, firstName) => [firstName] },
  /* Approved 2026-11-26 — body matches TEMPLATES.wedding_confirmed.wa above
   * field-for-field: {{1}} name, {{2}} event, {{3}} ref, {{4}} lane,
   * {{5}} bag count, {{6}} pickup address, {{7}} pickup date, {{8}} pickup
   * slot, {{9}} return summary ("N bags · date, slot" or "Not booked yet"). */
  wedding_confirmed: { name: "wedding_booking_confirmed", vars: (d, firstName) => [firstName, d.event, d.ref, d.lane, d.bagsCount, d.pickAddr, d.date, d.slot, d.returnSummary] },
  /* Approved — `driver_details_shared_v2`, confirmed from the live Fast2SMS
   * dashboard to cover BOTH legs (pickup and delivery captain assigned),
   * despite the body text reading "delivery is on the way". {{1}} name,
   * {{2}} driver name, {{3}} driver mobile. */
  ms_assign: { name: "driver_details_shared_v2", vars: (d, firstName) => [firstName, d.captain || "our captain", d.captainPhone || "shared shortly"] },
  ms_dcaptain: { name: "driver_details_shared_v2", vars: (d, firstName) => [firstName, d.captain || "our captain", d.captainPhone || "shared shortly"] },
  /* Approved — {{1}} name, {{2}} booking ID, {{3}} collection time, {{4}} number of bags. */
  ms_picked: { name: "bags_picked_up", vars: (d, firstName) => [firstName, d.ref, d.collectedAt || "just now", d.pieces] },
  /* Approved — {{1}} name, {{2}} booking ID. */
  ms_depart: { name: "bags_in_transit", vars: (d, firstName) => [firstName, d.ref] },
  /* Approved — {{1}} name, {{2}} booking ID. */
  ms_ofd: { name: "out_for_delivery", vars: (d, firstName) => [firstName, d.ref] },
  /* Approved — {{1}} name, {{2}} booking ID, {{3}} route, {{4}} delivered-on
   * date. Also carries a Google-review ask baked into the approved body. */
  ms_pod: { name: "bags_delivered_review", vars: (d, firstName) => [firstName, d.ref, d.lane, d.deliveredAt || "today"] },
  /* Approved — {{1}} name, {{2}} booking ID, {{3}} route, {{4}} pickup date
   * & time, {{5}} Move Pass link. */
  move_pass: { name: "move_pass_ready", vars: (d, firstName) => [firstName, d.ref, d.lane, `${d.date}${d.slot ? `, ${d.slot}` : ""}`, d.pass] },
  /* Approved — {{1}} name, {{2}} booking ID, {{3}} current hub, {{4}} next stop. */
  ms_inscan: { name: "bags_reached_hub", vars: (d, firstName) => [firstName, d.ref, d.hub || d.from, d.to] },
};

/** Whether `template` has a real approved template behind it (Fast2SMS or
 *  Meta direct) — i.e. whether notify()/sendCustomerWhatsApp can reach a
 *  customer with it OUTSIDE the 24h customer-service window. Every other
 *  template in TEMPLATES is free-form text, which Meta rejects outside that
 *  window (see the long comment above). Used by waFollowUp.ts to decide
 *  whether a scheduled follow-up is safe to send yet. */
export const hasApprovedTemplate = (template: string): boolean => template in FAST2SMS_TEMPLATE_MAP;

/* ================= internal ops alerts (BAGDROP OS notifications) =================
 * Every major and minor platform event also fans out to ONE configured ops
 * contact — a WhatsApp number and/or email set in the Automation desk and
 * stored in the settings table (id "alerts"). Same outbox, same idempotency,
 * same graceful stubbing as customer messages. */
export interface AlertConfig { mobile?: string; email?: string; inquiryEmails?: string[] }

/** Every new website inquiry is emailed here (configurable in the settings
 *  doc "alerts"; these two are the standing default). */
export const DEFAULT_INQUIRY_EMAILS = ["info@bagdrop.co", "aditya@bagdrop.co"];

let alertCache: { cfg: AlertConfig; at: number } | null = null;
export async function loadAlerts(): Promise<AlertConfig> {
  if (alertCache && Date.now() - alertCache.at < 60_000) return alertCache.cfg;
  const sb = serviceClient();
  if (!sb) return {};
  const { data } = await sb.from("settings").select("doc").eq("id", "alerts").maybeSingle();
  const cfg = (data?.doc as AlertConfig | null) ?? {};
  alertCache = { cfg, at: Date.now() };
  return cfg;
}
export async function saveAlerts(cfg: AlertConfig): Promise<void> {
  const sb = serviceClient()!;
  const { error } = await sb.from("settings").upsert({ id: "alerts", doc: cfg, status: null, created: new Date().toISOString() });
  if (error) throw new Error(error.message);
  alertCache = { cfg, at: Date.now() };
}

export async function opsNotify(text: string, subject: string, key: string): Promise<number> {
  const cfg = await loadAlerts();
  // "Ops alert contact" mobile field accepts one or several numbers,
  // comma/semicolon-separated (2026-11-06) — e.g. sales team + owner.
  // Never the sending number itself: WhatsApp's Cloud API can't deliver a
  // message to the same number it sends from (confirmed via real
  // dead-letter errors — "(#100) Invalid parameter" — while fixing this).
  const mobiles = (cfg.mobile ?? "").split(/[,;]+/).map((m) => m.trim()).filter(Boolean);
  if (!mobiles.length && !cfg.email) return 0;
  let n = 0;
  for (const mobile of mobiles) {
    n += await notify("ops_alert", { name: "Bagdrop Ops", mobile }, { text, subject }, `${key}:${mobile}`);
  }
  if (cfg.email) n += await notify("ops_alert", { name: "Bagdrop Ops", email: cfg.email }, { text, subject }, `${key}:em`);
  return n;
}

/** New-inquiry email to the inquiry desk (info@ + aditya@ by default),
 *  one idempotent email per address. */
export async function notifyInquiryDesk(text: string, subject: string, key: string): Promise<number> {
  const cfg = await loadAlerts();
  const emails = cfg.inquiryEmails?.length ? cfg.inquiryEmails : DEFAULT_INQUIRY_EMAILS;
  let n = 0;
  for (const email of emails) {
    n += await notify("ops_alert", { name: "Bagdrop Inquiry Desk", email }, { text, subject }, `${key}:${email}`);
  }
  return n;
}

/** Same inquiry-desk email, but with a fully designed HTML body supplied by
 *  the caller (used for new Y2K wedding bookings). Same recipients, same
 *  idempotent outbox keys as notifyInquiryDesk — only the email body differs. */
export async function notifyInquiryDeskRich(text: string, subject: string, key: string, html: string): Promise<number> {
  const cfg = await loadAlerts();
  const emails = cfg.inquiryEmails?.length ? cfg.inquiryEmails : DEFAULT_INQUIRY_EMAILS;
  const now = new Date().toISOString();
  const rows: OutboxDoc[] = emails.map((email) => ({
    kind: "send.email", key: `${key}:${email}:em`, to: email, name: "Bagdrop Inquiry Desk", template: "ops_alert",
    text, html, subject, status: "queued", attempts: 0, createdAt: now,
  }));
  return insertRows(rows);
}

/** Atomic "first time only" guard — returns true exactly once per key
 *  (e.g. an OTP proof can create one booking or one login, never two). */
export async function claimOnce(key: string): Promise<boolean> {
  const n = await insertRows([{ kind: "note", key, status: "done", attempts: 0, createdAt: new Date().toISOString() }]);
  return n > 0;
}

/** Department contact registry (settings id "departments") — defaults merged
 *  in, saved contacts win. Shared with the Inspector API. */
export async function loadDepartments(): Promise<DeptContact[]> {
  const sb = serviceClient();
  if (!sb) return DEFAULT_DEPARTMENTS;
  const { data } = await sb.from("settings").select("doc").eq("id", "departments").maybeSingle();
  const saved = (data?.doc as { departments?: DeptContact[] } | null)?.departments ?? [];
  return DEFAULT_DEPARTMENTS.map((d) => saved.find((s) => s.key === d.key) ?? d);
}

export const MILESTONE_TEMPLATE: Partial<Record<MilestoneKey, string>> = {
  /* key moments only (2026-10-31): the customer hears about pickup,
   * departure, arrival, out-for-delivery and delivery — each with the live
   * tracking link. LR, captain assignment and hub in-scan stay internal. */
  /* phase 1 (2026-11-04): captain assigned and reached our hub are client moments too */
  assign: "ms_assign", picked: "ms_picked", inscan: "ms_inscan", depart: "ms_depart", arrive: "ms_arrive", ofd: "ms_ofd", pod: "ms_pod",
};
/** Client moments added in phase 1 — sent only for steps taken since then. */
const NEW_MOMENTS: MilestoneKey[] = ["assign", "inscan"];
/** "10 Dec, 2:30 PM" in IST, for messages. */
export const istWhen = (iso?: string) => {
  if (!iso || !Number.isFinite(Date.parse(iso))) return "";
  return new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
};

/* ================= outbox primitives ================= */
async function insertRows(rows: OutboxDoc[]): Promise<number> {
  const sb = serviceClient();
  if (!sb || rows.length === 0) return 0;
  // Idempotency: id == key; duplicate keys are ignored, not errors.
  const { error, count } = await sb.from("outbox")
    .upsert(rows.map((d) => ({ id: d.key, doc: d, status: d.status, created: d.createdAt })), { onConflict: "id", ignoreDuplicates: true, count: "exact" });
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** Emit the WhatsApp + email pair for one template. Returns rows created
 *  (0 when the key was already processed — the idempotent no-op). */
/** Links in messages must be tappable on a phone: a relative path such as
 *  /verify/BD-… becomes https://www.bagdrop.co/verify/BD-… (SITE_URL
 *  overrides the base, e.g. for a staging deployment). */
const SITE = (process.env.SITE_URL || `https://${COMPANY.web}`).replace(/\/$/, "");
const LINK_FIELDS = new Set(["link", "dashboard", "portal", "paylink", "track", "pass", "bond"]);
const absolute = (data: Record<string, string>) =>
  Object.fromEntries(Object.entries(data).map(([k, v]) => [k, LINK_FIELDS.has(k) && typeof v === "string" && v.startsWith("/") ? SITE + v : v]));

/** `title`, when given, is the traveller's own salutation (Traveller.title
 *  — "Mr."/"Ms."/"Mrs."/"Dr."/"M/s", already a real field, set by staff
 *  in Shipments/Quotes & payments; never guessed from the name). Every
 *  template greets by first name alone today ("Hi Priyanka"); this makes
 *  it "Hi Ms. Priyanka" wherever a title is on file, with zero change to
 *  the ~40 template strings themselves — they all read the same `name`
 *  field notify() hands them. */
export async function notify(template: string, to: { name: string; mobile?: string; email?: string; title?: string }, raw: Record<string, string>, key: string): Promise<number> {
  const t = TEMPLATES[template];
  if (!t) throw new Error(`NO_TEMPLATE:${template}`);
  const data = absolute(raw);
  const firstName = to.name.split(" ")[0] || to.name;
  const greetName = to.title ? `${to.title} ${firstName}` : firstName;
  const text = t.wa({ name: greetName, ...data });
  const fast2sms = FAST2SMS_TEMPLATE_MAP[template];
  const templateVars = fast2sms ? fast2sms.vars(data, greetName) : undefined;
  const now = new Date().toISOString();
  const rows: OutboxDoc[] = [];
  if (to.mobile) rows.push({ kind: "send.wa", key: `${key}:wa`, to: to.mobile, name: to.name, template, templateVars, text, status: "queued", attempts: 0, createdAt: now });
  if (to.email) rows.push({ kind: "send.email", key: `${key}:em`, to: to.email, name: to.name, template, text, html: emailHtml(text, t.subject(data), template), subject: t.subject(data), status: "queued", attempts: 0, createdAt: now });
  return insertRows(rows);
}

/* ================= providers (graceful stub without keys) ================= */
/** Meta's response to an accepted send carries its own message id (wamid) —
 *  capturing it is what lets the delivery-status webhook (src/app/api/hooks/
 *  whatsapp) report back what actually happened to a "done" row, instead of
 *  everyone having to trust the accept response (see sendWhatsAppOtp's note:
 *  "accepted" is not "delivered"). */
async function waMessageId(r: Response): Promise<string | undefined> {
  try { return ((await r.clone().json()) as { messages?: { id?: string }[] }).messages?.[0]?.id; } catch { return undefined; }
}

export async function sendWhatsApp(mobile: string, text: string): Promise<{ stub: boolean; link?: string; waId?: string }> {
  const token = process.env.META_WHATSAPP_TOKEN, phoneId = process.env.WHATSAPP_PHONE_ID;
  const msisdn = mobile.replace(/\D/g, "").replace(/^(?!91)/, "91");
  if (!token || !phoneId) return { stub: true, link: `https://wa.me/${msisdn}?text=${encodeURIComponent(text)}` };
  const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: msisdn, type: "text", text: { body: text } }),
  });
  if (!r.ok) throw new Error(`WA_${r.status}:${(await r.text()).slice(0, 200)}`);
  return { stub: false, waId: await waMessageId(r) };
}

/** Same free-text 24h-window send as sendWhatsApp, but with up to 3 quick-
 *  reply buttons (WhatsApp's own "interactive" message type) instead of a
 *  plain bubble — e.g. the WhatsApp Chatbot & Automation module's FAQ
 *  answers offering a one-tap "Talk to a human". Button titles are
 *  truncated to WhatsApp's own 20-character limit rather than rejected —
 *  a cut-off label beats a failed send. No-ops to the same wa.me stub as
 *  sendWhatsApp when no provider is configured (a plain-text fallback,
 *  since a wa.me link can't carry buttons). */
export async function sendWhatsAppButtons(mobile: string, text: string, buttons: { id: string; title: string }[]): Promise<{ stub: boolean; link?: string; waId?: string }> {
  const token = process.env.META_WHATSAPP_TOKEN, phoneId = process.env.WHATSAPP_PHONE_ID;
  const msisdn = mobile.replace(/\D/g, "").replace(/^(?!91)/, "91");
  if (!token || !phoneId) return sendWhatsApp(mobile, text);
  const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp", to: msisdn, type: "interactive",
      interactive: {
        type: "button", body: { text },
        action: { buttons: buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })) },
      },
    }),
  });
  if (!r.ok) throw new Error(`WA_${r.status}:${(await r.text()).slice(0, 200)}`);
  return { stub: false, waId: await waMessageId(r) };
}

/** Sends a file (a quotation PDF for an international client, a photo,
 *  anything) by reference: `link` must be a URL Meta's own servers can
 *  fetch RIGHT NOW over plain HTTPS — a short-lived Supabase Storage
 *  signed URL works fine, since Meta fetches it within seconds of this
 *  call, not later. `kind` picks the right WhatsApp message type
 *  ("document" for a PDF/quotation, "image" for a photo); `caption` is
 *  optional free text shown with it (WhatsApp ignores a caption on some
 *  file types, e.g. plain documents without a viewer preview — harmless
 *  either way). Same 24h-window rule as every other free-form send here;
 *  stubs to a plain wa.me text link (can't carry a file) without provider
 *  keys, same graceful-degradation convention as sendWhatsApp. */
export async function sendWhatsAppFile(mobile: string, link: string, filename: string, kind: "document" | "image", caption?: string): Promise<{ stub: boolean; link?: string; waId?: string }> {
  const token = process.env.META_WHATSAPP_TOKEN, phoneId = process.env.WHATSAPP_PHONE_ID;
  const msisdn = mobile.replace(/\D/g, "").replace(/^(?!91)/, "91");
  if (!token || !phoneId) return sendWhatsApp(mobile, `${caption ? `${caption}\n` : ""}${filename}: ${link}`);
  const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp", to: msisdn, type: kind,
      [kind]: kind === "document" ? { link, filename, caption } : { link, caption },
    }),
  });
  if (!r.ok) throw new Error(`WA_${r.status}:${(await r.text()).slice(0, 200)}`);
  return { stub: false, waId: await waMessageId(r) };
}

/** Tells Meta the customer's message was read (blue ticks on their side) —
 *  called when an admin opens a conversation in Live Conversations. Never
 *  throws: a failed read receipt is cosmetic, not worth surfacing as an
 *  error to the admin screen. No-ops without provider keys (nothing to
 *  mark as read on a stub send). */
export async function markWhatsAppRead(wamid: string): Promise<void> {
  const token = process.env.META_WHATSAPP_TOKEN, phoneId = process.env.WHATSAPP_PHONE_ID;
  if (!token || !phoneId) return;
  try {
    await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: wamid }),
    });
  } catch { /* cosmetic — see comment above */ }
}

/** Downloads one inbound media attachment (a customer's photo/document/
 *  voice note) from Meta's Media API, for the admin module to show a real
 *  thumbnail/preview instead of just a "[Photo]" placeholder. Meta's media
 *  URLs require the SAME bearer token and expire in minutes, so this both
 *  resolves the URL and fetches the bytes in one call — callers store the
 *  result themselves (Supabase Storage, same private-bucket convention as
 *  identity-docs/claim photos elsewhere in this app), never Meta's own
 *  URL. Returns null on any failure (missing keys, expired id, network) —
 *  best-effort, the placeholder text still carries the event either way. */
export async function fetchWhatsAppMedia(mediaId: string): Promise<{ bytes: Buffer; contentType: string } | null> {
  const token = process.env.META_WHATSAPP_TOKEN;
  if (!token) return null;
  try {
    const meta = await fetch(`https://graph.facebook.com/v21.0/${mediaId}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!meta.ok) return null;
    const { url, mime_type } = (await meta.json()) as { url?: string; mime_type?: string };
    if (!url) return null;
    const file = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!file.ok) return null;
    return { bytes: Buffer.from(await file.arrayBuffer()), contentType: mime_type || "application/octet-stream" };
  } catch { return null; }
}

/** Fast2SMS's Meta-format WhatsApp API for an approved, non-OTP template —
 *  used only for entries in FAST2SMS_TEMPLATE_MAP above. Same endpoint/auth
 *  as sendWhatsAppOtpFast2SMS below, generalised to any template name +
 *  body variables (no button component — none of the mapped templates use
 *  one). Returns a result object, never throws, so drainPass can fall back
 *  to the free-text direct-Meta send on failure. */
async function sendWhatsAppTemplateFast2SMS(mobile: string, templateName: string, variables: string[]): Promise<{ success: boolean; error?: string; waId?: string }> {
  const apiKey = process.env.FAST2SMS_API_KEY, phoneNumberId = process.env.FAST2SMS_WHATSAPP_PHONE_NUMBER_ID;
  if (!apiKey || !phoneNumberId) return { success: false, error: "FAST2SMS_NOT_CONFIGURED" };
  const msisdn = mobile.replace(/\D/g, "").replace(/^(?!91)/, "91");
  // Same platform restriction as every other WhatsApp sender in this file
  // (Meta error #132018) — a template parameter value can't contain a
  // literal newline/carriage-return/tab.
  const sanitized = variables.map((v) => v.replace(/\r\n|\r|\n/g, " • ").replace(/\t/g, " ").replace(/ {5,}/g, "    "));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const r = await fetch(`https://www.fast2sms.com/dev/whatsapp/v26.0/${phoneNumberId}/messages`, {
      method: "POST", headers: { Authorization: apiKey, "Content-Type": "application/json" }, signal: controller.signal,
      body: JSON.stringify({
        messaging_product: "whatsapp", recipient_type: "individual", to: msisdn, type: "template",
        template: { name: templateName, language: { code: "en" }, components: [{ type: "body", parameters: sanitized.map((text) => ({ type: "text", text })) }] },
      }),
    });
    const data = await r.json().catch(() => ({})) as Record<string, unknown>;
    const errObj = data.error as { message?: string } | undefined;
    if (!r.ok || errObj) {
      console.error(`[Fast2SMS WhatsApp] FAILED | template: ${templateName} | status:`, r.status, "| error:", errObj?.message ?? JSON.stringify(data));
      return { success: false, error: errObj?.message ?? `HTTP_${r.status}` };
    }
    const messages = data.messages as Array<{ id?: string }> | undefined;
    return { success: true, waId: messages?.[0]?.id };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return { success: false, error: isAbort ? "TIMEOUT" : (err instanceof Error ? err.message : String(err)) };
  } finally {
    clearTimeout(timeout);
  }
}

/** Fast2SMS's Meta-format WhatsApp API, used ONLY for the `bagdrop_otp`
 *  authentication template. Same WABA/phone number as sendWhatsApp /
 *  sendWhatsAppOtp above (995935626929789) — Fast2SMS is Bagdrop's existing
 *  Business Solution Provider for that number (see the WhatsApp Manager
 *  template list), reached through a different endpoint/auth header than
 *  Meta's own Graph API. Per Fast2SMS's docs (reference/sendauthentication
 *  template) an authentication template needs the code in BOTH the body
 *  parameter and the copy-code button parameter. Returns a result object —
 *  never throws — so sendWhatsAppOtp below can fall back to the direct-Meta
 *  path on any failure without an unhandled rejection. Mobile numbers
 *  reaching this function are already Indian-only (src/lib/otp.ts's
 *  cleanMobile only accepts 10/11/12-digit Indian shapes), so Fast2SMS's
 *  India-only restriction on international numbers never applies here. */
async function sendWhatsAppOtpFast2SMS(mobile: string, code: string): Promise<{ success: boolean; error?: string; waId?: string }> {
  const apiKey = process.env.FAST2SMS_API_KEY, phoneNumberId = process.env.FAST2SMS_WHATSAPP_PHONE_NUMBER_ID;
  if (!apiKey || !phoneNumberId) return { success: false, error: "FAST2SMS_NOT_CONFIGURED" };
  const msisdn = mobile.replace(/\D/g, "").replace(/^(?!91)/, "91");
  const templateName = process.env.FAST2SMS_OTP_TEMPLATE_NAME || "bagdrop_otp";
  const language = process.env.FAST2SMS_OTP_LANGUAGE || "en";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const r = await fetch(`https://www.fast2sms.com/dev/whatsapp/v26.0/${phoneNumberId}/messages`, {
      method: "POST", headers: { Authorization: apiKey, "Content-Type": "application/json" }, signal: controller.signal,
      body: JSON.stringify({
        messaging_product: "whatsapp", recipient_type: "individual", to: msisdn, type: "template",
        template: {
          name: templateName, language: { code: language },
          components: [
            { type: "body", parameters: [{ type: "text", text: code }] },
            { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
          ],
        },
      }),
    });
    const data = await r.json().catch(() => ({})) as Record<string, unknown>;
    const errObj = data.error as { message?: string } | undefined;
    if (!r.ok || errObj) {
      console.error("[Fast2SMS WhatsApp OTP] FAILED | status:", r.status, "| error:", errObj?.message ?? JSON.stringify(data)); // never logs the code itself
      return { success: false, error: errObj?.message ?? `HTTP_${r.status}` };
    }
    const messages = data.messages as Array<{ id?: string }> | undefined;
    return { success: true, waId: messages?.[0]?.id };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return { success: false, error: isAbort ? "TIMEOUT" : (err instanceof Error ? err.message : String(err)) };
  } finally {
    clearTimeout(timeout);
  }
}

/** A free-form text message (what sendWhatsApp above sends) only reaches a
 *  number that messaged Bagdrop first within the last 24 hours — WhatsApp's
 *  Cloud API still answers 200 OK for one outside that window, then silently
 *  drops it, which is why a first-time guest's OTP looks "sent" here but
 *  never arrives. The fix is an approved Authentication-category template.
 *
 *  Provider order: Fast2SMS's `bagdrop_otp` template first (when
 *  FAST2SMS_API_KEY + FAST2SMS_WHATSAPP_PHONE_NUMBER_ID are set), falling
 *  back to the direct-Meta template send below on any EXPLICIT failure —
 *  never on a timeout, since the first provider may have already delivered
 *  it and a second send would reach the customer twice (same rule
 *  bagdrop-web's sendWhatsAppTemplate dispatcher uses). With neither
 *  provider configured this is a no-op, falling back to sendWhatsApp
 *  (free text) exactly as before this change. For the direct-Meta path:
 *  set WHATSAPP_OTP_TEMPLATE_LANG if the approved template isn't "en"
 *  (Meta's own language code for the approved bagdrop_otp template — not
 *  "en_US", which 404s with "Template name does not exist in the
 *  translation"), and WHATSAPP_OTP_TEMPLATE_HAS_BUTTON=1 if Meta's template
 *  wizard added its default "Copy code" quick-reply button (it adds a
 *  second, button-type component the request needs). */
export async function sendWhatsAppOtp(mobile: string, code: string, fallbackText: string): Promise<{ stub: boolean; link?: string; waId?: string }> {
  const fast2sms = await sendWhatsAppOtpFast2SMS(mobile, code);
  if (fast2sms.success) return { stub: false, waId: fast2sms.waId };
  if (fast2sms.error === "TIMEOUT") {
    // Unknown outcome — don't risk a duplicate OTP by trying a second
    // provider. Throw (not a fake "sent") so the caller's catch block
    // reports a real failure instead of claiming success.
    throw new Error("WA_OTP_FAST2SMS_TIMEOUT");
  }
  if (fast2sms.error !== "FAST2SMS_NOT_CONFIGURED") {
    console.warn(`[WhatsApp OTP] Fast2SMS failed (${fast2sms.error}) — falling back to direct Meta`);
  }

  const templateName = process.env.WHATSAPP_OTP_TEMPLATE_NAME;
  if (!templateName) return sendWhatsApp(mobile, fallbackText);
  const token = process.env.META_WHATSAPP_TOKEN, phoneId = process.env.WHATSAPP_PHONE_ID;
  const msisdn = mobile.replace(/\D/g, "").replace(/^(?!91)/, "91");
  if (!token || !phoneId) return { stub: true, link: `https://wa.me/${msisdn}?text=${encodeURIComponent(code)}` };
  const components: Record<string, unknown>[] = [{ type: "body", parameters: [{ type: "text", text: code }] }];
  if (process.env.WHATSAPP_OTP_TEMPLATE_HAS_BUTTON === "1") {
    components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] });
  }
  const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp", to: msisdn, type: "template",
      template: { name: templateName, language: { code: process.env.WHATSAPP_OTP_TEMPLATE_LANG || "en" }, components },
    }),
  });
  if (!r.ok) throw new Error(`WA_TEMPLATE_${r.status}:${(await r.text()).slice(0, 200)}`);
  return { stub: false, waId: await waMessageId(r) };
}

export async function sendEmail(email: string, subject: string, text: string, html?: string): Promise<{ stub: boolean; link?: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { stub: true, link: `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}` };
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM ?? "Bagdrop <updates@bagdrop.co>", to: [email], subject, text, ...(html ? { html } : {}) }),
  });
  if (!r.ok) throw new Error(`EMAIL_${r.status}:${(await r.text()).slice(0, 200)}`);
  return { stub: false };
}

/* ================= the sweep ================= */
/** Sweep passes read many bookings up front and write seconds later. Every
 *  write goes through here: the change is applied to a FRESH copy read just
 *  before saving, so a staff, finance or client update made meanwhile is
 *  never overwritten by a stale one. `change` returns null to skip. */
async function writeFresh(id: string, change: (fresh: Booking) => Booking | null): Promise<Booking | null> {
  return mutateBooking(serviceClient()!, id, change);
}

export interface SweepStats {
  leadsCreated: number; acksQueued: number; milestoneQueued: number; paidQueued: number;
  cadenceQueued: number; requoted: number; opsQueued: number; ctoFlagged: number; lrDrafts: number; invoices: number;
  sent: number; stubbed: number; failed: number; dead: number; agentQueued: number;
}

/** Pass A — lead auto-capture: every booking and inquiry that has no CRM
 *  record yet becomes one, with the customer's instant acknowledgement. */
async function capturePass(stats: SweepStats) {
  const sb = serviceClient()!;
  const [bk, inq, crm] = await Promise.all([
    sb.from("bookings").select("doc").order("created", { ascending: false }).limit(200),
    sb.from("inquiries").select("doc").order("created", { ascending: false }).limit(100),
    sb.from("crm").select("doc"),
  ]);
  const activity = (crm.data ?? []).map((r) => r.doc as CrmActivity);
  const seen = new Set(activity.map((a) => a.followKey).filter(Boolean));
  const newRows: { id: string; doc: CrmActivity; status: null; created: string }[] = [];
  const now = new Date().toISOString();

  for (const r of bk.data ?? []) {
    const b = r.doc as Booking;
    const fk = `autolead:${b.id}`;
    if (seen.has(fk)) continue;
    const paid = isPaid(b);
    const doc: CrmActivity = {
      id: `CRM-A-${b.id.slice(-8)}`, created: now, kind: paid ? "customer" : "lead",
      text: paid ? `Customer · ${b.traveller.name} (${b.from} → ${b.to}, ${inr(b.pay!.amount)})` : `Lead · ${b.traveller.name} (${b.from} → ${b.to})`,
      ...(paid ? {} : { stage: "new" as const, value: b.quote.total || 0 }),
      mobile: b.traveller.mobile, contact: b.traveller.mobile, refId: b.id, followKey: fk, source: b.source ?? "website",
    };
    newRows.push({ id: doc.id, doc, status: null, created: now });
    stats.leadsCreated++;
    if (looksLikeTestBooking(b)) continue; // QA traffic against prod — save the lead, skip the provider quota
    const inst = (b.admin as { instant?: { holdMinutes?: number; holdUntil?: string | null; expired?: boolean } }).instant;
    let link = gatewayLinkOf(b);
    /* the booking route couldn't make the link (Razorpay briefly unavailable)? try again now */
    if (inst && !inst.expired && !paid && !link && razorpayConfigured()) {
      const l = await ensurePaymentLink(sb, b.id, SITE).catch(() => null);
      if (l && !("error" in l)) link = l;
    }
    stats.acksQueued += inst && !inst.expired && !paid
      ? await notify("instant_ack", { name: b.traveller.name, mobile: b.traveller.mobile, email: b.traveller.email, title: b.traveller.title },
          { lane: `${b.from} → ${b.to}`, ref: b.id, amount: inr(b.quote.total), mins: String(inst.holdMinutes ?? 30), paylink: link?.url ?? "", dashboard: "/account" }, `ack:${b.id}`)
      : await notify("inquiry_ack", { name: b.traveller.name, mobile: b.traveller.mobile, email: b.traveller.email, title: b.traveller.title },
          { lane: `${b.from} → ${b.to}`, ref: b.id }, `ack:${b.id}`);
    stats.opsQueued += await opsNotify(
      `${inst ? "INSTANT " : "New "}${paid ? "booking" : inst ? "booking — auto-approved, awaiting payment" : "booking request"} · ${b.id}\n${b.traveller.name}${b.traveller.mobile ? ` · +${b.traveller.mobile}` : ""}\n${b.from} → ${b.to} · ${b.bags + b.oversize} pcs · pickup ${b.date || "date TBC"}\nVia ${b.source ?? "website"}${paid ? ` · Paid ${inr(b.pay!.amount)}` : " · Rate to confirm"}`,
      `New ${paid ? "booking" : "request"} · ${b.id} · ${b.from} → ${b.to}`,
      `ops:new:${b.id}`);
  }
  for (const r of inq.data ?? []) {
    const i = r.doc as Inquiry;
    const fk = `autolead:inq:${i.id}`;
    if (seen.has(fk)) continue;
    const doc: CrmActivity = {
      id: `CRM-A-INQ-${i.id.slice(-8)}`, created: now, kind: "lead", stage: "new",
      text: `Lead · ${i.contact.name} (${i.venue ?? i.venueCity ?? "inquiry"})`,
      value: (i.bags || 40) * 3000, mobile: i.contact.mobile, contact: i.contact.mobile,
      refId: i.id, followKey: fk, source: "inquiry",
    };
    newRows.push({ id: doc.id, doc, status: null, created: now });
    stats.leadsCreated++;
    stats.acksQueued += await notify("inquiry_ack",
      { name: i.contact.name, mobile: i.contact.mobile, email: i.contact.email },
      { lane: i.venueCity ?? "your event", ref: i.id }, `ack:${i.id}`);
    stats.opsQueued += await opsNotify(
      `New inquiry ${i.id} · ${i.contact.name} (${i.contact.role ?? "event"}) · ${i.bags ?? "?"} bags · ${i.families ?? "?"} families · ${i.venue ?? i.venueCity ?? ""} — needs a rate.`,
      `New inquiry · ${i.id}`,
      `ops:inq:${i.id}`);
  }
  if (newRows.length) {
    const { error } = await sb.from("crm").upsert(newRows, { onConflict: "id", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }
}

/** The Y2K wedding desk's return-trip summary for the confirmation message —
 *  bags ticked "ret" plus the family's own return date/window, same fields
 *  waText() in y2k-logic.ts already reads off .wedding.state. "Not booked
 *  yet" when no bag is marked for return (a valid, common state — many
 *  guests carry bags back themselves), so the approved WhatsApp template's
 *  fixed "Return: …" line always has a sensible value, never a blank. */
function y2kReturnSummary(b: Booking): string {
  const st = (b.wedding?.state ?? null) as { bags?: { ret?: boolean }[]; ret?: { date?: string; slot?: string } } | null;
  const bags = st?.bags?.filter((x) => x.ret).length ?? 0;
  if (!bags) return "Not booked yet";
  const when = [st?.ret?.date, st?.ret?.slot].filter(Boolean).join(", ");
  return `${bags} bag${bags > 1 ? "s" : ""}${when ? ` · ${when}` : ""}`;
}

/** Pass B — milestone + payment auto-updates: any completed milestone or
 *  captured payment that hasn't produced its message pair yet, does now. */
async function eventPass(stats: SweepStats) {
  const sb = serviceClient()!;
  const { data } = await sb.from("bookings").select("doc").order("created", { ascending: false }).limit(200);
  for (const r of data ?? []) {
    const b = r.doc as Booking;
    if (looksLikeTestBooking(b)) continue; // QA traffic against prod — never worth a WhatsApp/email send
    const to = { name: b.traveller.name, mobile: b.traveller.mobile, email: b.traveller.email, title: b.traveller.title };
    const d = { ref: b.id, lane: `${b.from} → ${b.to}`, from: b.from, to: b.to, date: b.date, slot: b.slot || "as planned", pieces: pcsLabel(b.bags, b.oversize, "bags"), amount: inr(b.pay?.amount ?? 0) };
    if (isPaid(b)) {
      stats.paidQueued += await notify("payment_received", to, d, `paid:${b.id}`);
      const paidSummary = `Payment verified · ${b.id}\n${b.traveller.name} · ${inr(b.pay!.amount)} via ${b.pay!.gateway}\n${b.from} → ${b.to}${!AADHAAR_REQUIRED || b.identity?.ok ? "" : "\nAadhaar pending — pickup locked"}`;
      const paidSubject = `Payment verified · ${inr(b.pay!.amount)} · ${b.id}`;
      stats.opsQueued += await opsNotify(paidSummary, paidSubject, `ops:paid:${b.id}`);
      // Founder request (2026-11-09): payment confirmations must always reach
      // the inquiry desk (info@/aditya@), same as a new booking — unlike the
      // single configurable ops-alert address above, which the team may point
      // elsewhere without silently losing this one.
      stats.opsQueued += await notifyInquiryDesk(paidSummary, paidSubject, `inqdesk:paid:${b.id}`);
    }
    /* hosted wedding family confirmed (from Shipments "Confirm booking" or an approval) → one confirmation */
    if (isHostBilled(b) && ["accepted", "assigned"].includes(b.status)) {
      stats.acksQueued += await notify("wedding_confirmed", to, { ...d, event: b.eventName || "the wedding", pickAddr: b.pickAddr || b.from, returnSummary: y2kReturnSummary(b), bagsCount: String(b.bags) }, `wedconf:${b.id}`);
    }
    /* paid but not yet Aadhaar-verified → one verification ask (pickup is
     * blocked server-side until identity.ok, so this closes the loop) */
    if (AADHAAR_REQUIRED && (isPaid(b) || (b.payer && b.status === "accepted")) && !b.identity?.ok && !["delivered", "cancelled", "rejected"].includes(b.status)) {
      stats.paidQueued += await notify("verify_identity", to, { ...d, link: `/verify/${b.id}` }, `idv:${b.id}`);
    }
    if (AADHAAR_REQUIRED && b.identity?.ok && isPaid(b)) {
      stats.paidQueued += await notify("identity_done", to, d, `idok:${b.id}`);
      stats.opsQueued += await opsNotify(
        `Identity verified · ${b.id} · ${b.traveller.name} · pickup released (${b.slot || "slot TBC"} on ${b.date || "date TBC"})`,
        `Identity verified · ${b.id}`,
        `ops:idok:${b.id}`);
    }
    const ms = opsOf(b).milestones ?? {};
    const track = !ms.pod && isTrackable(b) ? trackPath(b.id) : "";
    const pass = isTrackable(b) ? passPath(b.id) : "";
    /* the Move Pass goes out once the move is confirmed (approved + paid / billed) */
    if (pass && !ms.pod && ["accepted", "assigned", "picked_up", "in_transit"].includes(b.status)) {
      stats.milestoneQueued += await notify("move_pass", to, { ...d, pass, slot: b.slot || "" }, `pass:${b.id}`);
    }
    /* DRAFT (2026-12-01), OFF by default — Y2K-WED indemnity bond: generated
     * and sent once, automatically, the moment the Move Pass above is first
     * eligible to go out. Scoped strictly to eventCode === "Y2K-WED" (never
     * isHostBilled() alone, which matches ANY host-billed wedding) and
     * guarded by !b.y2kBond so it only ever fires once per booking. This is
     * the first write-back inside this otherwise pure-read sweep pass —
     * kept cheap by that same one-time guard; do not generalize this
     * pattern to every booking without reconsidering the cost. See
     * src/lib/phase.ts and the project plan before turning this on. */
    if (Y2K_BOND_WORKFLOW_ENABLED && b.eventCode === "Y2K-WED" && pass && !ms.pod
        && ["accepted", "assigned", "picked_up", "in_transit"].includes(b.status) && !b.y2kBond) {
      try {
        const updated = await mutateBooking(sb, b.id, (fresh) => (fresh.y2kBond ? null : ({
          ...fresh,
          y2kBond: { status: "pending", version: Y2K_BOND_VERSION, generatedAt: new Date().toISOString(), resendCount: 0 },
          events: [...fresh.events, { at: new Date().toISOString(), by: "admin", text: "Y2K-WED indemnity bond generated — signing link queued" }],
        })));
        if (updated) {
          /* Y2K_BOND_NOTIFY_ENABLED paused (2026-12-02) — bond keeps
           * generating for staff to track, but no email/WhatsApp reaches
           * the customer until the insurance wording is in and approved. */
          if (Y2K_BOND_NOTIFY_ENABLED) {
            stats.milestoneQueued += await notify("y2k_bond_sign", to, { ...d, event: b.eventName || "the wedding", bond: bondPath(b.id) }, `y2kbond:${b.id}`);
          }
          stats.opsQueued += await opsNotify(`Y2K-WED bond generated · ${b.id} · ${b.traveller.name}${Y2K_BOND_NOTIFY_ENABLED ? "" : " — customer notification paused (Y2K_BOND_NOTIFY_ENABLED is off)"}`, `Y2K bond generated · ${b.id}`, `ops:y2kbond:${b.id}`);
        }
      } catch (e) { console.error("Y2K-WED bond generation failed:", e instanceof Error ? e.message : e); }
    }
    const legs = opsOf(b).legs ?? {};
    const phone = (m?: string) => { const x = (m ?? "").replace(/\D/g, "").slice(-10); return x.length === 10 ? `+91 ${x.slice(0, 5)} ${x.slice(5)}` : ""; };
    const extra: Partial<Record<MilestoneKey, Record<string, string>>> = {
      assign: { captain: legs.pickup?.assignee ?? "our captain", captainPhone: phone(legs.pickup?.mobile) },
      picked: { collectedAt: istWhen(ms.picked?.at) },
      inscan: { hub: ms.inscan?.detail?.hub ?? "" },
      depart: { mode: ms.depart?.detail?.mode ?? "", eta: istWhen(ms.depart?.detail?.eta) },
      ofd: { eta: istWhen(ms.ofd?.detail?.eta) },
      pod: {
        receiver: b.pod?.receiver && b.pod.relation && b.pod.relation !== "Self" ? `${b.pod.receiver} (${b.pod.relation.toLowerCase()})` : b.pod?.receiver ?? "",
        deliveredAt: istWhen(ms.pod?.at),
      },
    };
    /* a step taken back and done again doesn't message twice: keys are per step */
    for (const m of MILESTONES) {
      const tpl = MILESTONE_TEMPLATE[m.key];
      if (tpl && ms[m.key] && (!NEW_MOMENTS.includes(m.key) || sincePhase1(ms[m.key]!.at))) {
        stats.milestoneQueued += await notify(tpl, to, { ...d, track, pass: m.key === "picked" ? pass : "", ...(extra[m.key] ?? {}) }, `ms:${b.id}:${m.key}`);
        stats.opsQueued += await opsNotify(
          `${b.id} · ${m.name} · ${b.from} → ${b.to} · ${b.traveller.name}`,
          `${m.name} · ${b.id}`,
          `ops:ms:${b.id}:${m.key}`);
      }
    }
    /* the delivery captain, once assigned (a new captain = a new message) */
    if (legs.lastmile?.assignee && sincePhase1(legs.lastmile.at) && !ms.pod && isTrackable(b)) {
      stats.milestoneQueued += await notify("ms_dcaptain", to, { ...d, track, captain: legs.lastmile.assignee, captainPhone: phone(legs.lastmile.mobile) }, `dcap:${b.id}:${legs.lastmile.assignee}:${legs.lastmile.mobile ?? ""}`);
    }
    /* the PICKUP CAPTAIN gets their own brief, with the address and the
     * customer's contact — separate from the customer's "a captain is
     * coming" message above (ms_assign), which never carries that detail.
     * A new captain (reassigned) gets a fresh brief; the same one doesn't
     * get messaged twice for the same assignment. */
    if (legs.pickup?.mobile && ms.assign && sincePhase1(ms.assign.at)) {
      stats.milestoneQueued += await notify("captain_pickup_brief",
        { name: legs.pickup.assignee || "Captain", mobile: legs.pickup.mobile },
        { lr: b.lr?.no ?? b.id, lane: d.lane, pieces: d.pieces, date: d.date, slot: d.slot, pickAddr: b.pickAddr, dropAddr: b.dropAddr, custName: b.traveller.name, custMobile: b.traveller.mobile },
        `capbrief:${b.id}:${legs.pickup.mobile}`);
    }
    /* problems raised by ops: one message each, while the move is open */
    if (isTrackable(b)) for (const e of opsOf(b).exceptions ?? []) {
      if (e.resolved || !sincePhase1(e.at)) continue;
      stats.milestoneQueued += await notify("ms_problem", to, { ...d, track, kind: e.kind, note: e.note, eta: istWhen(e.eta) }, `exc:${b.id}:${e.at}`);
    }
  }
}

/** Pass B2 — driver links: whoever is assigned to a leg (captain or
 *  vendor, with a mobile) gets their /d/ link once, so their phone can share
 *  GPS while the leg is open. A new assignee or number gets a fresh one. */
async function driverLinkPass(stats: SweepStats) {
  if (!DRIVER_APP_ENABLED) return; // phase 1: the team records every step in Operations
  const sb = serviceClient()!;
  const { data } = await sb.from("bookings").select("doc").in("status", ["accepted", "assigned", "picked_up", "in_transit"]);
  for (const r of data ?? []) {
    const b = r.doc as Booking;
    if (!isTrackable(b)) continue;
    const o = opsOf(b);
    for (const leg of ["pickup", "linehaul", "lastmile"] as TrackLeg[]) {
      const l = o.legs?.[leg];
      const digits = (l?.mobile ?? "").replace(/\D/g, "");
      if (!l?.assignee || digits.length < 10 || o.milestones?.[LEG_END[leg]]) continue;
      stats.opsQueued += await notify("driver_link", { name: l.assignee, mobile: l.mobile }, {
        ref: b.id, leg: LEG_NAME[leg], lane: `${b.from} → ${b.to}`, date: (b.pickupDate || b.date).slice(0, 10),
        slot: leg === "pickup" ? b.slot : "", pieces: pcsLabel(b.bags, b.oversize), link: driverPath(b.id, leg),
      }, `drv:${b.id}:${leg}:${digits.slice(-10)}`);
    }
  }
}

/** Pass B1 — B2B agent updates: for every booking an agent made, the agent
 *  gets one WhatsApp + email per step (received, confirmed, bond pending /
 *  signed, each milestone, cancelled) so they can keep their client posted
 *  without logging in. Idempotent keys (ag:<booking>:<step>), like the
 *  client's own messages. */
const AGENT_MS: Partial<Record<MilestoneKey, [string, (b: Booking) => string]>> = {
  assign: ["Captain assigned", (b) => `captain assigned — pickup on ${b.date || "the planned date"}, ${b.slot || "window as planned"}.`],
  picked: ["Picked up", (b) => `${pcsLabel(b.bags, b.oversize, "bags")} picked up and sealed with your client.`],
  inscan: ["At hub", (b) => `bags checked in at our ${b.from} hub, every piece scanned.`],
  depart: ["In transit", (b) => `bags departed ${b.from} for ${b.to}.`],
  arrive: ["Arrived", (b) => `bags arrived at ${b.to}; delivery is next.`],
  ofd: ["Out for delivery", (b) => `out for delivery in ${b.to}.`],
  pod: ["Delivered", (b) => `delivered — ${pcsLabel(b.bags, b.oversize, "bags")}, every tag scanned end to end.`],
};
async function agentPass(stats: SweepStats) {
  const sb = serviceClient()!;
  const [{ data }, agents] = await Promise.all([
    sb.from("bookings").select("doc").order("created", { ascending: false }).limit(200),
    loadAgents(),
  ]);
  if (!agents.length) return;
  const byId = new Map(agents.map((a) => [a.id, a]));
  for (const r of data ?? []) {
    const b = r.doc as Booking;
    const agent = byId.get((b.admin as { agentId?: string }).agentId ?? "");
    if (!agent || (!agent.mobile && !agent.email)) continue;
    const to = { name: agent.name || agent.company, mobile: agent.mobile, email: agent.email };
    const base = { ref: b.id, client: b.traveller.name, lane: `${b.from} → ${b.to}`, portal: "/partner" };
    const send = async (step: string, headline: string, update: string) => {
      stats.agentQueued += await notify("agent_update", to, { ...base, headline, update }, `ag:${b.id}:${step}`);
    };
    const closed = ["cancelled", "rejected"].includes(b.status);
    await send("received", "Booking received", `booking received for ${pcsLabel(b.bags, b.oversize, "bags")} on ${b.date || "date TBC"}. Bagdrop confirms it shortly.`);
    if (closed) { await send("closed", "Booking cancelled", `this booking was ${b.status}. Contact your Bagdrop account manager for details.`); continue; }
    if (["accepted", "assigned", "picked_up", "in_transit", "delivered"].includes(b.status)) await send("confirmed", "Booking confirmed", "confirmed by Bagdrop.");
    if (AADHAAR_REQUIRED && !b.identity?.ok && b.status !== "delivered") await send("bond", "Client to sign bond", `your client must sign the baggage declaration & bond before pickup — share this link with them: ${SITE}/verify/${b.id}`);
    if (AADHAAR_REQUIRED && b.identity?.ok) await send("bondok", "Bond signed", "your client has signed the bond — pickup is released.");
    const ms = opsOf(b).milestones ?? {};
    for (const m of MILESTONES) {
      const step = AGENT_MS[m.key];
      if (step && ms[m.key]) await send(`ms:${m.key}`, step[0], step[1](b));
    }
  }
}

/** After an online payment lands (checkout, payment link or webhook): tell
 *  ops, confirm a top-up to the customer, and kick the sweep so the receipt,
 *  5% GST invoice and bond request go out. A duplicate is flagged for refund. */
export async function announcePayment(b: Booking, p: { kind: "full" | "topup"; amount: number; paymentId: string; method?: string; duplicate: boolean; via: string }) {
  const to = { name: b.traveller.name, mobile: b.traveller.mobile, email: b.traveller.email, title: b.traveller.title };
  if (p.duplicate) {
    await opsNotify(`DUPLICATE ONLINE PAYMENT · ${b.id} · ${b.traveller.name} · ${inr(p.amount)} · Razorpay ${p.paymentId} — the booking was already paid. Refund this payment in the Razorpay dashboard.`, `Duplicate payment to refund · ${b.id}`, `rzpdup:${p.paymentId}`);
    return;
  }
  if (p.kind === "topup") await notify("topup_verified", to, { ref: b.id, amount: inr(p.amount) }, `topupok:${b.id}:${p.paymentId}`);
  await opsNotify(`PAID ONLINE · ${b.id} · ${b.traveller.name} · ${inr(p.amount)}${p.kind === "topup" ? " (extra bags)" : ""} · Razorpay ${p.paymentId}${p.method ? ` · ${p.method}` : ""} · via ${p.via} — auto-verified, no finance action needed.`, `Paid online · ${inr(p.amount)} · ${b.id}`, `rzp:${p.paymentId}`);
  kickSweep();
}

/** Pass B1b — payment-link safety net: an open link that Razorpay reports
 *  paid (customer closed the tab before the redirect, webhook not set up)
 *  is confirmed here from Razorpay's own records. */
async function paymentLinkPass(stats: SweepStats) {
  if (!razorpayConfigured()) return;
  const sb = serviceClient()!;
  const { data } = await sb.from("bookings").select("doc").order("created", { ascending: false }).limit(200);
  const open = (data ?? []).map((r) => r.doc as Booking).filter((b) => gatewayLinkOf(b)).slice(0, 30);
  for (const b of open) {
    const r = await confirmLinkPayment(sb, b.id, gatewayLinkOf(b)!.id, "payment link").catch(() => null);
    if (r?.status === "applied") {
      stats.paidQueued++;
      await announcePayment(r.booking, { kind: r.kind, amount: r.amount, paymentId: r.paymentId, method: r.method, duplicate: r.duplicate, via: "payment link (sweep)" });
    }
  }
}

/** Pass B1c — instant holds: an instant booking not paid within its hold
 *  goes back to the team for a normal approval (its link is cancelled), so
 *  an unpaid booking never keeps an instant place. */
/** The standard approval rule: a booking on a route with instant booking OFF
 *  (or outside its instant rule) waits in Shipments for someone with "Approve
 *  bookings". If it is still waiting after APPROVAL_REMIND_HOURS, the team
 *  gets one reminder for it. */
const APPROVAL_REMIND_HOURS = 2;
async function approvalReminderPass() {
  const sb = serviceClient()!;
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString(); // recent requests only — older ones are already on the Shipments list
  const { data } = await sb.from("bookings").select("doc").in("status", ["submitted", "revised"]).gte("created", since).limit(300);
  const cutoff = Date.now() - APPROVAL_REMIND_HOURS * 3_600_000;
  for (const r of data ?? []) {
    const b = r.doc as Booking;
    if (isPaid(b) || decisionOf(b).state !== "pending" || Date.parse(b.created) > cutoff) continue;
    if (!(await claimOnce(`approval-remind:${b.id}`))) continue;
    const hrs = Math.floor((Date.now() - Date.parse(b.created)) / 3_600_000);
    await opsNotify(`Waiting for approval ${hrs}h: ${b.id} · ${b.traveller.name} · ${b.from} → ${b.to} · ${b.bags + b.oversize} pcs · ${b.date || "date TBC"}. Decide it in BAGDROP OS → Shipments → Quotes & payments.`, `Booking waiting for approval · ${b.id}`, `ops:approval:${b.id}`).catch(() => 0);
  }
}

async function instantHoldPass(stats: SweepStats) {
  const sb = serviceClient()!;
  const { data } = await sb.from("bookings").select("doc").order("created", { ascending: false }).limit(300);
  const nowMs = Date.now();
  for (const r of data ?? []) {
    const b = r.doc as Booking;
    const i = (b.admin as { instant?: { holdUntil?: string | null; expired?: boolean } }).instant;
    if (!i?.holdUntil || i.expired || isPaid(b) || b.pay?.status === "submitted" || b.payer || Date.parse(i.holdUntil) > nowMs) continue;
    if (["cancelled", "rejected", "delivered"].includes(b.status)) continue;
    const now = new Date().toISOString();
    const saved = await mutateBooking(sb, b.id, (fresh) => {
      const fi = (fresh.admin as { instant?: { holdUntil?: string | null; expired?: boolean } }).instant;
      if (!fi || fi.expired || isPaid(fresh) || fresh.pay?.status === "submitted") return null;
      const admin = { ...(fresh.admin as Record<string, unknown>) };
      delete admin.rzpLink; /* cancelled at Razorpay below — must not be offered again */
      return {
        ...fresh, status: "submitted",
        admin: { ...admin, instant: { ...fi, expired: true, expiredAt: now }, decision: { state: "pending", at: now, note: "Instant hold lapsed unpaid — needs team approval" } },
        events: [...fresh.events, { at: now, by: "admin", text: "Instant hold lapsed unpaid — moved to team approval" }],
      };
    });
    if (!saved) continue;
    const link = gatewayLinkOf(b);
    if (link) await cancelPaymentLink(link.id);
    stats.opsQueued += await opsNotify(`Instant hold lapsed · ${b.id} · ${b.traveller.name} · ${b.from} → ${b.to} — not paid in time, now waiting for a decision in Shipments.`, `Instant hold lapsed · ${b.id}`, `ops:lapse:${b.id}`);
    await notify("instant_lapsed", { name: b.traveller.name, mobile: b.traveller.mobile, email: b.traveller.email, title: b.traveller.title }, { ref: b.id, lane: `${b.from} → ${b.to}`, dashboard: "/account" }, `lapse:${b.id}`);
  }
}

/** Pass B2 — the cadence engine: unpaid quotes get a nudge at 1 h, an
 *  expiry warning at the 20th hour, and ONE automatic fresh quote after
 *  expiry; rate-pending requests get follow-ups at day 1 and day 3. All
 *  idempotent — each touch has exactly one outbox key, ever. */
async function cadencePass(stats: SweepStats) {
  const sb = serviceClient()!;
  const { requoteBooking } = await import("./quoteFactory");
  const { data } = await sb.from("bookings").select("doc").eq("status", "quoted").limit(300);
  const now = Date.now();
  for (const r of data ?? []) {
    const b = r.doc as Booking;
    /* skip only once money is verified OR the customer already sent proof */
    if (isPaid(b) || b.pay?.status === "submitted") continue;
    const to = { name: b.traveller.name, mobile: b.traveller.mobile, email: b.traveller.email, title: b.traveller.title };
    const ageH = (now - new Date(b.created).getTime()) / 3600_000;
    const d = { ref: b.id, lane: `${b.from} → ${b.to}`, amount: inr(b.quote.total), link: `/q/${b.id}` };

    if (b.quote.breakdown.ror) {
      if (ageH >= 24) stats.cadenceQueued += await notify("follow_up", to, d, `fu1:${b.id}`);
      if (ageH >= 72) stats.cadenceQueued += await notify("follow_up", to, d, `fu3:${b.id}`);
      continue;
    }
    const validMs = b.quote.validUntil ? new Date(b.quote.validUntil).getTime() : 0;
    if (validMs > now) {
      if (ageH >= 1) stats.cadenceQueued += await notify("quote_nudge", to, d, `n1:${b.id}`);
      if (validMs - now <= 4 * 3600_000) stats.cadenceQueued += await notify("quote_expiring", to, d, `n20:${b.id}`);
    } else if (validMs > 0 && ageH < 24 * 14) {
      // expired, unpaid, not ancient → one automatic fresh quote
      const probe = await insertRows([{ kind: "note", key: `rq:${b.id}`, status: "done", attempts: 0, createdAt: new Date().toISOString() }]);
      if (probe > 0) {
        const rq = await requoteBooking(b);
        const added = rq ? rq.doc.events.slice(b.events.length) : [];
        const saved = rq && await writeFresh(b.id, (f) =>
          isPaid(f) || f.pay?.status === "submitted" || f.quote.qid !== b.quote.qid ? null
            : { ...f, quote: rq.doc.quote, status: rq.doc.status, events: [...f.events, ...added] });
        if (rq && saved) {
          stats.requoted++;
          stats.cadenceQueued += await notify("quote_ready", to, { ...d, amount: inr(rq.doc.quote.total), link: `/q/${rq.doc.id}` }, `rqs:${b.id}`);
        }
      }
    }
  }
}

/** Pass B3 — the CHIEF TRACKING OFFICER: the Inspector's 9 SOPs run inside
 *  every sweep (cron + after every server write), 24×7, no dashboard needed.
 *  Every RED flag (SLA breached) is auto-dispatched once — WhatsApp + email
 *  to the responsible department AND the ops alert contact — and stamped on
 *  the booking's event log so the Inspector shows it as flagged and nobody
 *  double-chases. Amber (at-risk) flags stay on the dashboard for humans. */
async function ctoPass(stats: SweepStats) {
  const sb = serviceClient()!;
  const { data } = await sb.from("bookings").select("doc").order("created", { ascending: false }).limit(400);
  const bookings = (data ?? []).map((r) => r.doc as Booking);
  const flags = inspect(bookings).filter((f) => f.severity === "red");
  if (!flags.length) return;
  const depts = await loadDepartments();

  for (const f of flags) {
    const b = bookings.find((x) => x.id === f.bookingId)!;
    /* already flagged (by CTO or a human)? the event log is the ledger */
    if (b.events.some((e) => e.text.replace(/^\u2691 /, "").startsWith(`Flagged ${f.rule}`))) continue;

    const dept = depts.find((d) => d.key === f.dept);
    const text = `CTO auto-flag · ${f.bookingId} · ${f.title} (${f.ageH.toFixed(0)}h off plan)\n${f.detail}\nSOP: ${f.sop}\nLane: ${f.lane} · ${f.date} ${f.slot} · client ${f.client.name} ${f.client.mobile}${f.captain ? ` · captain ${f.captain}` : ""}${f.vendorMobile ? ` · vendor ${f.vendorMobile}` : ""}\nAct now and update the Tracking Inspector.`;
    const subject = `CTO auto-flag · ${f.title} · ${f.bookingId}`;

    let queued = 0;
    if (dept?.mobile || dept?.email) {
      queued += await notify("ops_alert", { name: dept!.name, mobile: dept!.mobile, email: dept!.email }, { text, subject }, `cto:${f.bookingId}:${f.rule}:dept`);
    }
    queued += await opsNotify(text, subject, `cto:${f.bookingId}:${f.rule}:ops`);
    stats.ctoFlagged++;
    stats.opsQueued += queued;

    const flag = {
      at: new Date().toISOString(), by: "admin" as const,
      text: `Flagged ${f.rule} → ${dept?.name ?? "ops contact"} · auto · Chief Tracking Officer · ${f.title} (${f.ageH.toFixed(0)}h off plan)`,
    };
    const next = await writeFresh(b.id, (fr) => ({ ...fr, events: [...fr.events, flag] }));
    if (next) b.events = next.events; // keep the in-memory copy consistent for this pass
  }
}

/** Pass B4 — AUTO LR DRAFTS: on the dispatch/pickup day (any sweep after
 *  00:01), every confirmed booking that still has no LR gets its LR
 *  auto-prepared — all fields pre-filled from the booking — and parked as a
 *  DRAFT awaiting the team's one-click approval on the LR page. The team is
 *  alerted; nothing is issued without approval. */
async function lrDraftPass(stats: SweepStats) {
  const sb = serviceClient()!;
  const today = new Date().toLocaleDateString("en-CA"); // local YYYY-MM-DD
  const { data } = await sb.from("bookings").select("doc").in("status", ["accepted", "assigned"]).limit(300);
  for (const r of data ?? []) {
    const b = r.doc as Booking;
    if (b.lr) continue;                                          // LR already made manually
    if (!isPaid(b) && !b.payer) continue;                        // approved but payment not verified yet
    if ((b.admin as { lrDraft?: unknown }).lrDraft) continue;    // draft already prepared
    if (!b.date || b.date > today) continue;                     // dispatch day not reached
    const pieces = b.bags + b.oversize;
    const tags = ((b.admin as { ops?: { tags?: string[] } }).ops?.tags ?? []).join(", ");
    const details = {
      consignor: COMPANY.name, consignorMobile: COMPANY.phone, consignorGstin: COMPANY.gstin,
      consignee: b.traveller.name, consigneeMobile: b.traveller.mobile,
      billedTo: b.traveller.name,
      fromAddr: b.pickAddr || b.from, toAddr: b.dropAddr || b.to,
      mode: b.mode, pieces, content: "HOUSEHOLD BAGGAGE", weightKg: pieces * 25,
      tiTag: tags || undefined,
      declaredValue: b.quote.total || undefined,
      invoiceRef: b.quote.qid ?? undefined,
      charges: { freight: Math.round((b.quote.total || 0) / 1.05) },
      insured: "No" as const,
      gstPayableBy: "Consignor",
      paymentTerms: b.pay?.status === "captured" ? "Paid" : "To Pay",
      lrType: "At Branch", deliveryAt: "Door Dly",
      note: b.note || undefined,
    };
    const now = new Date().toISOString();
    const next = await writeFresh(b.id, (f) => f.lr || (f.admin as { lrDraft?: unknown }).lrDraft || !(isPaid(f) || f.payer) ? null : {
      ...f,
      admin: { ...f.admin, lrDraft: { at: now, auto: true, details } },
      events: [...f.events, { at: now, by: "admin", text: "LR draft auto-prepared (dispatch day, after 00:01) · awaiting team approval on the LR page" }],
    });
    if (next) stats.lrDrafts++;
    stats.opsQueued += await opsNotify(
      `LR ready for approval · ${b.id} · ${b.traveller.name} · ${b.from} → ${b.to} · ${pieces} pcs · dispatch ${b.date} — auto-drafted, approve it on the LR page.`,
      `LR awaiting approval · ${b.id}`,
      `lrdraft:${b.id}`);
  }
}

/** Pass B5 — AUTO INVOICE: the moment a payment is captured, the tax
 *  invoice exists. Any paid booking without an INV document gets one with a
 *  race-safe number (next_doc_no), stamped on the event log — the customer
 *  message pair already promises "your tax invoice follows". Also sweeps
 *  credit notes past their expiry date to status "expired". */
async function invoicePass(stats: SweepStats) {
  const sb = serviceClient()!;
  const { data } = await sb.from("bookings").select("doc").order("created", { ascending: false }).limit(300);
  for (const r of data ?? []) {
    const b = r.doc as Booking;
    if (b.pay?.status !== "captured" || !b.pay.amount) continue;
    if ((b.docs ?? []).some((d) => d.type === "INV")) continue;
    const { data: no, error } = await sb.rpc("next_doc_no", { p_type: "INV", p_fy: (await import("./docs")).financialYear() });
    if (error) continue; // next sweep retries
    const now = new Date().toISOString();
    const next = await writeFresh(b.id, (f) => !isPaid(f) || (f.docs ?? []).some((d) => d.type === "INV") ? null : {
      ...f,
      docs: [...(f.docs ?? []), { type: "INV", no: String(no), at: now, amount: f.pay!.amount }],
      events: [...f.events, { at: now, by: "admin", text: `Tax invoice ${no} auto-issued on payment · ${inr(f.pay!.amount)} (GST 5% GTA, SAC 9965)` }],
    });
    if (next) stats.invoices++;
  }
  /* credit notes: active → expired once past their expiry date */
  const { data: cnRow } = await sb.from("settings").select("doc").eq("id", "creditnotes").maybeSingle();
  const notes = ((cnRow?.doc as { notes?: { id: string; status: string; expiresAt?: string }[] })?.notes ?? []);
  const today = istToday();
  let changed = false;
  for (const n of notes) {
    if (n.status === "active" && n.expiresAt && n.expiresAt < today) { n.status = "expired"; changed = true; }
  }
  if (changed) await sb.from("settings").upsert({ id: "creditnotes", doc: { notes }, status: null, created: new Date().toISOString() });
}

/** send.wa dispatch for drainPass: an outbox row carrying `templateVars`
 *  (set by notify() only for FAST2SMS_TEMPLATE_MAP entries) tries the real
 *  approved template via Fast2SMS first — same explicit-failure-only
 *  fallback rule as sendWhatsAppOtp above (never retry on timeout, to
 *  avoid a duplicate message). Everything else keeps going straight to the
 *  existing free-text direct-Meta send, unchanged. */
async function sendCustomerWhatsApp(doc: OutboxDoc): Promise<{ stub: boolean; link?: string; waId?: string }> {
  if (doc.template && doc.templateVars) {
    const mapped = FAST2SMS_TEMPLATE_MAP[doc.template];
    if (mapped) {
      const fast2sms = await sendWhatsAppTemplateFast2SMS(doc.to!, mapped.name, doc.templateVars);
      if (fast2sms.success) return { stub: false, waId: fast2sms.waId };
      if (fast2sms.error === "TIMEOUT") throw new Error("WA_FAST2SMS_TIMEOUT");
      if (fast2sms.error !== "FAST2SMS_NOT_CONFIGURED") {
        console.warn(`[WhatsApp] Fast2SMS failed for template ${mapped.name} (${fast2sms.error}) — falling back to free-text direct-Meta`);
      }
    }
  }
  return sendWhatsApp(doc.to!, doc.text!);
}

/** Pass C — drain: deliver queued sends through the providers. */
async function drainPass(stats: SweepStats, limit = 40) {
  const sb = serviceClient()!;
  /* a send that crashed mid-way (claimed > 10 minutes ago) goes back in the queue */
  const { data: stuck } = await sb.from("outbox").select("id, doc").eq("status", "sending").limit(100);
  for (const r of stuck ?? []) {
    const d = r.doc as OutboxDoc & { claimedAt?: string };
    if (!d.claimedAt || Date.parse(d.claimedAt) < Date.now() - 10 * 60_000) await sb.from("outbox").update({ status: "queued", doc: { ...d, status: "queued" } }).eq("id", r.id).eq("status", "sending");
  }
  const { data } = await sb.from("outbox").select("id, doc").eq("status", "queued").order("created").limit(limit);
  for (const row of data ?? []) {
    const doc = row.doc as OutboxDoc;
    /* claim it first: only the runner that flips queued → sending sends it, so a cron run and a kick never double-send */
    const { data: claimed } = await sb.from("outbox").update({ status: "sending", doc: { ...doc, status: "sending", claimedAt: new Date().toISOString() } }).eq("id", row.id).eq("status", "queued").select("id");
    if (!claimed?.length) continue;
    try {
      const res = doc.kind === "send.wa"
        ? await sendCustomerWhatsApp(doc)
        : doc.kind === "send.email"
          ? await sendEmail(doc.to!, doc.subject ?? "Bagdrop update", doc.text!, doc.html)
          : { stub: true as const };
      const waId = "waId" in res ? (res.waId as string | undefined) : undefined;
      const done: OutboxDoc = { ...doc, status: "done", stub: res.stub, link: res.link, waId, doneAt: new Date().toISOString() };
      await sb.from("outbox").upsert({ id: row.id, doc: done, status: "done", created: doc.createdAt });
      /* lets the delivery-status webhook (src/app/api/hooks/whatsapp) find this
       * row again later by wamid — it only ever gets the wamid, never our key */
      if (waId) await sb.from("settings").upsert({ id: `wa:${waId}`, doc: { outboxId: row.id }, status: null, created: new Date().toISOString() });
      if (res.stub) stats.stubbed++; else stats.sent++;
    } catch (e) {
      const attempts = (doc.attempts ?? 0) + 1;
      const dead = attempts >= MAX_ATTEMPTS;
      const upd: OutboxDoc = { ...doc, attempts, lastError: e instanceof Error ? e.message : String(e), status: dead ? "dead" : "queued" };
      await sb.from("outbox").upsert({ id: row.id, doc: upd, status: upd.status, created: doc.createdAt });
      if (dead) stats.dead++; else stats.failed++;
    }
  }
}

/** Pass B0 — PHASE 1: payment accepted starts the operation. Every
 *  confirmed booking whose payment is settled (verified by finance, partner
 *  wallet/credit, or host-billed) gets its LR issued automatically, which
 *  ticks "LR issued" in Operations — the booking then waits there as
 *  "To assign pickup". LRs issued earlier on the LR page get the step too. */
async function autoLrPass(stats: SweepStats) {
  const sb = serviceClient()!;
  const { data } = await sb.from("bookings").select("doc").in("status", LR_CONFIRMED).limit(400);
  for (const r of data ?? []) {
    const b = r.doc as Booking;
    if (!(isPaid(b) || b.payer)) continue;
    if (b.lr) {
      if (!opsOf(b).milestones?.lr) await writeFresh(b.id, (f) => (f.lr && !opsOf(f).milestones?.lr ? withLrMilestone(f, "LR desk") : null));
      continue;
    }
    const built = await buildLr(sb, b, { by: "automation", auto: true });
    if (!built.ok) continue;
    const n = built.booking;
    const saved = await writeFresh(b.id, (f) => f.lr || !(isPaid(f) || f.payer) || !LR_CONFIRMED.includes(f.status) ? null : withLrMilestone({
      ...f, lr: n.lr, docs: [...(f.docs ?? []), ...(n.docs ?? []).slice((b.docs ?? []).length)],
      admin: { ...Object.fromEntries(Object.entries(f.admin).filter(([k]) => k !== "lrDraft")), trip: (n.admin as { trip?: string }).trip, ...((n.admin as { lrDetails?: unknown }).lrDetails ? { lrDetails: (n.admin as { lrDetails?: unknown }).lrDetails } : {}) },
      events: [...f.events, n.events[n.events.length - 1]],
    }, "automation"));
    if (saved) {
      stats.lrDrafts++;
      stats.opsQueued += await opsNotify(`LR ${saved.lr!.no} issued · ${b.id} · ${b.traveller.name} · ${b.from} → ${b.to} · payment accepted — assign the pickup captain in Operations.`,
        `To assign pickup · ${b.id}`, `ops:autolr:${b.id}`);
    }
  }
}

/** Pass B6 — COMPLIANCE: a paid booking whose bond is still unsigned on the
 *  day before (or the day of) pickup is an issue — the client gets a
 *  reminder and the BAGDROP OS compliance desk an alert, once per day. */
async function compliancePass(stats: SweepStats) {
  const sb = serviceClient()!;
  const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const today = ist(new Date()), tomorrow = ist(new Date(Date.now() + 86400000));
  const { data } = await sb.from("bookings").select("doc").in("status", ["accepted", "assigned", "submitted", "revised"]).limit(300);
  for (const r of data ?? []) {
    const b = r.doc as Booking;
    if (!AADHAAR_REQUIRED || !(isPaid(b) || b.payer) || b.identity?.ok || !b.date || b.date > tomorrow || b.date < today) continue;
    const to = { name: b.traveller.name, mobile: b.traveller.mobile, email: b.traveller.email, title: b.traveller.title };
    const d = { ref: b.id, lane: `${b.from} → ${b.to}`, date: b.date, link: `/verify/${b.id}` };
    stats.paidQueued += await notify("kyc_due", to, d, `kycdue:${b.id}:${today}`);
    const why = (b.admin as { aadhaarLocked?: boolean }).aadhaarLocked ? "Aadhaar locked" : b.kyc?.status === "docs_submitted" ? "documents waiting for OUR review" : b.kyc?.status === "docs_rejected" ? "documents rejected, client to re-upload" : "bond not signed";
    stats.opsQueued += await opsNotify(`PICKUP AT RISK · ${b.id} · ${b.traveller.name} · pickup ${b.date === today ? "TODAY" : "tomorrow"} · ${why} — Identity & compliance.`,
      `Pickup at risk · ${b.id}`, `ops:kycdue:${b.id}:${today}`);
  }
}

/** The full sweep — idempotent, safe to run as often as you like. */
/** Pass G — Razorpay reconciliation once a day (last 7 days); one ops alert a day while problems are open. */
async function gatewayReconPass(stats: SweepStats) {
  const sb = serviceClient()!;
  const day = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const doc = await loadRecon(sb);
  if (doc.last?.source === "api" && Date.now() - Date.parse(doc.last.runAt) < 20 * 3600_000) return;
  if (!(await claimOnce(`gwrecon:${day}`))) return; // one run a day, even with sweeps running side by side
  const r = await dailyRecon(sb);
  if (!r) return;
  const { resolved } = await loadRecon(sb);
  const open = r.issues.filter((i) => i.severity === "high" && !resolved[i.key]);
  if (open.length) {
    stats.opsQueued += await opsNotify(`Gateway reconciliation · ${open.length} problem${open.length === 1 ? "" : "s"} to check in Finance → Gateway: ${open.slice(0, 3).map((i) => i.text).join(" | ")}`, `Razorpay reconciliation · ${open.length} to check`, `ops:gwrecon:${day}`);
  }
}

export async function runSweep(): Promise<SweepStats> {
  const stats: SweepStats = { leadsCreated: 0, acksQueued: 0, milestoneQueued: 0, paidQueued: 0, cadenceQueued: 0, requoted: 0, opsQueued: 0, ctoFlagged: 0, lrDrafts: 0, invoices: 0, sent: 0, stubbed: 0, failed: 0, dead: 0, agentQueued: 0 };
  if (!serviceClient()) throw new Error("SUPABASE_NOT_CONFIGURED");
  await promoteDue(serviceClient()!).catch(() => "none"); // a scheduled price change whose time has come
  await gatewayReconPass(stats).catch(() => undefined);
  await capturePass(stats);
  await autoLrPass(stats);
  await eventPass(stats);
  await agentPass(stats);
  await driverLinkPass(stats);
  await paymentLinkPass(stats);
  await instantHoldPass(stats);
  await approvalReminderPass().catch(() => undefined);
  /* OTP guess and failed-sign-in counters only matter for their window */
  await serviceClient()!.from("settings").delete().eq("status", "otpfail").lt("created", new Date(Date.now() - 86_400_000).toISOString()).then(() => undefined, () => undefined);
  await cadencePass(stats);
  await ctoPass(stats);
  await lrDraftPass(stats);
  await compliancePass(stats);
  await invoicePass(stats);
  /* SITA Bag Journey: custody entries of T2 POC bookings (src/lib/bagJourney.ts) */
  await bagJourneyPass(serviceClient()!).catch(() => undefined);
  await drainPass(stats);
  return stats;
}

/** Fire-and-forget kick so automation feels instant after admin actions;
 *  the cron sweep remains the guarantee. */
export function kickSweep() {
  const run = () => runSweep().then(() => undefined, () => undefined); // the scheduled sweep retries everything
  /* after(): on Vercel the sweep keeps running once the response is sent
   * (waitUntil) instead of being frozen; outside a request it just runs */
  try { after(run); } catch { void run(); }
}
