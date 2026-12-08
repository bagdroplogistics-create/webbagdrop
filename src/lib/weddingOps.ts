/** Wedding desk operations shared by BAGDROP OS and the event company login
 *  (/event): rooms per guest or per bag, the rooming-list upload, scanned
 *  return acceptance, guest ↔ team messages, and tag reprint tracking.
 *  Pure functions over a booking doc; the routes save them with CAS
 *  (mutateBooking) so two people on the same family never overwrite each other. */
import type { Booking, WeddingMessage, WeddingReturn } from "./types";
import { RETURN_DONE, statusForStage } from "./weddingStatus";
import { WEDDING_STAGES } from "./types";
import { weddingTags } from "./weddingTagData";
import { DESK_STATUSES } from "./deskRules";
import { isHostBilled } from "./payState";

type Member = { id: string; name?: string; phone?: string; room?: string };
type Pickup = { id: string; members?: string[]; label?: string; city?: string; date?: string; slot?: string };
type Bag = {
  id: string; owner?: string; room?: string; ret?: boolean; type?: string; colour?: string;
  colourPick?: string; mark?: string; weight?: string; value?: string; pickup?: string;
  deliverTo?: string; hang?: boolean; fragile?: boolean; contents?: string;
};
type State = { family?: { familyName?: string; lead?: string; phone?: string }; members?: Member[]; bags?: Bag[]; pickups?: Pickup[] };

export class OpsError extends Error {
  constructor(public code: string, public detail = "") { super(code); this.name = "OpsError"; }
}

export const deskStateOf = (b: Booking) => (b.wedding?.state ?? {}) as State;
const roomOf = (raw: unknown) => String(raw ?? "").trim().slice(0, 20);
const familyOf = (b: Booking) => deskStateOf(b).family?.familyName || b.family?.name || b.traveller.name;
const withState = (b: Booking, st: State, at: string, text: string, by: string): Booking => ({
  ...b,
  wedding: { ...b.wedding!, state: st, updatedAt: at },
  events: [...b.events, { at, by: "admin", text: `${text} (${by})` }],
});

/** A tag id is `<booking id>-<guest id>-<bag id>`; the booking id itself has hyphens. */
export function bookingIdOfTag(raw: string): string {
  const parts = raw.trim().toUpperCase().split("-");
  return parts.length >= 4 ? parts.slice(0, -2).join("-") : "";
}

export function setMemberRoom(b: Booking, memberId: string, room: string, by: string, at: string): Booking {
  const st = deskStateOf(b);
  const m = (st.members ?? []).find((x) => x.id === memberId);
  if (!m) throw new OpsError("NO_GUEST", "That guest is not on this booking.");
  const r = roomOf(room);
  if ((m.room ?? "") === r) return b;
  const members = (st.members ?? []).map((x) => (x.id === memberId ? { ...x, room: r, roomFromList: !!r } : x));
  return withState(b, { ...st, members }, at, r ? `Room ${r} set for ${m.name || memberId}` : `Room cleared for ${m.name || memberId}`, by);
}

/** A room on one bag overrides its owner's room (a bag going to someone else's room). */
export function setBagRoom(b: Booking, bagId: string, room: string, by: string, at: string): Booking {
  const st = deskStateOf(b);
  const bag = (st.bags ?? []).find((x) => x.id === bagId);
  if (!bag) throw new OpsError("NO_BAG", "That bag is not on this booking.");
  const r = roomOf(room);
  if ((bag.room ?? "") === r) return b;
  const bags = (st.bags ?? []).map((x) => (x.id === bagId ? { ...x, room: r || undefined } : x));
  const tag = `${b.wedding!.bookingId}-${bag.owner}-${bag.id}`;
  return withState(b, { ...st, bags }, at, r ? `Bag ${tag} goes to room ${r}` : `Bag ${tag} follows its owner's room again`, by);
}

