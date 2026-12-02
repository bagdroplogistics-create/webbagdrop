/** Launch-phase switches. Phase 1 (2026-11-04): Aadhaar / indemnity-bond
 *  verification is OFF — payment accepted is what starts the operation.
 *  Set NEXT_PUBLIC_AADHAAR_REQUIRED=1 to bring the pickup gate, the verify
 *  messages and the "Aadhaar pending" notes back (phase 2). The code behind
 *  it stays in place. */
export const AADHAAR_REQUIRED = process.env.NEXT_PUBLIC_AADHAAR_REQUIRED === "1";

/** Phase 1 went live on this date: the new client messages (captain
 *  assigned, reached hub, delivery captain, problems) go out only for steps
 *  taken from then on, so older moves don't get a burst of late messages. */
export const PHASE1_AT = "2026-11-04T00:00:00+05:30";
export const sincePhase1 = (iso?: string) => !!iso && Date.parse(iso) >= Date.parse(PHASE1_AT);

/** Phase 1 runs the movement in-house: every step from pickup assignment to
 *  delivery is recorded by the team in Operations. No driver app: captains
 *  get no /d links and the desk never waits for a scan from the field.
 *  Set NEXT_PUBLIC_DRIVER_APP=1 to send driver links again. */
export const DRIVER_APP_ENABLED = process.env.NEXT_PUBLIC_DRIVER_APP === "1";

/** Y2K-WED indemnity bond workflow (2026-12-01) — both OFF by default and
 *  server-only (not NEXT_PUBLIC_, since nothing client-side needs to brand
 *  on them). Do NOT set either in production until the founder has (a)
 *  had the bond text in ./y2kIndemnity.ts reviewed by counsel, and
 *  (b) approved the implementation — see the project plan.
 *   WORKFLOW_ENABLED    the automatic bond-generation step in eventPass().
 *                        Off: no bond is ever generated, sent or written.
 *   PICKUP_GATE_ENABLED a hard 409 on pickup when the bond isn't signed.
 *                        Only ever turn this on after watching
 *                        WORKFLOW_ENABLED run live for a while. */
export const Y2K_BOND_WORKFLOW_ENABLED = process.env.Y2K_BOND_WORKFLOW_ENABLED === "1";
export const Y2K_BOND_PICKUP_GATE_ENABLED = process.env.Y2K_BOND_PICKUP_GATE_ENABLED === "1";

/** Y2K-WED bond (2026-12-02) — whether the customer-facing email/WhatsApp
 *  signing link actually goes out. OFF by default: staff can still
 *  generate and track the bond through the desk (gated separately by
 *  Y2K_BOND_WORKFLOW_ENABLED / the desk's own send button above), but no
 *  message reaches the customer until the bond text covers insurance and
 *  that wording is approved. Set Y2K_BOND_NOTIFY_ENABLED=1 once that's
 *  done and the founder says to resume sending. */
export const Y2K_BOND_NOTIFY_ENABLED = process.env.Y2K_BOND_NOTIFY_ENABLED === "1";
