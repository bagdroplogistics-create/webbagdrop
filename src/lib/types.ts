/** Bagdrop domain types — the single source of truth the compiler enforces. */

export type Zone = "MUM" | "GUJ" | "NOR" | "SOU" | "GOA" | "EAS";
export type Mode = "air" | "road" | "rail" | "sea";
export type UseCase = "d2a" | "a2d" | "h2a" | "h2h" | "d2d" | "rail" | "cruise" | "wed";

export type BookingStatus =
  | "quoted" | "identified" | "submitted" | "revised"
  | "accepted" | "assigned" | "picked_up" | "in_transit"
  | "delivered" | "rejected" | "cancelled";

export interface City {
  name: string;
  zone: Zone;
  ap?: string;
  /** more airports serving the city, after the main one (`ap`) — e.g. Mumbai: NMI */
  aps?: string[];
}

/** One row of the official rate chart: ₹ per booking, GST 5% extra. */
export interface RouteRate {
  from: string;
  to: string;
  dir: "both" | "one";
  note?: string;
  r1: number;        // 1 bag
  r2: number;        // 2 bags, total
  addl: number;      // each additional bag
  bulkMin?: number | null;  // at this count, EVERY bag bills at bulkRate
  bulkRate?: number | null;
  /** Instant booking: when on, a qualifying booking is auto-approved and
   *  confirmed the moment it is paid — no team review (src/lib/instant.ts). */
  instant?: InstantRule | null;
  /** Under the master instant switch: follow the default rule, use this
   *  route's own rule (`instant`), or keep the route on team approval. */
  instantMode?: "default" | "own" | "off";
}

/** The master instant-booking switch for the whole chart, with the default
 *  rule every route follows unless it has its own rule or is switched off.
 *  Switch off → every booking waits for team approval. */
export interface InstantAll { enabled: boolean; rule: InstantRule }

export interface InstantRule {
  enabled: boolean;
  minNoticeDays?: number | null; // days from today to the pickup date (default: settings, 5)
  from?: string | null;          // active window, YYYY-MM-DD (inclusive)
  to?: string | null;
  blackout?: string[];           // YYYY-MM-DD dates closed for instant booking
  weekdays?: number[] | null;    // pickup weekdays allowed, 0 = Sunday … 6; empty/missing = all
  dailyCap?: number | null;      // instant bookings per pickup date on this route
  maxBags?: number | null;       // bags per instant booking
  allowOversize?: boolean;       // oversize pieces allowed in an instant booking
}

export interface QuoteInput {
  fromName: string;
  toName: string;
  bags: number;
  oversize: number;
  mode: Mode;
  date?: string; // ISO yyyy-mm-dd
}

export interface QuoteResult {
  source: "route" | "matrix";
  rule: string;
  routeName?: string;
  billed: number;
  base: number;
  oversize: number;
  slab: number;
  peak: number;
  gst: number;
  total: number;
  perBag: number;
}

export interface SignedQuote extends QuoteResult {
  qid: string;
  validUntil: string;
  signature: string; // HMAC over the figures — payment verifies this, never the browser's number
}

export interface Traveller {
  title?: string;
  name: string;
  mobile: string;
  email?: string;
  res: "in" | "intl";
}

