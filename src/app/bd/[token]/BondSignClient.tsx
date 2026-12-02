"use client";
/** The Y2K-WED indemnity bond — customer-facing signing page behind its
 *  signed link. Shows Bagdrop's own bond text (src/lib/y2kIndemnity.ts),
 *  the jewellery/valuables exclusion as its own prominent, separately
 *  ticked card, a drawn-signature pad plus typed name, and posts the
 *  signature to /api/y2k-bond. DRAFT workflow — see the project plan;
 *  this is not yet active anywhere in production. */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import Link from "next/link";
import { useLoad } from "@/lib/useLoad";
import { COMPANY } from "@/lib/company";
import {
  ALCOHOL_LINE, JEWELLERY_EXCLUSION, Y2K_DECLARATIONS,
  Y2K_OPENING, Y2K_PROHIBITED_ITEMS, Y2K_REQUIRED_IDS, Y2K_UNDERTAKINGS,
} from "@/lib/y2kIndemnity";

interface BondView { id: string; event: string; name: string; status: "pending" | "sent" | "signed" | "rejected"; version: string; outOfDate: boolean; signedAt: string | null; signerName: string | null; rejection: { at: string; by: string; note: string } | null }
type State = { kind: "loading" } | { kind: "bad" } | { kind: "ok"; bond: BondView };
const WA = `https://wa.me/${COMPANY.phone.replace(/\D/g, "")}`;

