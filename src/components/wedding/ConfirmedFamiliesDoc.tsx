"use client";
/** Printable / downloadable PDF of one event's confirmed family bookings —
 *  every family's lead contact, every onward (pickup) address with its own
 *  date/slot, the full guest + bag + room list, and the family's return
 *  trip (date, slot, destination, which bags are coming back). Built for
 *  the founder to hand a physical/PDF copy to the event company or keep
 *  for the file, same html2canvas → jsPDF pipeline as DocumentView's
 *  EstimateDoc, so it matches the rest of the app's printable documents. */
import { useRef, useState } from "react";
import { withBase } from "@/lib/basePath";
import { Button } from "@/components/ui";
import type { BagdropEvent, Booking } from "@/lib/types";
import { weddingStatus } from "@/lib/weddingStatus";

/** The Y2K wizard's own state shape (saved verbatim as `booking.wedding.state`
 *  — see src/app/e/[code]/y2k-logic.ts). Only the fields this document reads. */
type FamilyState = {
  family?: { lead?: string; phone?: string; email?: string; side?: string; familyName?: string };
  members?: { id: string; name?: string; room?: string; depDate?: string }[];
  pickups?: { id: string; label?: string; address?: string; city?: string; pincode?: string; landmark?: string; lift?: string; date?: string; slot?: string; members?: string[] }[];
  bags?: { id: string; owner?: string; type?: string; colour?: string; value?: string; hang?: boolean; weight?: string; pickup?: string; ret?: boolean; room?: string }[];
  ret?: { date?: string; slot?: string; dest?: string; address?: string };
  extraReturn?: string;
  notes?: string;
};

const BAG_TYPE_LABEL: Record<string, string> = {
  trolley: "Trolley bag", suitcase: "Suitcase", duffel: "Duffel bag", backpack: "Backpack", box: "Box", other: "Bag",
};