export interface Payment {
  mode: "full" | "cash";
  /** the SERVICE price collected (GST-inclusive quote.total) — never
   *  includes the Razorpay convenience fee below, so revenue/margin/GST
   *  reporting never has to know the fee exists. */
  amount: number;
  /** the Razorpay "pay online" convenience fee actually charged, when this
   *  payment went through that option — a pass-through surcharge, never
   *  service revenue. Unset (or 0) for every UPI-QR / bank-transfer payment,
   *  and for any Razorpay payment made while the fee is switched off. */
  gatewayFee?: number;
  /** pending: QR shown, nothing claimed yet. submitted: customer clicked
   *  "I Have Completed Payment" (+ optional UTR) — awaiting admin review.
   *  captured: admin verified. rejected: admin rejected — customer may
   *  resubmit (goes back to "pending"). refunded: a captured payment was
   *  later refunded (cancellation, goodwill, etc.) — the money itself moves
   *  outside this app (Razorpay dashboard or a manual bank transfer); this
   *  only records that it happened, same pattern as payment verification. */
  status: "pending" | "submitted" | "captured" | "rejected" | "refunded";
  gateway: string;
  at: string;
  utr?: string;
  submittedAt?: string | null;
  verifiedAt?: string | null;
  verifiedBy?: string;
  rejectedAt?: string | null;
  rejectedNote?: string;
  refundedAt?: string | null;
  refundedBy?: string;
  refundedAmount?: number;
  refundedRef?: string;
  refundedNote?: string;
  /** payment proof the customer uploaded (private storage path) */
  proof?: { path: string; name?: string; at: string } | null;
  /** extra amount due after bags were ADDED post-payment */
  topup?: { amount: number; gatewayFee?: number; status: "due" | "submitted" | "rejected"; utr?: string; proof?: { path: string; name?: string; at: string } | null; submittedAt?: string | null; rejectedNote?: string } | null;
  /** every verified amount, for the audit trail — amount is always the
   *  service-price portion; gatewayFee (when present) is the surcharge
   *  actually collected alongside it, kept separate for the same reason
   *  as above. */
  history?: { at: string; amount: number; gatewayFee?: number; kind: "full" | "topup"; utr?: string; verifiedBy?: string }[];
  recon?: { at: string; ref: string };
}

export interface BookingEvent {
  at: string;
  by: "customer" | "admin";
  text: string;
}

/** The booking record — identical shape to the Admin OS, so both front ends
 *  share one Supabase backend with zero translation. */