export default function BondSignClient({ token }: { token: string }) {
  const [st, setSt] = useState<State>({ kind: "loading" });
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/y2k-bond?t=${encodeURIComponent(token)}`, { cache: "no-store" });
      if (r.status === 404) { setSt({ kind: "bad" }); return; }
      const j = await r.json();
      if (j.bond) setSt({ kind: "ok", bond: j.bond });
    } catch { /* keep what is on screen */ }
  }, [token]);
  useLoad(load, 0); // one-shot: signing state doesn't change from elsewhere while this page is open

  return (
    <main className="min-h-screen bg-paper print:bg-white">
      <header className="border-b border-line bg-white print:hidden">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-3">
          <Link href="/" className="font-display text-lg font-extrabold tracking-tight">BAG<span className="text-brand">DROP</span></Link>
          <span className="text-xs text-muted">Indemnity bond</span>
        </div>
      </header>
      <div className="mx-auto max-w-2xl px-4 py-6">
        {st.kind === "loading" && <p className="text-sm text-muted">Opening your bond…</p>}
        {st.kind === "bad" && (
          <div className="rounded-2xl border border-line bg-white p-6">
            <h1 className="font-display text-xl font-bold">This link isn&apos;t available</h1>
            <p className="mt-2 text-sm text-muted">It may be incomplete, or not generated yet. Check your latest Bagdrop message or <a className="font-semibold text-brand" href={WA}>WhatsApp us</a>.</p>
          </div>
        )}
        {st.kind === "ok" && <Form token={token} bond={st.bond} onSigned={(b) => setSt({ kind: "ok", bond: b })} />}
      </div>
    </main>
  );
}

function Form({ token, bond, onSigned }: { token: string; bond: BondView; onSigned: (b: BondView) => void }) {
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [jewelleryAck, setJewelleryAck] = useState(false);
  const [signerName, setSignerName] = useState("");
  const [idLine, setIdLine] = useState("");
  const [place, setPlace] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const padRef = useRef<SignaturePadHandle>(null);

  const allChecked = Y2K_REQUIRED_IDS.every((id) => checked[id]);
  const canSubmit = allChecked && jewelleryAck && signerName.trim().length >= 3 && idLine.trim().length >= 4;

  async function submit() {
    if (!canSubmit || busy) return;
    setBusy(true); setErr(null);
    try {
      const signatureDrawnPng = padRef.current?.hasInk() ? padRef.current.toPng() : undefined;
      const r = await fetch("/api/y2k-bond", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ t: token, signerName: signerName.trim(), idLine: idLine.trim(), place: place.trim(), accepted: Y2K_REQUIRED_IDS, jewelleryAck: true, signatureDrawnPng }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail ?? j.error ?? `HTTP_${r.status}`);
      onSigned(j.bond);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  }

  if (bond.status === "signed") {
    return (
      <div className="rounded-2xl border border-green-300 bg-green-50 p-6 text-center">
        <h1 className="font-display text-xl font-bold text-green-900">Bond signed ✓</h1>
        <p className="mt-2 text-sm text-green-800">Signed by <b>{bond.signerName}</b> on {bond.signedAt ? new Date(bond.signedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"}. Our team will verify this before your pickup — no further action needed from you.</p>
        <button className="mt-4 cursor-pointer font-semibold text-ink underline print:hidden" onClick={() => window.print()}>Print this confirmation</button>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-line bg-white p-5">
      <h1 className="mb-1 text-center font-display text-lg font-bold underline">Y2K Wedding — Indemnity Bond for Bags</h1>
      <p className="mb-4 text-center text-xs text-muted">{bond.name} · {bond.event} · {bond.id}</p>

      <p className="mb-3 text-[13px] leading-relaxed">{Y2K_OPENING(bond.name, idLine || "my identity as given to Bagdrop", bond.event)}</p>

      <div className="mb-3">
        <label className="mb-1 block text-xs font-semibold text-muted">ID (required — Aadhaar, passport or licence no.) *</label>
        <input className="w-full rounded-lg border border-line px-3 py-2 text-sm" value={idLine} onChange={(e) => setIdLine(e.target.value.slice(0, 60))} placeholder="e.g. Aadhaar XXXX 1234" />
      </div>

      {Y2K_DECLARATIONS.map((d) => (
        <label key={d.id} className="mb-2.5 flex cursor-pointer items-start gap-2.5 text-[13px] leading-relaxed">
          <input type="checkbox" className="mt-1" checked={!!checked[d.id]} onChange={(e) => setChecked((p) => ({ ...p, [d.id]: e.target.checked }))} />
          <span>{d.text}</span>
        </label>
      ))}

      <div className="my-4 rounded-xl border-2 border-[#EA580C] bg-orange-50 p-4">
        <label className="flex cursor-pointer items-start gap-2.5">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={jewelleryAck} onChange={(e) => setJewelleryAck(e.target.checked)} />
          <span>
            <span className="mb-1 block font-display text-[13px] font-extrabold text-[#9A3412]">{JEWELLERY_EXCLUSION.title}</span>
            <span className="text-[12.5px] leading-relaxed text-stone-700">{JEWELLERY_EXCLUSION.text}</span>
          </span>
        </label>
      </div>

      <div className="my-4 rounded-xl border border-line bg-paper p-4">
        <p className="mb-2 inline-block rounded-full bg-stone-900 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-white">Items not allowed with Bagdrop</p>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px] font-semibold text-stone-700 sm:grid-cols-3">
          {Y2K_PROHIBITED_ITEMS.map((it) => <span key={it}>• {it}</span>)}
        </div>
        <p className="mt-2 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-center text-[12px] font-bold text-red-800">{ALCOHOL_LINE}</p>
      </div>

      {Y2K_UNDERTAKINGS.map((u) => (
        <label key={u.id} className="mb-2.5 flex cursor-pointer items-start gap-2.5 text-[13px] leading-relaxed">
          <input type="checkbox" className="mt-1" checked={!!checked[u.id]} onChange={(e) => setChecked((p) => ({ ...p, [u.id]: e.target.checked }))} />
          <span>{u.text}</span>
        </label>
      ))}

      <div className="mb-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-semibold text-muted">Type your full name as your signature *</label>
          <input className="w-full rounded-lg border border-line px-3 py-2 text-sm font-display italic" value={signerName} onChange={(e) => setSignerName(e.target.value.slice(0, 80))} placeholder="Full name" />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-muted">Place (optional)</label>
          <input className="w-full rounded-lg border border-line px-3 py-2 text-sm" value={place} onChange={(e) => setPlace(e.target.value.slice(0, 60))} />
        </div>
      </div>

      <div className="mb-4">
        <label className="mb-1 block text-xs font-semibold text-muted">Draw your signature (optional, in addition to your typed name above)</label>
        <SignaturePad ref={padRef} />
      </div>

      <p className="mb-3 text-[11px] text-muted">Typing your name or drawing above is accepted as your signature for this bond. It is not an Aadhaar eSign or a certified digital signature under the IT Act.</p>

      {err && <p className="mb-3 rounded-lg bg-red-50 p-2.5 text-xs text-red-900">{err}</p>}
      <button
        className="w-full cursor-pointer rounded-xl bg-[#EA580C] py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
        disabled={!canSubmit || busy} onClick={() => void submit()}
      >
        {busy ? "Signing…" : "Sign this bond"}
      </button>
    </div>
  );
}

/* ---------------- simple drawn-signature pad ---------------- */
interface SignaturePadHandle { hasInk: () => boolean; toPng: () => string }

const SignaturePad = forwardRef<SignaturePadHandle>(function SignaturePad(_props, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const inked = useRef(false);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = c.getBoundingClientRect();
    c.width = rect.width * dpr; c.height = rect.height * dpr;
    const ctx = c.getContext("2d");
    if (ctx) { ctx.scale(dpr, dpr); ctx.lineWidth = 2; ctx.lineCap = "round"; ctx.strokeStyle = "#1c1917"; }
  }, []);

  useImperativeHandle(ref, () => ({
    hasInk: () => inked.current,
    toPng: () => canvasRef.current?.toDataURL("image/png") ?? "",
  }));

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <div className="relative">
      <canvas
        ref={canvasRef}
        className="h-32 w-full touch-none rounded-lg border border-dashed border-line bg-white"
        onPointerDown={(e) => { drawing.current = true; const ctx = e.currentTarget.getContext("2d"); const p = pos(e); ctx?.beginPath(); ctx?.moveTo(p.x, p.y); }}
        onPointerMove={(e) => { if (!drawing.current) return; const ctx = e.currentTarget.getContext("2d"); const p = pos(e); ctx?.lineTo(p.x, p.y); ctx?.stroke(); inked.current = true; }}
        onPointerUp={() => { drawing.current = false; }}
        onPointerLeave={() => { drawing.current = false; }}
      />
      <button
        type="button"
        className="absolute right-2 top-2 cursor-pointer rounded-md bg-white/90 px-2 py-0.5 text-[11px] font-semibold text-muted shadow"
        onClick={() => { const c = canvasRef.current; const ctx = c?.getContext("2d"); if (c && ctx) ctx.clearRect(0, 0, c.width, c.height); inked.current = false; }}
      >Clear</button>
    </div>
  );
});
