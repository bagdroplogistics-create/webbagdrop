/** The Centralised Booking Workflow's own pure derivation — a richer
 *  sibling to src/lib/journey.ts#journeyOf(), never a second source of
 *  truth. Reads only fields that already exist on Booking (status, pay,
 *  payer, admin.decision, docs, y2kBond, indemnity, admin.ops) — never
 *  writes, never stores a stage of its own. See the project plan
 *  (Centralised Booking Workflow) for the full design and what each
 *  stage's absence means when a feature flag is off. */
import { opsOf } from "./opsModel";
import { isPaid } from "./payState";
import { AADHAAR_REQUIRED, Y2K_BOND_WORKFLOW_ENABLED } from "./phase";
import { STAGE_LABEL, TRACK_STAGES, trackOf, type StageKey, type Track } from "./workflowTracks";
import type { Booking } from "./types";

export interface StageState { key: StageKey; label: string; status: "done" | "active" | "pending" | "skipped"; note?: string }

/** `op`, when present, is a real inline action BookingWorkflow.tsx can run
 *  on the spot — the exact same API route the owning module already uses
 *  (decision/payments/y2k-bond/finance-doc), never a reimplementation.
 *  `tab` is always included too, as the fallback "open the real module"
 *  link for anything the op can't cover (e.g. an inquiry needing a fresh
 *  price). Field-operation stages (pickup/trip/delivery) have no `op` at
 *  all — they genuinely need Operations' captain/vehicle pickers and
 *  scan/photo/OTP evidence, which a one-click button can't honestly
 *  replace. */
export type ActionOp = "approve" | "reject_decision" | "unapprove" | "cancel_booking" | "verify_payment" | "reject_payment"
  | "generate_bond" | "send_bond" | "resend_bond" | "verify_bond" | "reject_bond" | "issue_invoice";

/** An approval made by mistake, undone — only while it's still safe: no
 *  money captured and no LR/invoice issued yet. Mirrors JourneyPanel.tsx's
 *  canUnapprove() exactly (same guard, same "decision: unapprove" route),
 *  so this button and that one are never out of sync. */
const canUnapprove = (b: Booking): boolean =>
  b.status === "accepted" && !isPaid(b) && !b.pay && !(b.docs ?? []).some((d) => d.type === "LR" || d.type === "INV");
export interface WorkflowAction { label: string; tab: string; op?: ActionOp; needsNote?: boolean; minNoteLength?: number; kind: "primary" | "secondary" }
export interface Workflow { track: Track; stages: StageState[]; activeStageKey: StageKey | null; waitingOn?: string; actions: WorkflowAction[] }

const CONFIRMED_STATUSES = ["accepted", "assigned", "picked_up", "in_transit", "delivered"];
const confirmed = (b: Booking) => CONFIRMED_STATUSES.includes(b.status);

/** Done/skip condition for every stage, shared across tracks where the
 *  underlying signal is the same (pickup/trip/delivery/invoice). */