export interface Booking {
  id: string;
  created: string;
  status: BookingStatus;
  uc: UseCase | "";
  ucName: string;
  mode: Mode;
  from: string;
  to: string;
  pickAddr: string;
  dropAddr: string;
  zo: Zone | "";
  zd: Zone | "";
  date: string;
  pickupDate?: string;
  deliveryDate?: string | null;
  ref: string;
  pnr?: string;
  /** surname as on the airline ticket (T2 POC boarding-pass match) */
  paxSurname?: string;
  flightTime?: string | null;
  slot: string;
  bags: number;
  oversize: number;
  billed: number;
  traveller: Traveller;
  payer: { name: string; contact: string } | null;
  note: string;
  source?: string;
  quote: {
    qid: string | null;
    total: number;
    breakdown: Partial<QuoteResult> & { ror?: boolean };
    validUntil?: string | null;
    signature?: string;
  };
  identity: { ok: boolean; at: string; method: string; score: number } | null;
  pay: Payment | null;
  /** The signed "Undertaking for Moving Baggage Goods & Household Goods" —
   *  captured right before Aadhaar verification, after payment is verified. */
  indemnity?: {
    acceptedAt: string; idType: "aadhaar" | "passport" | "licence"; idNumber: string; signature: string; place?: string;
    /** bond version + SHA-256 of the exact text agreed, the boxes ticked and how it was signed */
    version?: string; textHash?: string; accepted?: string[]; fragile?: string; method?: "aadhaar_otp" | "email_otp" | "mobile_otp" | "id_upload";
  } | null;
  /** Identity & compliance state for the pre-pickup bond. Domestic guests
   *  upload their Aadhaar card and sign in one step (2026-11-07 — the Aadhaar
   *  UIDAI OTP eSign below is built but not yet connected to a licensed
   *  provider, so it can't be required in production; this is the real path
   *  until it is). International guests upload documents that the team
   *  reviews before they can sign. Document files live in the private
   *  "identity-docs" bucket and are only ever served as short signed links. */
  kyc?: {
    kind: "domestic" | "international";
    status: "docs_submitted" | "docs_rejected" | "docs_approved" | "signed";
    nationality?: string; passportNo?: string; indiaAddress?: string;
    docs?: { path: string; kind: "passport" | "visa" | "aadhaar" | "other"; name?: string; at: string }[];
    submissions?: number; note?: string; reviewedAt?: string; reviewedBy?: string;
  } | null;
  /** Y2K-WED indemnity bond (2026-12-01) — a separate, wedding-only bond,
   *  distinct from `indemnity`/`kyc` above which govern the unrelated
   *  general-booking flow. Generated once, automatically, right after the
   *  Move Pass is sent (gated by Y2K_BOND_WORKFLOW_ENABLED — see phase.ts),
   *  signed via the signed link src/lib/trackLinks.ts#bondPath, verified by
   *  the team in the Y2K bond desk (src/app/admin/Y2kBondDesk.tsx). */
  y2kBond?: {
    status: "pending" | "sent" | "signed" | "rejected";
    version: string;
    textHash?: string;
    generatedAt?: string; sentAt?: string; lastSentAt?: string; resendCount?: number;
    signedAt?: string; signerName?: string; place?: string;
    signatureArtifact?: { kind: "typed" | "drawn"; path?: string };
    /** the separate, mandatory jewellery/valuables checkbox — never folded into `acceptedSections` */
    jewelleryAck?: boolean;
    acceptedSections?: string[];
    rejection?: { at: string; by: string; note: string } | null;
    verifiedAt?: string; verifiedBy?: string;
    originalPdfPath?: string;
    /** write-once: a verified signed PDF is never silently replaced */
    signedPdfPath?: string;
  } | null;
  admin: Record<string, unknown>;
  /** revision for compare-and-swap writes (src/lib/bookingStore.ts) */
  rev?: number;
  events: BookingEvent[];
  lr?: { no: string; at: string; trip: string } | null;
  eway?: { at: string; status: string } | null;
  /** proof of delivery: OTP-verified, with who took the bags, a photo and their signature (storage paths) */
  pod?: { no: string; at: string; receiver: string; relation?: string; photo?: string; signature?: string; by?: string } | null;
  docs?: DocRecord[];
  /** Set when this booking belongs to a wedding/group event (WeddingEvent.id). */
  eventCode?: string | null;
  eventName?: string;
  family?: { name: string; side?: string; guests?: number };
  /** Full wedding-desk state (the Y2K family wizard, /e/[code]). One
   *  document, two views: the Admin OS sees the booking fields above; the
   *  wedding desk re-hydrates its wizard + per-bag statuses from this. */
  wedding?: WeddingDeskRecord;
}

/** The wedding desk's own record, carried on the booking under .wedding. */
export interface WeddingDeskRecord {
  bookingId: string;
  state: unknown; // the wizard's full form state — owned by the desk page
  bagStatus: Record<string, string>; // tag id -> Y2K stage label
  createdAt: string;
  updatedAt: string;
}

/** The Y2K desk's 8 bag stages, in order. Stage index -> booking status:
 *  1-2 picked_up · 3/4/6 in_transit · 5/7 delivered. */
export const WEDDING_STAGES = [
  "Booked", "Picked up", "At hub", "In transit", "At Taj", "In room", "Return pickup", "Delivered home",
] as const;

/** A wedding/group-travel event — the `events` table. Guests book under one
 *  event code; sectors are the pickup-city legs the event covers, each with
 *  a suggested per-bag rate from the pricing engine. */
export interface EventSector { city: string; rate: number; pickDay: string; retDay: string }

export interface WeddingEvent {
  id: string; // "WED-XXXXX" style code
  created: string;
  status: "open" | "closed";
  name: string;
  type: string; // WED/MIC/PIL/SPT/STU/FAM
  venueCity: string;
  venue: string;
  dates: { in: string; out: string };
  direction: string; // e.g. "both" | "inbound" | "outbound"
  billing: string; // "host" | "split" | "family"
  expected: { families: number; bags: number };
  rates: { oversize: number; minBags: number; slabPct: number; depositPct: number };
  sectors: EventSector[];
  contacts: { host: string; hostMobile: string; planner?: string; onsite?: string };
  landing: { names?: string; hashtag?: string; datesText?: string; sides?: string; celebration?: string; destination?: string };
  docs?: DocRecord[];
  hostInvoice?: HostInvoiceRecord;
}

