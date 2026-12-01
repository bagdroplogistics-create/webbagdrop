"use client";
/** BAGDROP OS · Booking Workflow — one screen per booking showing the
 *  real progress (derived, never stored — src/lib/workflow.ts), and the
 *  next required action AS A REAL BUTTON that runs it right here — the
 *  exact same API route the owning module already uses (decision,
 *  payments, y2k-bond, finance/doc), never a reimplementation. A handful
 *  of field-operation stages (pickup/trip/delivery) stay deep-links only,
 *  on purpose — they genuinely need Operations' captain/vehicle pickers
 *  and scan/photo/OTP evidence, which a one-click button can't honestly
 *  replace. Never writes anything itself outside those real routes.
 *  Communication history (Phase 2 of the project plan) is not built yet. */
import { useEffect, useMemo, useState } from "react";
import { refreshBookings, watchAdminBookings } from "@/lib/adminApi";
import { workflowOf, type ActionOp, type StageState, type WorkflowAction } from "@/lib/workflow";
import { STAGE_LABEL, TRACK_STAGES, type Track } from "@/lib/workflowTracks";
import type { Booking } from "@/lib/types";
import { Badge, Button, Card, Input } from "@/components/ui";
import DocumentView from "./DocumentView";

async function postJson(url: string, body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; detail?: string }> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return r.ok ? { ok: true } : { ok: false, error: j.error, detail: j.detail };
  } catch (e) { return { ok: false, detail: e instanceof Error ? e.message : String(e) }; }
}

/** Every op maps to exactly the route+payload its own module already
 *  sends — see src/app/api/admin/{decision,payments,y2k-bond,finance/doc}. */
async function runOp(b: Booking, op: ActionOp, extra: { note?: string; total?: number }) {
  switch (op) {
    case "approve": return postJson("/api/admin/decision", { id: b.id, rev: b.rev, decision: "approve", ...(extra.total ? { total: extra.total } : {}) });
    case "reject_decision": return postJson("/api/admin/decision", { id: b.id, rev: b.rev, decision: "reject", note: extra.note });
    case "unapprove": return postJson("/api/admin/decision", { id: b.id, rev: b.rev, decision: "unapprove" });
    case "cancel_booking": return postJson("/api/admin/lifecycle", { id: b.id, action: "cancel", reason: extra.note });
    case "verify_payment": return postJson("/api/admin/payments", { id: b.id, action: "verify" });
    case "reject_payment": return postJson("/api/admin/payments", { id: b.id, action: "reject", note: extra.note });
    case "generate_bond": return postJson("/api/admin/y2k-bond", { id: b.id, action: "generate" });
    case "send_bond": return postJson("/api/admin/y2k-bond", { id: b.id, action: "send" });
    case "resend_bond": return postJson("/api/admin/y2k-bond", { id: b.id, action: "resend" });
    case "verify_bond": return postJson("/api/admin/y2k-bond", { id: b.id, action: "verify" });
    case "reject_bond": return postJson("/api/admin/y2k-bond", { id: b.id, action: "reject", note: extra.note });
    case "issue_invoice": return postJson("/api/admin/finance/doc", { bookingId: b.id, type: "INV" });
  }
}

const closed = (b: Booking) => ["cancelled", "rejected"].includes(b.status);

type Filter = "all" | "action" | "waiting" | "done";