function doneOf(key: StageKey, b: Booking): { done: boolean; skip?: string } {
  const ms = opsOf(b).milestones ?? {};
  const docs = b.docs ?? [];
  switch (key) {
    case "new_inquiry": return { done: true };
    case "quote_created": return { done: docs.some((d) => d.type === "PI") };
    case "quote_sent": return { done: confirmed(b) }; // bundled with approval today — see plan Phase 4
    case "booking_confirmed": return { done: confirmed(b) };
    case "payment_requested": return { done: confirmed(b) }; // payment link created at approval — see plan Phase 4
    case "payment_received": return { done: isPaid(b) };
    case "internal_quote_recorded": return { done: docs.some((d) => d.type === "MF") };
    case "indemnity_bond_sent":
      if (!AADHAAR_REQUIRED) return { done: false, skip: "Aadhaar/indemnity bond flag is OFF (src/lib/phase.ts) — payment alone starts the operation today." };
      return { done: isPaid(b) };
    case "indemnity_bond_signed":
      if (!AADHAAR_REQUIRED) return { done: false, skip: "Aadhaar/indemnity bond flag is OFF (src/lib/phase.ts)." };
      return { done: !!b.indemnity?.textHash };
    case "y2k_bond_sent":
      if (!Y2K_BOND_WORKFLOW_ENABLED && !b.y2kBond) return { done: false, skip: "Y2K bond auto-workflow is OFF (src/lib/phase.ts) — staff can still generate one by hand in the Y2K Bond Desk." };
      return { done: !!b.y2kBond && b.y2kBond.status !== "pending" };
    case "y2k_bond_signed":
      if (!Y2K_BOND_WORKFLOW_ENABLED && !b.y2kBond) return { done: false, skip: "Y2K bond auto-workflow is OFF (src/lib/phase.ts)." };
      // signed isn't enough on its own — staff must verify it (Y2K Bond Desk) before it counts as done here
      return { done: b.y2kBond?.status === "signed" && !!b.y2kBond.verifiedAt };
    case "pickup_scheduled": return { done: !!ms.assign };
    case "pickup_completed": return { done: !!ms.picked };
    case "trip_assigned": return { done: !!opsOf(b).legs?.linehaul };
    case "out_for_delivery": return { done: !!ms.ofd };
    case "delivery_completed": return { done: !!ms.pod || b.status === "delivered" };
    case "invoice_generated": return { done: docs.some((d) => d.type === "INV") };
    case "booking_completed": return { done: b.status === "delivered" || !!ms.pod };
  }
}