/** A wedding/event record read by the PUBLIC guest pages (/weddings,
 *  /e/[code]) — same `events` table and jsonb-doc shape as WeddingEvent
 *  above (the Admin OS's "Events & bulk" module), just the narrower,
 *  optional-field view those pages were built against. Both read and
 *  write the same rows; `page` is the guest desk's own route, if it has
 *  one (e.g. "/e/y2k"). */
export interface BagdropEvent {
  id: string;
  created: string;
  status: "open" | "closed";
  name: string;
  type: string;
  venueCity: string;
  venue: string;
  dates: { in: string; out: string };
  direction: "both" | "out";
  billing: "host" | "family";
  expected?: { families?: number; bags?: number };
  rates?: { oversize?: number; minBags?: number; slabPct?: number; depositPct?: number };
  sectors: EventSector[];
  contacts?: { host?: string; hostMobile?: string; planner?: string; onsite?: string };
  landing?: {
    names?: string; hashtag?: string; datesText?: string; sides?: string;
    celebration?: string; destination?: string;
  };
  page?: string;
  /** last day guests can book, add bags or add a return trip (end of day IST); after it the team edits in the OS */
  bookingCloses?: string;
  /** the pickup dates guests may choose (YYYY-MM-DD) */
  pickupDays?: string[];
  /** the event company: its people sign in at /event with a WhatsApp code to their mobile.
   *  `mobiles` mirrors people[].mobile (older events have only mobiles). */
  team?: { company: string; mobiles: string[]; people?: { name: string; mobile: string }[] };
}

/** One message on a wedding booking: guest ↔ event company / Bagdrop. */
export interface WeddingMessage { at: string; by: "guest" | "event" | "bagdrop"; name: string; text: string; tag?: string }
/** A return bag taken in at the hotel (scanned and accepted). */
export interface WeddingReturn { at: string; by: string; condition: "ok" | "damaged"; note?: string }

/** The wedding desk's own record, carried on the booking under .wedding. */
export interface WeddingDeskRecord {
  bookingId: string;
  state: unknown; // the wizard's full form state — owned by the desk page
  bagStatus: Record<string, string>; // tag id -> Y2K stage label
  /** physical bag count confirmed at pickup (ground staff's tag count), when it
   *  differs from the booked bag list — shown to the guest as-is, never used to
   *  add/remove a bag record (we don't know which specific bag it refers to). */
  bagsGiven?: number;
  createdAt: string;
  updatedAt: string;
  messages?: WeddingMessage[];
  returns?: Record<string, WeddingReturn>;
  /** tag id -> where the tag said the bag goes when it was printed (a change means reprint) */
  printed?: Record<string, { at: string; deliver: string }>;
  /** the team's plan for this family: pickup runs (per pickup address), delivery, return (src/lib/weddingManifest.ts) */
  plan?: import("./weddingManifest").WeddingPlan;
}



export interface EventSector { city: string; rate: number; pickDay: string; retDay: string }

/** A wedding/event record — the `events` table (same jsonb-doc shape the
 *  static platform wrote, so both builds read one another's events). */
export interface BagdropEvent {
  id: string;
  created: string;
  status: "open" | "closed";
  name: string;
  type: string;
  venueCity: string;
  venue: string;
  dates: { in: string; out: string };
  direction: "both" | "out";
  billing: "host" | "family";
  expected?: { families?: number; bags?: number };
  rates?: { oversize?: number; minBags?: number; slabPct?: number; depositPct?: number };
  sectors: EventSector[];
  contacts?: { host?: string; hostMobile?: string; planner?: string; onsite?: string };
  landing?: {
    names?: string; hashtag?: string; datesText?: string; sides?: string;
    celebration?: string; destination?: string;
  };
  page?: string;
  /** Finance documents issued against this event directly (e.g. the final
   *  host invoice — see HostInvoiceRecord below). Separate from any
   *  individual family booking's own .docs. */
  docs?: DocRecord[];
  /** The final, post-event bill to the host — generated once, deliberately,
   *  from the event's real Commercials + every family's actual bag count
   *  (not the live estimate shown while the event is still open). See
   *  POST /api/admin/events/host-invoice. */
  hostInvoice?: HostInvoiceRecord;
}