/** Moves a family's pickup to a different day/time — a staff-only override
 *  (there's no guest-facing equivalent; the wizard itself only sets this
 *  once, at booking time). Free text like the wizard's own PICK_DATES/SLOTS,
 *  not validated against that fixed list: the desk sometimes needs a day the
 *  wizard no longer offers (e.g. capacity reopened for one family), and this
 *  is the staff override for exactly that case. */
export function setPickupDate(b: Booking, pickupId: string, date: string, slot: string, by: string, at: string): Booking {
  if (!b.wedding) throw new OpsError("NOT_A_WEDDING_BOOKING");
  if (["cancelled", "rejected"].includes(b.status)) throw new OpsError("LOCKED", `This booking is ${b.status} — it can no longer be changed here.`);
  const st = deskStateOf(b);
  const pickups = st.pickups ?? [];
  const p = pickups.find((x) => x.id === pickupId);
  if (!p) throw new OpsError("NO_PICKUP", "That pickup address is not on this booking.");
  const d = date.trim().slice(0, 20);
  const s = slot.trim().slice(0, 30);
  if ((p.date ?? "") === d && (p.slot ?? "") === s) return b;
  const next = pickups.map((x) => (x.id === pickupId ? { ...x, date: d, slot: s || x.slot } : x));
  const label = p.label || p.city || pickupId;
  const was = [p.date, p.slot].filter(Boolean).join(", ") || "not set";
  const now2 = [d, s || p.slot].filter(Boolean).join(", ") || "not set";
  return withState(b, { ...st, pickups: next }, at, `Pickup ${label} moved from ${was} to ${now2}`, by);
}

/** Same two sizes, weight bands and colour list the booking wizard itself
 *  offers (src/app/e/[code]/y2k-logic.ts's BAG_TYPES.slice(0,2)/WEIGHTS/
 *  COLOURS) — a guest adding a bag later fills in the exact same fields
 *  they filled in when they first booked. */
const BAG_SIZES = new Set(["small", "large"]);
const BAG_LABEL: Record<string, string> = { small: "Small bag", large: "Large bag" };
const WEIGHTS: Record<string, string[]> = { small: ["Under 10 kg", "10–15 kg"], large: ["15–23 kg", "23–32 kg"] };
const COLOURS = new Set(["Black", "Navy", "Grey", "Silver", "Red", "Maroon", "Green", "Blue", "Brown", "Beige", "Pink", "White", "Other"]);

/** A guest adds one bag to their OWN already-saved wedding-desk booking —
 *  the one thing they're allowed to change themselves ("we have one more
 *  bag now"); everything else about a saved booking still needs the team.
 *  Mirrors the quote desk's staff-side bags-only exception for host-billed
 *  bookings (deskRules.ts) but for this richer model: the new bag gets its
 *  own id/owner/size/weight/colour/brand/value record (the exact fields
 *  and options the booking wizard itself offers) AND the simple b.bags
 *  count is bumped in the same write, so ops tooling and the Move Pass
 *  never see the two drift apart. */
