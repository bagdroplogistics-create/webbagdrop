import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { retryOnConflict, saveOrThrow } from "@/lib/bookingStore";
import { serviceClient } from "@/lib/supabaseAdmin";
import { readBondToken } from "@/lib/trackLinks";
import { opsNotify } from "@/lib/automation";
import { Y2K_BOND_VERSION, Y2K_REQUIRED_IDS, y2kBondText } from "@/lib/y2kIndemnity";
import type { Booking } from "@/lib/types";

/** The Y2K-WED bond behind its signed link (/b/<token>) — GET returns what
 *  the signing page needs to render, POST signs it. DRAFT workflow: see
 *  src/lib/y2kIndemnity.ts and the project plan before relying on this in
 *  production. Modeled on /api/kyc's content-sniffing + idempotent-if-
 *  already-signed pattern, but much simpler — this is a wedding-only
 *  acknowledgement + digital signature, not the identity-verification
 *  system at /api/kyc. */

const BUCKET = "y2k-bond-docs";
const MAX_SIG_BYTES = 1 * 1024 * 1024;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const maskId = (s: string) => (s.length > 4 ? `${s.slice(0, 2)}${"•".repeat(Math.max(0, s.length - 6))}${s.slice(-4)}` : s);

function sniffPng(buf: Buffer): boolean {
  return buf.length > 8 && buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG";
}

async function load(id: string) {
  const sb = serviceClient()!;
  const { data } = await sb.from("bookings").select("doc").eq("id", id).maybeSingle();
  return data ? (data.doc as Booking) : null;
}

function view(b: Booking) {
  const bond = b.y2kBond;
  return {
    id: b.id, event: b.eventName || "this wedding event",
    name: b.family?.name || b.traveller.name,
    status: bond?.status ?? "pending",
    version: bond?.version ?? Y2K_BOND_VERSION,
    outOfDate: !!bond && bond.version !== Y2K_BOND_VERSION,
    signedAt: bond?.signedAt ?? null,
    signerName: bond?.signerName ?? null,
    rejection: bond?.rejection ?? null,
  };
}

export async function GET(req: Request) {
  if (!serviceClient()) return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  const t = new URL(req.url).searchParams.get("t") ?? "";
  const id = readBondToken(t);
  if (!id) return NextResponse.json({ error: "BAD_LINK" }, { status: 404 });
  const b = await load(id);
  if (!b || !b.y2kBond) return NextResponse.json({ error: "NOT_AVAILABLE" }, { status: 404 });
  return NextResponse.json({ bond: view(b) }, { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}

async function handlePOST(req: Request) {
  const sb = serviceClient();
  if (!sb) return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "BAD_JSON" }, { status: 400 }); }
  const id = readBondToken(str(body.t, 80));
  if (!id) return NextResponse.json({ error: "BAD_LINK" }, { status: 404 });
  const b = await load(id);
  if (!b || !b.y2kBond) return NextResponse.json({ error: "NOT_AVAILABLE" }, { status: 404 });
  if (b.y2kBond.status === "signed") return NextResponse.json({ ok: true, bond: view(b) }); // idempotent

  const signerName = str(body.signerName, 80);
  if (signerName.length < 3) return NextResponse.json({ error: "NEED_SIGNATURE", detail: "Type your full name as your signature." }, { status: 400 });
  const accepted = Array.isArray(body.accepted) ? body.accepted.filter((x): x is string => typeof x === "string") : [];
  if (!Y2K_REQUIRED_IDS.every((req2) => accepted.includes(req2))) {
    return NextResponse.json({ error: "BOXES_REQUIRED", detail: "Please tick every declaration to sign the bond." }, { status: 400 });
  }
  if (body.jewelleryAck !== true) {
    return NextResponse.json({ error: "JEWELLERY_ACK_REQUIRED", detail: "Please confirm separately that no jewellery, cash or valuables are packed in your bags." }, { status: 400 });
  }
  const idLine = str(body.idLine, 60);
  if (idLine.length < 4) return NextResponse.json({ error: "ID_REQUIRED", detail: "Enter an Aadhaar, passport or licence number." }, { status: 400 });
  const place = str(body.place, 60);
  const event = b.eventName || "this wedding event";
  const name = b.family?.name || b.traveller.name;

  let signaturePath: string | undefined;
  const drawn = str(body.signatureDrawnPng, 2_000_000);
  if (drawn) {
    const m = /^data:image\/png;base64,(.+)$/.exec(drawn);
    if (!m) return NextResponse.json({ error: "BAD_SIGNATURE_IMAGE" }, { status: 400 });
    const buf = Buffer.from(m[1], "base64");
    if (buf.length > MAX_SIG_BYTES) return NextResponse.json({ error: "TOO_LARGE" }, { status: 413 });
    if (!sniffPng(buf)) return NextResponse.json({ error: "BAD_SIGNATURE_IMAGE" }, { status: 400 });
    await sb.storage.createBucket(BUCKET, { public: false }).catch(() => undefined);
    signaturePath = `${b.id}/signature-${Date.now()}-${randomBytes(6).toString("hex")}.png`;
    const up = await sb.storage.from(BUCKET).upload(signaturePath, buf, { contentType: "image/png", upsert: false });
    if (up.error) return NextResponse.json({ error: "UPLOAD_FAILED" }, { status: 500 });
  }

  const idLineText = idLine ? `I hold ${maskId(idLine)}` : "I have confirmed my identity with Bagdrop";
  const textHash = createHash("sha256").update(y2kBondText(name, idLineText, event)).digest("hex");
  const now = new Date().toISOString();
  const next: Booking = {
    ...b,
    y2kBond: {
      ...b.y2kBond,
      status: "signed", version: Y2K_BOND_VERSION, textHash,
      signedAt: now, signerName, place: place || undefined,
      signatureArtifact: signaturePath ? { kind: "drawn", path: signaturePath } : { kind: "typed" },
      jewelleryAck: true, acceptedSections: accepted,
      rejection: null,
    },
    events: [...b.events, { at: now, by: "customer", text: `Y2K-WED indemnity bond v${Y2K_BOND_VERSION} SIGNED by "${signerName}" — jewellery/valuables exclusion acknowledged` }],
  };
  const up = await saveOrThrow(sb, next);
  if (up.error) return NextResponse.json({ error: "SAVE_FAILED" }, { status: 500 });
  await opsNotify(`Y2K-WED bond SIGNED · ${b.id} · ${name} · "${signerName}" — review in BAGDROP OS → Y2K bond desk before pickup on ${b.date}.`, `Y2K bond signed · ${b.id}`, `ops:y2kbondsigned:${b.id}`);
  return NextResponse.json({ ok: true, bond: view(next) });
}

export const POST = retryOnConflict(handlePOST);