export function workflowOf(b: Booking): Workflow {
  const track = trackOf(b);
  const closed = b.status === "cancelled" || b.status === "rejected";
  const keys = TRACK_STAGES[track];

  // Pass 1: each stage's own done/skip signal, independent of the others.
  const raw = keys.map((key) => {
    if (closed) return { key, status: "skipped" as const, note: b.status === "cancelled" ? "Booking cancelled." : "Booking declined." };
    const { done, skip } = doneOf(key, b);
    if (skip) return { key, status: "skipped" as const, note: skip };
    return { key, status: (done ? "done" : "not_done") as "done" | "not_done" };
  });

  // Pass 2: back-fill. A booking can't be paid without having been quoted
  // and confirmed first, even on an older/edge-case booking whose specific
  // "quote created" signal (a PI doc) never got written. If any LATER stage
  // is done, every earlier non-skipped stage must be too — otherwise a
  // booking that has clearly moved on would show a stale action (e.g.
  // "Approve" on an already-paid, already-invoiced booking).
  let anyDoneAfter = false;
  for (let i = raw.length - 1; i >= 0; i--) {
    if (raw[i].status === "done") { anyDoneAfter = true; continue; }
    if (raw[i].status === "not_done" && anyDoneAfter) raw[i] = { key: raw[i].key, status: "done" };
  }

  // Pass 3: the first still-not-done stage is active; the rest are pending.
  let activeStageKey: StageKey | null = null;
  const stages: StageState[] = raw.map((r) => {
    if (r.status === "done") return { key: r.key, label: STAGE_LABEL[r.key], status: "done" as const };
    if (r.status === "skipped") return { key: r.key, label: STAGE_LABEL[r.key], status: "skipped" as const, note: r.note };
    if (!activeStageKey) { activeStageKey = r.key; return { key: r.key, label: STAGE_LABEL[r.key], status: "active" as const }; }
    return { key: r.key, label: STAGE_LABEL[r.key], status: "pending" as const };
  });

  const actions: WorkflowAction[] = [];
  let waitingOn: string | undefined;
  if (!closed) {
    switch (activeStageKey as StageKey | null) {
      case "quote_created":
      case "quote_sent":
      case "booking_confirmed":
        actions.push({ label: "Approve", tab: "ship", op: "approve", kind: "primary" });
        actions.push({ label: "Reject", tab: "ship", op: "reject_decision", needsNote: true, kind: "secondary" });
        // "quote" is an internal sub-tab of Shipments, not its own nav entry
        // (AdminShell resets any tab outside the visible nav list) — "ship"
        // is the real, reachable module, for anything needing a fresh price.
        actions.push({ label: "Open in Shipments · quotes & payments", tab: "ship", kind: "secondary" });
        break;
      case "payment_requested":
      case "payment_received":
        if (b.pay?.status === "submitted") {
          actions.push({ label: "Verify payment", tab: "fin", op: "verify_payment", kind: "primary" });
          actions.push({ label: "Reject payment", tab: "fin", op: "reject_payment", needsNote: true, kind: "secondary" });
        } else waitingOn = "the client's payment";
        break;
      case "indemnity_bond_sent":
        actions.push({ label: "Open Identity & compliance", tab: "id", kind: "primary" });
        break;
      case "indemnity_bond_signed":
        waitingOn = "the client signing the indemnity bond";
        actions.push({ label: "Open Identity & compliance", tab: "id", kind: "secondary" });
        break;
      case "y2k_bond_sent":
        if (!b.y2kBond) actions.push({ label: "Generate the Y2K bond", tab: "y2kb", op: "generate_bond", kind: "primary" });
        else actions.push({ label: "Send the Y2K indemnity bond", tab: "y2kb", op: "send_bond", kind: "primary" });
        break;
      case "y2k_bond_signed":
        if (b.y2kBond?.status === "signed") {
          actions.push({ label: "Verify — ready for pickup", tab: "y2kb", op: "verify_bond", kind: "primary" });
          actions.push({ label: "Reject — ask to sign again", tab: "y2kb", op: "reject_bond", needsNote: true, kind: "secondary" });
        } else if (b.y2kBond?.status === "rejected") {
          actions.push({ label: "Re-send the Y2K indemnity bond", tab: "y2kb", op: "resend_bond", kind: "primary" });
        } else {
          waitingOn = "the family signing the indemnity bond";
          actions.push({ label: "Re-send the signing link", tab: "y2kb", op: "resend_bond", kind: "secondary" });
        }
        break;
      case "pickup_scheduled":
        actions.push({ label: "Assign a pickup captain in Operations", tab: "opsx", kind: "primary" });
        break;
      case "trip_assigned":
        actions.push({ label: "Assign the linehaul trip in Operations", tab: "opsx", kind: "primary" });
        break;
      case "out_for_delivery":
      case "delivery_completed":
        actions.push({ label: "Open in Operations", tab: "opsx", kind: "primary" });
        break;
      case "invoice_generated":
        actions.push({ label: "Issue the invoice", tab: "fin", op: "issue_invoice", kind: "primary" });
        break;
      default:
        break;
    }
    if (!activeStageKey && track === "normal" && !doneOf("invoice_generated", b).done) {
      actions.push({ label: "Issue the invoice", tab: "fin", op: "issue_invoice", kind: "secondary" });
    }
    // "Previous step" — a real backward action on every active booking,
    // not a fabricated generic undo. Before money or a document exists,
    // that's literally reversing the approval (unapprove, same guard as
    // JourneyPanel.tsx). Once payment, an LR or an invoice is on record,
    // there is no safe one-field "go back" in the real system — Cancel
    // booking (src/app/api/admin/lifecycle.ts) is the real equivalent:
    // it stops the booking but keeps everything on record for Restore,
    // exactly like the Cancel/Restore pair already on every JourneyPanel.
    if (canUnapprove(b)) {
      actions.push({ label: "Previous step (undo approval)", tab: "ship", op: "unapprove", kind: "secondary" });
    } else if (activeStageKey) {
      // cancelBooking() (src/lib/lifecycle.ts) requires a reason of 5+ characters
      actions.push({ label: "Previous step (cancel this booking)", tab: "ship", op: "cancel_booking", needsNote: true, minNoteLength: 5, kind: "secondary" });
    }
  }

  return { track, stages, activeStageKey, waitingOn, actions };
}