export function addBag(
  b: Booking,
  input: { size: string; weight: string; colourPick: string; colour: string; brand: string; value: string },
  at: string,
): Booking {
  if (!b.wedding) throw new OpsError("NOT_A_WEDDING_BOOKING");
  if (!isHostBilled(b)) throw new OpsError("NOT_HOSTED", "This family's bags aren't billed to the hosts — message the team to add a bag.");
  if (!DESK_STATUSES.includes(b.status)) throw new OpsError("LOCKED", `This booking is ${b.status.replace("_", " ")} — message the team to add a bag.`);
  if (!BAG_SIZES.has(input.size)) throw new OpsError("BAD_TYPE", "Choose small or large.");
  if (!WEIGHTS[input.size].includes(input.weight)) throw new OpsError("BAD_TYPE", "Choose a weight.");
  const colourPick = COLOURS.has(input.colourPick) ? input.colourPick : "";
  const colour = colourPick === "Other" ? input.colour.trim().slice(0, 40) : colourPick;
  if (colourPick === "Other" && !colour) throw new OpsError("BAD_TYPE", "Type the colour.");
  const brand = input.brand.trim().slice(0, 60);
  const value = /^\d{1,7}$/.test(input.value.trim()) ? input.value.trim() : "";
  const last = [...b.events].reverse().find((e) => e.by === "customer" && e.text.startsWith("Bag "));
  if (last && Date.parse(at) - Date.parse(last.at) < 5000) throw new OpsError("TOO_FAST", "Please wait a moment before adding another bag.");
  const st = deskStateOf(b) as State & { seq?: { g?: number; p?: number; b?: number } };
  const lead = (st.members ?? [])[0];
  const pickup = (st.pickups ?? []).find((p) => (p.members ?? []).includes(lead?.id ?? "G01"))?.id ?? (st.pickups ?? [])[0]?.id ?? "P1";
  const seq = (st.seq?.b ?? (st.bags ?? []).length) + 1;
  const bagId = "B" + String(seq).padStart(2, "0");
  const bag: Bag = {
    id: bagId, type: input.size, owner: lead?.id ?? "G01", pickup, colour, colourPick,
    mark: brand, weight: input.weight, value, contents: "Family luggage", deliverTo: "room",
    hang: false, fragile: false, ret: false,
  };
  const bags: Bag[] = [...(st.bags ?? []), bag];
  const bumped: Booking = { ...b, bags: b.bags + 1 };
  const flag = b.lr || (b.y2kBond && b.y2kBond.status !== "pending")
    ? " — the bond/LR/trip is already arranged for this family; recheck capacity before pickup"
    : "";
  const label = [BAG_LABEL[input.size], input.weight, colour, brand].filter(Boolean).join(" · ");
  return {
    ...bumped,
    wedding: { ...b.wedding!, state: { ...st, bags, seq: { g: 1, p: 1, ...st.seq, b: seq } }, updatedAt: at },
    events: [...bumped.events, { at, by: "customer", text: `Bag ${bagId} (${label}) added by the guest via their dashboard — now ${bags.length} bag(s)${flag}` }],
  };
}

/** Removes one bag from an already-saved wedding-desk booking — the mirror
 *  of addBag ("we have one less bag now"). Used both ways: the guest's own
 *  dashboard (by="customer", same self-service exception addBag grants) and
 *  BAGDROP OS / the event company portal (by=the staff member, via the same
 *  ops dispatcher setBagRoom/setMemberRoom already go through — staff aren't
 *  gated by the "message the team" wording, they ARE the team, but keep the
 *  same guards so a bag can't vanish from a booking already past the desk
 *  window). Refuses to drop the last bag (that's a cancellation, not a
 *  bag-count edit) and carries the same bond/LR flag addBag does, so whoever
 *  removes it double-checks capacity either way. */
export function removeBag(b: Booking, bagId: string, by: string, at: string): Booking {
  if (!b.wedding) throw new OpsError("NOT_A_WEDDING_BOOKING");
  if (!isHostBilled(b)) throw new OpsError("NOT_HOSTED", "This family's bags aren't billed to the hosts.");
  if (!DESK_STATUSES.includes(b.status)) throw new OpsError("LOCKED", `This booking is ${b.status.replace("_", " ")} — it can no longer be changed here.`);
  const st = deskStateOf(b) as State & { seq?: { g?: number; p?: number; b?: number } };
  const bags = st.bags ?? [];
  const bag = bags.find((x) => x.id === bagId);
  if (!bag) throw new OpsError("NO_BAG", "That bag is not on this booking.");
  if (bags.length <= 1) throw new OpsError("LAST_BAG", "This is the only bag left on the booking — cancel the booking instead.");
  const last = [...b.events].reverse().find((e) => e.by === "customer" && e.text.startsWith("Bag "));
  if (by === "customer" && last && Date.parse(at) - Date.parse(last.at) < 5000) throw new OpsError("TOO_FAST", "Please wait a moment before removing another bag.");
  const remaining = bags.filter((x) => x.id !== bagId);
  const dropped: Booking = { ...b, bags: Math.max(0, b.bags - 1) };
  const flag = b.lr || (b.y2kBond && b.y2kBond.status !== "pending")
    ? " — the bond/LR/trip is already arranged for this family; recheck capacity before pickup"
    : "";
  const label = [BAG_LABEL[bag.type ?? ""] ?? bag.type, bag.weight, bag.colour, bag.mark].filter(Boolean).join(" · ");
  const who = by === "customer" ? "by the guest via their dashboard" : `(${by})`;
  return {
    ...dropped,
    wedding: { ...b.wedding!, state: { ...st, bags: remaining }, updatedAt: at },
    events: [...dropped.events, { at, by: by === "customer" ? "customer" : "admin", text: `Bag ${bagId} (${label}) removed ${who} — now ${remaining.length} bag(s)${flag}` }],
  };
}

