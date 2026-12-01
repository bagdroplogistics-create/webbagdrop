"use client";
/** BAGDROP OS · Y2K-WED bond desk — the Y2K wedding indemnity bond
 *  workflow (2026-12-01). DRAFT: this feature is not yet active anywhere
 *  — Y2K_BOND_WORKFLOW_ENABLED is OFF, so nothing here is generated
 *  automatically. Staff can still generate/send/verify a bond by hand on
 *  any real Y2K-WED booking to test the whole pipeline before the
 *  founder turns the automation on, same pattern as Identity & compliance
 *  stayed usable while its own gate was off. Do not treat anything here
 *  as legally final — see src/lib/y2kIndemnity.ts and the project plan. */
import { useEffect, useMemo, useState } from "react";
import { refreshBookings, watchAdminBookings } from "@/lib/adminApi";
import { Y2K_BOND_VERSION } from "@/lib/y2kIndemnity";
import type { Booking } from "@/lib/types";
import { Badge, Button, Card, Input } from "@/components/ui";
import Y2kBondDoc from "@/components/wedding/Y2kBondDoc";

const closed = (b: Booking) => ["delivered", "cancelled", "rejected"].includes(b.status);

export default function Y2kBondDesk() {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<Booking | null>(null);
  useEffect(() => watchAdminBookings(setBookings, (e) => setErr(String(e))), []);

  const weddings = useMemo(() => bookings.filter((b) => b.eventCode === "Y2K-WED" && !closed(b)), [bookings]);
  const noBond = weddings.filter((b) => !b.y2kBond);
  const pending = weddings.filter((b) => b.y2kBond && b.y2kBond.status !== "signed");
  const toVerify = weddings.filter((b) => b.y2kBond?.status === "signed" && !b.y2kBond.verifiedAt);
  const verified = useMemo(() => weddings.filter((b) => b.y2kBond?.verifiedAt).sort((a, b) => (b.y2kBond!.verifiedAt ?? "").localeCompare(a.y2kBond!.verifiedAt ?? "")), [weddings]);

  async function act(b: Booking, action: string, extra: Record<string, string> = {}) {
    setBusy(`${b.id}:${action}`); setMsg(null);
    try {
      const r = await fetch("/api/admin/y2k-bond", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: b.id, action, note: note[b.id], ...extra }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.detail ?? j.error ?? `HTTP_${r.status}`);
      refreshBookings();
      setMsg(`${b.id}: ${action === "generate" ? "bond generated" : action === "send" ? "signing link sent" : action === "resend" ? "signing link re-sent" : action === "verify" ? "verified — ready for pickup" : "rejected — family asked to sign again"}`);
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }

  const kpi = (label: string, value: number, tone?: "bad" | "warn") => (
    <Card><span className="block text-[11px] text-muted">{label}</span><span className={`block font-display text-xl font-extrabold ${tone === "bad" && value ? "text-red-700" : tone === "warn" && value ? "text-amber-700" : ""}`}>{value}</span></Card>
  );

  return (
    <div className="grid gap-5">
      <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"><b>DRAFT workflow.</b> The automatic bond-generation step is switched off everywhere. Everything below is for staff to hand-test and review before the founder approves going live.</p>
      {err && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-900"><b>Couldn&apos;t load:</b> {err}</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {kpi("Y2K-WED bookings", weddings.length)}
        {kpi("No bond yet", noBond.length, "warn")}
        {kpi("Sent, not signed", pending.length, "warn")}
        {kpi("Signed — needs review", toVerify.length, "bad")}
        {kpi("Verified · ready", verified.length)}
      </div>

      {msg && <p className="rounded-xl bg-paper p-2.5 text-xs">{msg}</p>}

      <Card>
        <h3 className="mb-1 font-display text-sm font-bold">No bond yet</h3>
        <p className="mb-3 text-xs text-muted">Confirmed Y2K-WED families with no bond generated. Normally automatic right after the Move Pass is sent — generate one by hand here while the automation is off.</p>
        {noBond.length === 0 && <p className="py-3 text-center text-sm text-muted">Every open Y2K-WED family has a bond.</p>}
        <div className="grid gap-2">
          {noBond.map((b) => (
            <div key={b.id} className="rounded-xl border border-line bg-white p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><b className="font-mono text-[11px]">{b.id}</b> · {b.family?.name || b.traveller.name} · {b.traveller.mobile}</span>
                <Button size="sm" disabled={!!busy} onClick={() => void act(b, "generate")}>Generate bond</Button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <h3 className="mb-1 font-display text-sm font-bold">Sent, not signed</h3>
        <p className="mb-3 text-xs text-muted">Bond generated and link sent, but the family hasn&apos;t signed yet.</p>
        {pending.length === 0 && <p className="py-3 text-center text-sm text-muted">Nothing waiting on a signature.</p>}
        <div className="grid gap-2">
          {pending.map((b) => (
            <div key={b.id} className="rounded-xl border border-amber-300 bg-amber-50/60 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><b className="font-mono text-[11px]">{b.id}</b> · {b.family?.name || b.traveller.name} · {b.traveller.mobile}</span>
                <Badge tone="warn">{b.y2kBond!.status}{b.y2kBond!.resendCount ? ` · resent ${b.y2kBond!.resendCount}×` : ""}</Badge>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button size="sm" disabled={!!busy} onClick={() => void act(b, b.y2kBond!.status === "pending" ? "send" : "resend")}>{b.y2kBond!.status === "pending" ? "Send signing link" : "Resend"}</Button>
                <a className="font-semibold underline" href={`https://wa.me/${b.traveller.mobile.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer">WhatsApp family</a>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <h3 className="mb-1 font-display text-sm font-bold">Signed — needs review</h3>
        <p className="mb-3 text-xs text-muted">Family has signed. Check the jewellery/valuables tick and the signature before marking ready for pickup.</p>
        {toVerify.length === 0 && <p className="py-3 text-center text-sm text-muted">Nothing waiting on review.</p>}
        <div className="grid gap-2">
          {toVerify.map((b) => (
            <div key={b.id} className="rounded-xl border border-red-300 bg-red-50/60 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><b className="font-mono text-[11px]">{b.id}</b> · signed by &quot;{b.y2kBond!.signerName}&quot; · jewellery ack: {b.y2kBond!.jewelleryAck ? "✓ yes" : "✗ NO"}</span>
                <Button size="sm" variant="ghost" onClick={() => setPreview(b)}>Preview</Button>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Input className="w-56" placeholder="Note (reason if rejecting)" value={note[b.id] ?? ""} onChange={(e) => setNote((p) => ({ ...p, [b.id]: e.target.value }))} />
                <Button size="sm" disabled={!!busy} onClick={() => void act(b, "verify")}>Verify — ready for pickup</Button>
                <Button size="sm" variant="outline" disabled={!!busy || !(note[b.id] ?? "").trim()} onClick={() => void act(b, "reject")}>Reject</Button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <h3 className="mb-3 font-display text-sm font-bold">Verified bonds <span className="font-normal text-faint">current version {Y2K_BOND_VERSION}</span></h3>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-[10px] font-semibold uppercase tracking-wider text-faint">
                <th className="py-2 pr-2">Booking</th><th className="pr-2">Signed by</th><th className="pr-2">Jewellery ack</th><th className="pr-2">Verified</th><th></th>
              </tr>
            </thead>
            <tbody>
              {verified.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted">No verified bonds yet.</td></tr>}
              {verified.slice(0, 50).map((b) => (
                <tr key={b.id} className="border-b border-line last:border-0">
                  <td className="py-2 pr-2 font-mono text-xs">{b.id}</td>
                  <td className="pr-2">{b.y2kBond!.signerName}</td>
                  <td className="pr-2">{b.y2kBond!.jewelleryAck ? "✓" : "✗"}</td>
                  <td className="pr-2 text-xs">{new Date(b.y2kBond!.verifiedAt!).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                  <td><button className="cursor-pointer font-semibold text-ink underline" onClick={() => setPreview(b)}>view</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {preview && <Y2kBondDoc booking={preview} event={preview.eventName || "the wedding"} onClose={() => setPreview(null)} />}
    </div>
  );
}