export default function BookingWorkflow({ onOpenModule }: { onOpenModule: (tab: string, bookingId: string) => void }) {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => watchAdminBookings(setBookings, (e) => setErr(String(e))), []);

  const rows = useMemo(() => bookings
    .filter((b) => !closed(b))
    .map((b) => ({ b, w: workflowOf(b) }))
    .filter(({ b, w }) => {
      if (q.trim()) {
        const s = q.trim().toLowerCase();
        if (!(b.id.toLowerCase().includes(s) || b.traveller.name.toLowerCase().includes(s) || b.traveller.mobile.includes(s))) return false;
      }
      if (filter === "action") return !w.waitingOn && !!w.activeStageKey;
      if (filter === "waiting") return !!w.waitingOn;
      if (filter === "done") return !w.activeStageKey;
      return true;
    }), [bookings, q, filter]);

  const kpi = (label: string, value: number, tone?: "bad" | "warn") => (
    <Card><span className="block text-[11px] text-muted">{label}</span><span className={`block font-display text-xl font-extrabold ${tone === "bad" && value ? "text-red-700" : tone === "warn" && value ? "text-amber-700" : ""}`}>{value}</span></Card>
  );
  const all = bookings.filter((b) => !closed(b)).map((b) => ({ b, w: workflowOf(b) }));
  const open = rows.find((r) => r.b.id === openId);

  return (
    <div className="grid gap-5">
      <p className="rounded-xl border border-line bg-paper p-3 text-xs text-muted">One place per booking to see what&apos;s done, what&apos;s next, and where to do it. This never changes a booking — it only reads the real status, payment, pickup, bond and document records and shows where each one stands.</p>
      {err && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-900"><b>Couldn&apos;t load:</b> {err}</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpi("Open bookings", all.length)}
        {kpi("Needs staff action", all.filter((r) => !r.w.waitingOn && !!r.w.activeStageKey).length, "warn")}
        {kpi("Waiting on the customer", all.filter((r) => !!r.w.waitingOn).length)}
        {kpi("Fully on track · nothing pending", all.filter((r) => !r.w.activeStageKey).length)}
      </div>

      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Input className="w-64" placeholder="Search booking, name or mobile" value={q} onChange={(e) => setQ(e.target.value)} />
          {([["all", "All"], ["action", "Needs action"], ["waiting", "Waiting on customer"], ["done", "On track"]] as const).map(([k, n]) => (
            <button key={k} onClick={() => setFilter(k)} className={`cursor-pointer rounded-full px-3 py-1 text-xs font-semibold ${filter === k ? "bg-ink text-white" : "bg-paper text-muted"}`}>{n}</button>
          ))}
        </div>
        <div className="grid gap-2">
          {rows.length === 0 && <p className="py-4 text-center text-sm text-muted">Nothing matches.</p>}
          {rows.map(({ b, w }) => (
            <button key={b.id} onClick={() => setOpenId(b.id)} className={`block w-full cursor-pointer rounded-xl border p-3 text-left text-xs transition-colors ${openId === b.id ? "border-brand bg-orange-50/40" : "border-line bg-white hover:bg-paper"}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><b className="font-mono text-[11px]">{b.id}</b> · {b.traveller.name} · {b.traveller.mobile}</span>
                <span className="flex gap-1.5">
                  <Badge tone="muted">{w.track === "y2k_wed" ? "Y2K wedding" : "booking"}</Badge>
                  {w.waitingOn ? <Badge tone="info">waiting on customer</Badge> : w.activeStageKey ? <Badge tone="warn">{STAGE_LABEL[w.activeStageKey]}</Badge> : <Badge tone="ok">on track</Badge>}
                </span>
              </div>
            </button>
          ))}
        </div>
      </Card>

      {open && (
        <Card>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold">{open.b.traveller.name} · <span className="font-mono text-xs font-normal text-muted">{open.b.id}</span></h3>
            <Button size="sm" variant="ghost" onClick={() => setOpenId(null)}>Close</Button>
          </div>
          <WorkflowPanel b={open.b} onOpenModule={onOpenModule} />
        </Card>
      )}
    </div>
  );
}

/** The stage timeline + quotation + next-action buttons, with no outer
 *  Card/header — embeddable anywhere a booking is already on screen (the
 *  Booking Workflow tab's own list above, and Shipments' Inbox drawer —
 *  see Inbox.tsx — so opening an inquiry from Shipments lands straight on
 *  its real workflow instead of a separate lookup). */
export function WorkflowPanel({ b, onOpenModule }: { b: Booking; onOpenModule: (tab: string, bookingId: string) => void }) {
  const w = workflowOf(b);
  const [busyOp, setBusyOp] = useState<ActionOp | null>(null);
  const [noteFor, setNoteFor] = useState<ActionOp | null>(null);
  const [note, setNote] = useState("");
  const [priceFor, setPriceFor] = useState<ActionOp | null>(null);
  const [price, setPrice] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [viewQuote, setViewQuote] = useState(false);
  const piDoc = (b.docs ?? []).find((d) => d.type === "PI");
  const showQuoteDoc = ["quote_created", "quote_sent", "booking_confirmed"].includes(w.activeStageKey ?? "") || w.stages.some((s) => s.key === "quote_created" && s.status === "done");

  async function act(a: WorkflowAction, extra: { note?: string; total?: number } = {}) {
    if (!a.op) return;
    setBusyOp(a.op); setErr(null); setMsg(null);
    const r = await runOp(b, a.op, extra);
    setBusyOp(null);
    if (!r.ok) {
      if (r.error === "NEEDS_PRICE") { setPriceFor(a.op); return; }
      setErr(r.detail ?? r.error ?? "Something went wrong.");
      return;
    }
    setNoteFor(null); setNote(""); setPriceFor(null); setPrice("");
    setMsg(`${a.label} — done.`);
    refreshBookings();
  }

  return (
    <div>
      <ol className="mb-4 flex flex-wrap gap-1.5 text-[11px]">
        {w.stages.map((s: StageState) => (
          <li key={s.key} title={s.note} className={`rounded-full px-2.5 py-1 font-semibold ${
            s.status === "done" ? "bg-green-100 text-green-800" :
            s.status === "active" ? "bg-amber-100 text-amber-800" :
            s.status === "skipped" ? "bg-stone-100 text-stone-400 line-through" :
            "bg-paper text-faint"}`}>
            {s.status === "done" ? "✓ " : ""}{s.label}
          </li>
        ))}
      </ol>

      {showQuoteDoc && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white p-2.5">
          {piDoc ? (
            <>
              <span className="text-[12px] text-muted">Quotation {piDoc.no} is ready.</span>
              <Button size="sm" variant="outline" onClick={() => setViewQuote(true)}>View / download quotation</Button>
              <span className="text-[11px] text-muted">Download it here to forward yourself, or use Approve above to send the official notification with payment details.</span>
            </>
          ) : (
            <span className="text-[12px] text-muted">No quotation document yet — one is issued automatically once this booking has a price (Approve, or set a price if the lane has none).</span>
          )}
        </div>
      )}

      <div className="rounded-xl border border-line bg-paper p-3">
        {w.waitingOn && <p className="text-[13px]"><b>Waiting on:</b> {w.waitingOn}.</p>}
        {!w.waitingOn && !w.activeStageKey && <p className="text-[13px] text-green-800"><b>Nothing pending</b> — every applicable stage for this booking is done.</p>}
        {msg && <p className="mt-1 text-[12px] font-semibold text-green-700">{msg}</p>}
        {err && <p className="mt-1 text-[12px] font-semibold text-red-700">{err}</p>}

        {w.actions.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {w.actions.map((a, i) => {
              if (!a.op) return <Button key={i} size="sm" variant={a.kind === "primary" ? "default" : "outline"} onClick={() => onOpenModule(a.tab, b.id)}>{a.label}</Button>;
              if (a.needsNote) {
                if (noteFor !== a.op) return <Button key={i} size="sm" variant={a.kind === "primary" ? "default" : "outline"} onClick={() => { setNoteFor(a.op!); setNote(""); }}>{a.label}</Button>;
                return (
                  <span key={i} className="flex items-center gap-1.5">
                    <Input className="w-56 py-1.5 text-xs" placeholder="Reason — the client sees this" value={note} onChange={(e) => setNote(e.target.value)} />
                    <Button size="sm" disabled={busyOp === a.op || note.trim().length < (a.minNoteLength ?? 3)} onClick={() => void act(a, { note: note.trim() })}>{busyOp === a.op ? "Working…" : "Confirm"}</Button>
                    <Button size="sm" variant="ghost" onClick={() => { setNoteFor(null); setNote(""); }}>Cancel</Button>
                  </span>
                );
              }
              if (priceFor === a.op) {
                return (
                  <span key={i} className="flex items-center gap-1.5">
                    <Input className="w-32 py-1.5 text-xs" placeholder="₹ price" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d]/g, ""))} />
                    <Button size="sm" disabled={busyOp === a.op || !(Number(price) > 0)} onClick={() => void act(a, { total: Number(price) })}>{busyOp === a.op ? "Working…" : "Approve at this price"}</Button>
                    <Button size="sm" variant="ghost" onClick={() => { setPriceFor(null); setPrice(""); }}>Cancel</Button>
                  </span>
                );
              }
              return <Button key={i} size="sm" disabled={busyOp === a.op} variant={a.kind === "primary" ? "default" : "outline"} onClick={() => void act(a)}>{busyOp === a.op ? "Working…" : a.label}</Button>;
            })}
          </div>
        )}
        {priceFor && <p className="mt-1.5 text-[11px] text-muted">This lane has no chart price — enter the amount to approve the booking at.</p>}
      </div>

      {w.stages.some((s) => s.status === "skipped") && (
        <p className="mt-3 text-[11px] text-muted">Greyed-out, struck-through stages are skipped for this booking, with the reason shown on hover — never silently marked done.</p>
      )}

      <details className="mt-3 text-[11px] text-muted">
        <summary className="cursor-pointer font-semibold">This booking&apos;s track: {w.track === "y2k_wed" ? "Y2K wedding (host-billed)" : "normal (priced)"}</summary>
        <p className="mt-1">Stages for this track, in order: {TRACK_STAGES[w.track as Track].map((k) => STAGE_LABEL[k]).join(" → ")}.</p>
      </details>

      {viewQuote && piDoc && <DocumentView booking={b} doc={piDoc} onClose={() => setViewQuote(false)} />}
    </div>
  );
}
