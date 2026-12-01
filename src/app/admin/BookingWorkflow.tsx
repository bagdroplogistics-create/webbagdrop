"use client";
/** BAGDROP OS · Booking Workflow — one screen per booking showing the
 *  real progress (derived, never stored — src/lib/workflow.ts), the next
 *  required action, and a deep link into whichever existing module
 *  performs it. Never calls notify() or mutates a booking itself; it is
 *  a read-only dashboard over the real records, exactly like the
 *  existing JourneyPanel it extends. Communication history (Phase 2 of
 *  the project plan) is not built yet. */
import { useEffect, useMemo, useState } from "react";
import { watchAdminBookings } from "@/lib/adminApi";
import { workflowOf, type StageState, type Workflow } from "@/lib/workflow";
import { STAGE_LABEL, TRACK_STAGES, type Track } from "@/lib/workflowTracks";
import type { Booking } from "@/lib/types";
import { Badge, Button, Card, Input } from "@/components/ui";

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

      {open && <Detail b={open.b} w={open.w} onClose={() => setOpenId(null)} onOpenModule={onOpenModule} />}
    </div>
  );
}

function Detail({ b, w, onClose, onOpenModule }: { b: Booking; w: Workflow; onClose: () => void; onOpenModule: (tab: string, bookingId: string) => void }) {
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-sm font-bold">{b.traveller.name} · <span className="font-mono text-xs font-normal text-muted">{b.id}</span></h3>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>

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

      <div className="rounded-xl border border-line bg-paper p-3">
        {w.waitingOn && <p className="text-[13px]"><b>Waiting on:</b> {w.waitingOn}.</p>}
        {!w.waitingOn && !w.activeStageKey && <p className="text-[13px] text-green-800"><b>Nothing pending</b> — every applicable stage for this booking is done.</p>}
        {w.actions.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {w.actions.map((a, i) => (
              <Button key={i} size="sm" variant={a.kind === "primary" ? "default" : "outline"} onClick={() => onOpenModule(a.tab, b.id)}>{a.label}</Button>
            ))}
          </div>
        )}
      </div>

      {w.stages.some((s) => s.status === "skipped") && (
        <p className="mt-3 text-[11px] text-muted">Greyed-out, struck-through stages are skipped for this booking, with the reason shown on hover — never silently marked done.</p>
      )}

      <details className="mt-3 text-[11px] text-muted">
        <summary className="cursor-pointer font-semibold">This booking&apos;s track: {w.track === "y2k_wed" ? "Y2K wedding (host-billed)" : "normal (priced)"}</summary>
        <p className="mt-1">Stages for this track, in order: {TRACK_STAGES[w.track as Track].map((k) => STAGE_LABEL[k]).join(" → ")}.</p>
      </details>
    </Card>
  );
}