/** Scan-and-accept a return bag at the hotel. Only bags booked for the trip home. */
export function acceptReturn(b: Booking, rawTag: string, condition: "ok" | "damaged", note: string, by: string, at: string): Booking {
  const tag = rawTag.trim().toUpperCase();
  const t = weddingTags(b).find((x) => x.tag.toUpperCase() === tag);
  if (!t) throw new OpsError("UNKNOWN_TAG", "No bag with this tag on the booking.");
  const bag = (deskStateOf(b).bags ?? []).find((x) => `${b.wedding!.bookingId}-${x.owner}-${x.id}`.toUpperCase() === tag);
  if (!bag?.ret) throw new OpsError("NOT_BOOKED_FOR_RETURN", "This bag was booked one way. Bookings are closed, so it cannot be added for the trip home.");
  const prev = b.wedding!.returns?.[t.tag];
  if (prev || RETURN_DONE.includes(b.wedding!.bagStatus?.[t.tag] ?? "")) throw new OpsError("ALREADY_ACCEPTED", prev ? `Accepted ${prev.at} by ${prev.by}.` : "Already accepted.");
  const rec: WeddingReturn = { at, by, condition, ...(note.trim() ? { note: note.trim().slice(0, 300) } : {}) };
  return {
    ...b,
    status: statusForStage(WEDDING_STAGES.indexOf("Return pickup"), b.status),
    wedding: { ...b.wedding!, bagStatus: { ...b.wedding!.bagStatus, [t.tag]: "Return pickup" }, returns: { ...b.wedding!.returns, [t.tag]: rec }, updatedAt: at },
    events: [...b.events, { at, by: "admin", text: `Return bag ACCEPTED · ${t.tag} · ${t.guest} · condition ${condition === "ok" ? "OK" : "DAMAGED"}${rec.note ? ` · ${rec.note}` : ""} (${by})` }],
  };
}

/** Keeps the guest-facing bag stage (My bags, and the Y2K/team ops desks)
 *  in step with the real Operations milestones, for the two events guests
 *  actually watch for: picked up and delivered. Intermediate hub/linehaul
 *  stages are left to the team's own per-bag dropdown, since those use
 *  venue-specific wording (e.g. "At Taj") this generic code shouldn't guess. */
export function syncWeddingBagStage(b: Booking, stage: "Picked up" | "Delivered home"): Partial<Booking> {
  if (!b.wedding) return {};
  const bookingId = b.wedding.bookingId || b.id;
  const bagStatus = { ...b.wedding.bagStatus };
  for (const bag of deskStateOf(b).bags ?? []) bagStatus[`${bookingId}-${bag.owner}-${bag.id}`] = stage;
  return { wedding: { ...b.wedding, bagStatus } };
}