export default function ConfirmedFamiliesDoc({ families, event, onClose, title = "CONFIRMED FAMILIES", filename }: {
  families: Booking[]; event: BagdropEvent; onClose: () => void; title?: string; filename?: string;
}) {
  const pageRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);

  async function downloadPdf() {
    const node = pageRef.current;
    if (!node || downloading) return;
    setDownloading(true);
    try {
      const [{ default: html2canvas }, { default: JsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")]);
      const canvas = await html2canvas(node, { scale: 2, backgroundColor: "#ffffff", useCORS: true });
      const pdf = new JsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
      const pageW = pdf.internal.pageSize.getWidth(), pageH = pdf.internal.pageSize.getHeight();
      const imgH = (canvas.height * pageW) / canvas.width;
      const img = canvas.toDataURL("image/png");
      let y = 0, remaining = imgH;
      pdf.addImage(img, "PNG", 0, y, pageW, imgH);
      remaining -= pageH;
      while (remaining > 0) {
        y = remaining - imgH;
        pdf.addPage();
        pdf.addImage(img, "PNG", 0, y, pageW, imgH);
        remaining -= pageH;
      }
      pdf.save(filename ?? `${event.id}-Confirmed-Families.pdf`);
    } catch (e) {
      console.error("Confirmed families PDF download failed:", e instanceof Error ? e.message : e);
      alert("Couldn't build the PDF — try Print instead and save as PDF from there.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/50 p-2 lg:p-4 print:static print:bg-white print:p-0">
      <div className="w-full max-w-[900px] bg-white shadow-2xl print:max-w-none print:shadow-none">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-line bg-white p-3 print:hidden">
          <Button size="sm" variant="outline" onClick={onClose}>Close</Button>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => window.print()}>Print</Button>
            <Button size="sm" disabled={downloading} onClick={() => void downloadPdf()}>{downloading ? "Preparing…" : "Download PDF"}</Button>
          </div>
        </div>

        <div ref={pageRef}>
          <div className="flex items-start justify-between bg-[#EA580C] px-6 py-4 text-white">
            <div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={withBase("/images/logo-mark-white.png")} alt="" className="mb-1 h-9 w-auto" />
              <div className="font-display text-xl font-extrabold leading-tight">BAGDROP</div>
              <div className="text-[10px] font-semibold tracking-[0.2em] opacity-90">INDIA&apos;S FIRST DIGITAL BAGGAGE INFRASTRUCTURE</div>
            </div>
            <div className="text-right">
              <div className="text-[13px] font-bold tracking-[0.25em] opacity-90">{title}</div>
              <div className="font-display text-xl font-extrabold">{event.name}</div>
              <div className="mt-0.5 text-[12px] font-semibold tracking-[0.15em] opacity-90">{event.id} · {families.length} FAMIL{families.length === 1 ? "Y" : "IES"}</div>
            </div>
          </div>

          {families.map((b, i) => <FamilyPage key={b.id} b={b} index={i + 1} total={families.length} />)}

          {families.length === 0 && <p className="px-6 py-10 text-center text-sm text-stone-500">No confirmed families on this event yet.</p>}
        </div>
      </div>
    </div>
  );
}

function FamilyPage({ b, index, total }: { b: Booking; index: number; total: number }) {
  const st = (b.wedding?.state ?? {}) as FamilyState;
  const fam = st.family ?? {};
  const members = st.members ?? [];
  const pickups = (st.pickups ?? []).filter((p) => (p.members?.length ?? 0) > 0);
  const bags = st.bags ?? [];
  const ws = weddingStatus(b);
  const code = b.wedding?.bookingId ?? b.id;
  const memberName = (id?: string) => members.find((m) => m.id === id)?.name || id || "—";
  const bagsOf = (memberId: string) => bags.filter((bg) => bg.owner === memberId);
  const returning = bags.filter((bg) => bg.ret);
  const extraReturn = Number(st.extraReturn) || 0;

  return (
    <div className={`px-6 py-5 ${index < total ? "border-b-4 border-dashed border-stone-200" : ""}`} style={{ breakInside: "avoid" }}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
        <div>
          <span className="mr-2 text-[12px] font-semibold text-stone-400">Family {index} of {total}</span>
          <span className="font-display text-lg font-extrabold">{fam.familyName || fam.lead || b.traveller.name}</span>
          <span className="ml-2 font-mono text-[12px] text-stone-400">{code}</span>
        </div>
        <div className="flex items-center gap-2 text-[13px]">
          {fam.side && <span className="rounded-full bg-stone-100 px-2.5 py-1 font-semibold text-stone-600">{fam.side === "groom" ? "Groom's side" : fam.side === "bride" ? "Bride's side" : fam.side}</span>}
          <span className={`rounded-full px-2.5 py-1 font-bold ${ws.tone === "ok" ? "bg-green-100 text-green-800" : ws.tone === "bad" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}`}>{ws.label}</span>
        </div>
      </div>

      <div className="mb-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-paper p-3 text-[13px]">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-stone-500">Customer</p>
          <p className="text-[15px] font-bold">{fam.lead || b.traveller.name}</p>
          <p className="font-semibold text-stone-700">{fam.phone || b.traveller.mobile}{fam.email ? ` · ${fam.email}` : ""}</p>
          <p className="mt-1 font-semibold text-stone-600">{members.length} guest{members.length !== 1 ? "s" : ""} · {bags.length} bag{bags.length !== 1 ? "s" : ""} out</p>
        </div>
        <div className="rounded-xl border border-line bg-paper p-3 text-[13px]">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-stone-500">Return (trip home)</p>
          {st.ret?.date ? (
            <>
              <p className="text-[15px] font-bold">{st.ret.date}{st.ret.slot ? ` · ${st.ret.slot}` : ""}</p>
              <p className="font-semibold text-stone-700">{st.ret.dest === "other" ? (st.ret.address || "Different address") : "Same hotel room"}</p>
              <p className="mt-1 font-semibold text-stone-600">{returning.length} of {bags.length} bag{bags.length !== 1 ? "s" : ""} returning{extraReturn ? ` · +${extraReturn} extra` : ""}</p>
            </>
          ) : <p className="font-semibold text-stone-500">Not booked yet</p>}
        </div>
      </div>

      {pickups.length > 0 && (
        <div className="mb-3">
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-stone-500">Onward (pickup) addresses</p>
          <table className="w-full text-[13px]">
            <thead>
              <tr className="bg-stone-900 text-left text-[11px] uppercase text-white">
                <th className="px-2 py-1.5">Address</th><th className="px-2 py-1.5">City / pincode</th><th className="px-2 py-1.5">Date</th><th className="px-2 py-1.5">Time</th><th className="px-2 py-1.5">Collecting from</th>
              </tr>
            </thead>
            <tbody>
              {pickups.map((p) => (
                <tr key={p.id} className="border-b border-line align-top">
                  <td className="px-2 py-2 font-semibold">{p.address || "—"}{p.landmark ? ` (${p.landmark})` : ""}</td>
                  <td className="px-2 py-2">{p.city || "—"}{p.pincode ? ` · ${p.pincode}` : ""}</td>
                  <td className="px-2 py-2 font-bold">{p.date || "—"}</td>
                  <td className="px-2 py-2 font-bold">{p.slot || "—"}</td>
                  <td className="px-2 py-2 font-semibold">{(p.members ?? []).map(memberName).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div>
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-stone-500">Guests &amp; bags</p>
        <table className="w-full text-[13px]">
          <thead>
            <tr className="bg-stone-900 text-left text-[11px] uppercase text-white">
              <th className="px-2 py-1.5">Guest</th><th className="px-2 py-1.5">Leaves</th><th className="px-2 py-1.5">Room</th><th className="px-2 py-1.5">Bags</th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id} className="border-b border-line align-top">
                <td className="px-2 py-2 font-bold">{m.name || m.id}</td>
                <td className="px-2 py-2 font-semibold">{m.depDate || "—"}</td>
                <td className="px-2 py-2 font-bold">{m.room || "—"}</td>
                <td className="px-2 py-2">
                  {bagsOf(m.id).map((bg) => (
                    <div key={bg.id} className="font-semibold">
                      {bg.colour ? `${bg.colour} ` : ""}{BAG_TYPE_LABEL[bg.type ?? ""] || "Bag"}{bg.hang ? " · hang" : ""}{bg.value && Number(bg.value) > 0 ? ` · ₹${bg.value} declared` : ""}
                      {bg.ret ? <span className="ml-1 font-bold text-green-700">· returning</span> : ""}
                      {bg.room ? <span className="ml-1 text-stone-400">· own room {bg.room}</span> : ""}
                    </div>
                  ))}
                  {bagsOf(m.id).length === 0 && "—"}
                </td>
              </tr>
            ))}
            {members.length === 0 && <tr><td colSpan={4} className="px-2 py-2 text-stone-500">No guests recorded.</td></tr>}
          </tbody>
        </table>
      </div>

      {st.notes && <p className="mt-2 text-[12px] text-stone-600"><span className="font-bold">Note:</span> {st.notes}</p>}
    </div>
  );
}
