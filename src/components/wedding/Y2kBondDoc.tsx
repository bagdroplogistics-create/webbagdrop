"use client";
/** Printable / downloadable PDF of the Y2K-WED indemnity bond — either a
 *  blank preview (before signing) or the signed record (after), in
 *  Bagdrop's own "Undertaking for Moving Baggage Goods & Household Goods"
 *  letter style. Based directly on ConfirmedFamiliesDoc's html2canvas →
 *  jsPDF pipeline, same masthead, so it matches every other printable
 *  document in the app. See src/lib/y2kIndemnity.ts for the bond text —
 *  DRAFT, pending legal review; do not treat this as a final document. */
import { useRef, useState } from "react";
import { withBase } from "@/lib/basePath";
import { Button } from "@/components/ui";
import {
  ALCOHOL_LINE, JEWELLERY_EXCLUSION, Y2K_BOND_VERSION,
  Y2K_DECLARATIONS, Y2K_OPENING, Y2K_PROHIBITED_ITEMS, Y2K_UNDERTAKINGS,
} from "@/lib/y2kIndemnity";
import type { Booking } from "@/lib/types";

export default function Y2kBondDoc({ booking, event, idLine, onClose }: {
  booking: Booking; event: string; idLine?: string; onClose: () => void;
}) {
  const pageRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);
  const bond = booking.y2kBond;
  const name = bond?.signerName || booking.family?.name || booking.traveller.name;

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
      pdf.save(`${booking.id}-Y2K-Bond${bond?.status === "signed" ? "-SIGNED" : ""}.pdf`);
    } catch (e) {
      console.error("Y2K bond PDF download failed:", e instanceof Error ? e.message : e);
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

        <div ref={pageRef} className="px-8 py-6">
          <div className="mb-5 flex items-start justify-between">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={withBase("/images/logo-horizontal.png")} alt="" className="h-10 w-auto" />
            <div className="text-right text-[10px] font-semibold uppercase tracking-[0.2em] text-stone-400">
              DRAFT · bond v{bond?.version ?? Y2K_BOND_VERSION}{bond?.status === "signed" ? " · SIGNED" : ""}
            </div>
          </div>

          <h1 className="mb-4 text-center font-display text-lg font-bold underline">Y2K Wedding — Indemnity Bond for Bags</h1>

          <p className="mb-3 text-[13px] leading-relaxed">{Y2K_OPENING(name, idLine || "my identity as given to Bagdrop", event)}</p>
          {Y2K_DECLARATIONS.map((d) => <p key={d.id} className="mb-3 text-[13px] leading-relaxed">{d.text}</p>)}

          <div className="my-4 rounded-xl border-2 border-[#EA580C] bg-orange-50 p-4">
            <p className="mb-1.5 flex items-center gap-2 font-display text-[13px] font-extrabold text-[#9A3412]">
              <span className={`inline-flex h-4 w-4 items-center justify-center rounded border-2 border-[#EA580C] text-[10px] ${bond?.jewelleryAck ? "bg-[#EA580C] text-white" : ""}`}>{bond?.jewelleryAck ? "✓" : ""}</span>
              {JEWELLERY_EXCLUSION.title}
            </p>
            <p className="text-[12.5px] leading-relaxed text-stone-700">{JEWELLERY_EXCLUSION.text}</p>
          </div>

          <div className="my-4 rounded-xl border border-line bg-paper p-4">
            <p className="mb-2 inline-block rounded-full bg-stone-900 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-white">Items not allowed with Bagdrop</p>
            <div className="grid grid-cols-3 gap-x-3 gap-y-1 text-[12px] font-semibold text-stone-700 sm:grid-cols-4">
              {Y2K_PROHIBITED_ITEMS.map((it) => <span key={it}>• {it}</span>)}
            </div>
            <p className="mt-2 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-center text-[12px] font-bold text-red-800">{ALCOHOL_LINE}</p>
          </div>

          {Y2K_UNDERTAKINGS.map((u) => <p key={u.id} className="mb-3 text-[13px] leading-relaxed">{u.text}</p>)}

          <div className="mt-8 grid grid-cols-2 gap-6 text-[13px]">
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-stone-500">Digital signature</p>
              <p className="border-b border-stone-400 pb-1 font-display text-base font-bold italic">{bond?.status === "signed" ? bond.signerName : "— to be signed —"}</p>
            </div>
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-stone-500">Date &amp; time</p>
              <p className="border-b border-stone-400 pb-1 font-semibold">{bond?.signedAt ? new Date(bond.signedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"}</p>
            </div>
          </div>
          {bond?.status === "signed" && bond.textHash && (
            <p className="mt-2 font-mono text-[9px] text-stone-400">text hash {bond.textHash.slice(0, 16)}… · signed via secure link, no physical copy required</p>
          )}
        </div>
      </div>
    </div>
  );
}