export const MAX_MESSAGES = 60;
export function addMessage(b: Booking, msg: WeddingMessage): Booking {
  const list = b.wedding!.messages ?? [];
  if (list.length >= MAX_MESSAGES) throw new OpsError("TOO_MANY_MESSAGES", "This conversation is full. Please call or WhatsApp Bagdrop.");
  const text = msg.text.trim().slice(0, 1000);
  if (!text) throw new OpsError("EMPTY_MESSAGE");
  return { ...b, wedding: { ...b.wedding!, messages: [...list, { ...msg, text }], updatedAt: msg.at } };
}

/** Record what each printed tag said, so a later room change flags it for reprint. */
export function markPrinted(b: Booking, at: string, only?: Set<string>): Booking {
  const printed = { ...b.wedding!.printed };
  for (const t of weddingTags(b)) if (!only || only.has(t.tag)) printed[t.tag] = { at, deliver: t.deliver };
  return { ...b, wedding: { ...b.wedding!, printed } };
}

/* ---------------- rooming list ---------------- */
export interface RoomingRow { name: string; mobile?: string; room: string }
export interface RoomingMatch { id: string; memberId: string; guest: string; family: string; room: string; was: string; by: "mobile" | "name" }
const normName = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
const last10 = (s?: string) => String(s ?? "").replace(/\D/g, "").slice(-10);

/** Match a hotel rooming list to guests: mobile first, then a unique exact name. */
export function matchRooming(bookings: Booking[], rows: RoomingRow[]) {
  const guests = bookings.flatMap((b) => (deskStateOf(b).members ?? []).map((m) => ({ b, m, lead: last10(b.traveller.mobile), own: last10(m.phone), name: normName(m.name ?? "") })));
  const apply: RoomingMatch[] = [], unmatched: { row: RoomingRow; reason: string }[] = [];
  const taken = new Set<string>();
  for (const row of rows) {
    const room = roomOf(row.room), name = normName(row.name ?? ""), mob = last10(row.mobile);
    if (!room) { unmatched.push({ row, reason: "no room number" }); continue; }
    let hits = mob.length === 10 ? guests.filter((g) => g.own === mob) : [];
    let by: "mobile" | "name" = "mobile";
    if (!hits.length && mob.length === 10) {
      // the family lead's mobile: pick the guest with that name in the family, or the only guest
      const fam = guests.filter((g) => g.lead === mob);
      hits = fam.filter((g) => g.name && g.name === name);
      if (!hits.length && fam.length === 1) hits = fam;
    }
    if (!hits.length && name) { hits = guests.filter((g) => g.name === name); by = "name"; }
    if (hits.length !== 1) { unmatched.push({ row, reason: hits.length ? `${hits.length} guests match this name; add the mobile` : "no guest found" }); continue; }
    const g = hits[0], key = `${g.b.id}|${g.m.id}`;
    if (taken.has(key)) { unmatched.push({ row, reason: "this guest already has a room from an earlier row" }); continue; }
    taken.add(key);
    apply.push({ id: g.b.id, memberId: g.m.id, guest: g.m.name ?? g.m.id, family: familyOf(g.b), room, was: g.m.room ?? "", by });
  }
  return { apply, unmatched };
}

/** Parse a CSV rooming list: a header row naming name / mobile / room columns (any order). */
export function parseRoomingCsv(text: string): RoomingRow[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const split = (l: string) => {
    const out: string[] = []; let cur = "", q = false;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (q) { if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
    }
    out.push(cur); return out.map((x) => x.trim());
  };
  const head = split(lines[0]).map((h) => h.toLowerCase());
  const col = (...keys: string[]) => head.findIndex((h) => keys.some((k) => h.includes(k)));
  const iName = col("name", "guest"), iMob = col("mobile", "phone", "contact"), iRoom = col("room");
  if (iRoom < 0 || (iName < 0 && iMob < 0)) throw new OpsError("BAD_CSV", "The first row must name the columns: Name, Mobile and Room.");
  return lines.slice(1).slice(0, 2000).map(split).map((c) => ({ name: iName >= 0 ? c[iName] ?? "" : "", mobile: iMob >= 0 ? c[iMob] ?? "" : "", room: c[iRoom] ?? "" }));
}