/** One line of the final host invoice — one family's billed amount. */
export interface HostInvoiceLine {
  bookingId: string; family: string; bags: number; billedBags: number; oversize: number; rate: number; amount: number;
}

/** The final host invoice for a host-billed event (WeddingEvent.billing ===
 *  "host"): families × billed bags (floored at the event's minBags) × the
 *  matching sector rate, + oversize add-ons, − the volume-slab discount,
 *  then GST on top same as every other Finance document. Uses the same
 *  race-safe next_doc_no("INV", fy) numbering as a booking's own invoices —
 *  see /api/admin/events/host-invoice/route.ts. */
export interface HostInvoiceRecord {
  no: string; at: string; by: string;
  lines: HostInvoiceLine[];
  subtotal: number; discountPct: number; discount: number; total: number;
}

/** Document types that go through the same race-safe numbering as LR
 *  (Postgres next_doc_no(type, fy) — see supabase/schema.sql). */
export type DocType = "LR" | "INV" | "PI" | "RCT" | "CSH" | "CV" | "CN" | "TR" | "MF";

export interface DocRecord {
  type: DocType;
  no: string;
  at: string;
  amount: number;
  /** who issued it — set for docs that aren't system-anonymous (e.g. the
   *  staff member whose Accept finalized the price on a PI/estimate). */
  by?: string;
}

/** A wedding/event inquiry — the `inquiries` table. There's no customer-
 *  facing form for these in this app yet (only in the static build's
 *  wedding pages), so this list is naturally empty until one exists;
 *  the CRM module still works against whatever rows land here. */
export interface Inquiry {
  id: string;
  created: string;
  status: "new" | "contacted" | "converted" | "lost";
  contact: { name: string; role: string; mobile: string; email?: string };
  venue?: string;
  venueCity?: string;
  dates?: { from: string; to: string };
  families?: number;
  bags?: number;
  pickupCities?: string[];
}

/** Pipeline stages for a CRM lead — Zoho-style deal flow. */
export type LeadStage = "new" | "contacted" | "quoted" | "negotiation" | "won" | "lost";

/** One CRM record: an activity-log entry (a note, a nudge, a task) or —
 *  when kind is "lead" and `stage` is set — a pipeline lead/deal. One
 *  table (`crm`), one shape, same as the rest of the document model. */
export interface CrmActivity {
  id: string;
  created: string;
  text: string;
  kind: "lead" | "customer" | "note";
  dept?: string;
  contact?: string;
  msg?: string;
  dueAt?: string | null;
  doneAt?: string | null;
  refId?: string;
  followKey?: string;
  /* lead/deal fields */
  stage?: LeadStage;
  value?: number;
  owner?: string;
  mobile?: string;
  email?: string;
  source?: string;
  /* ads-import fields */
  campaign?: string;
  route?: { from: string; to: string; bags: number; date?: string };
  ratePending?: boolean;
  quoteInfo?: { qid: string | null; total: number; validUntil?: string; link?: string };
}

export type TripStatus = "planned" | "running" | "completed";

export interface TripExpense { at: string; head: string; amount: number; note: string }
export interface TripAdvance { at: string; amount: number; note: string }

/** A single vehicle run — bookings club onto it via booking.admin.trip. */
export interface Trip {
  id: string;
  created: string;
  status: TripStatus;
  route: string;
  date: string;
  vehicle: string;
  vehicleType: string;
  driver: string;
  driverMobile: string;
  expenses: TripExpense[];
  advances: TripAdvance[];
}
