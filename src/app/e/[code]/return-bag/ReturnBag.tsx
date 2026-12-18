"use client";
/** Standalone Y2K Wedding Return-Bag booking form (Udaipur -> Mumbai, one
 *  way). Same visual tokens as the desk/My Bags page. No sign-in, no event
 *  lookup on this page — but the submit (src/app/api/y2k/return-bag/route.ts)
 *  saves a real Y2K-WED booking the same way the full wedding wizard does,
 *  just for a single return-only guest, so it shows up in Weddings & events
 *  like any other guest's booking. */
import { useState, type FormEvent, type ReactNode } from "react";
import { withBase } from "@/lib/basePath";
import { Y2K_PROHIBITED_ITEMS, ALCOHOL_LINE } from "@/lib/y2kIndemnity";

const FONTS = "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;1,400&family=Inter:wght@400;500;600;700&display=swap";

const RET_DATES = ["16 Dec", "17 Dec", "18 Dec", "19 Dec"];
const RET_SLOTS = ["Before 9 AM", "9 AM–12 PM", "12–3 PM", "At checkout time"];

type FormState = {
  name: string; phone: string; whatsapp: string; email: string;
  hasOnwardBooking: "" | "yes" | "no"; onwardBookingId: string;
  pickupAddress: string; deliveryAddress: string;
  retDate: string; retSlot: string; totalBags: string; bagDetails: string;
  ackProhibited: boolean;
};
const fresh = (): FormState => ({
  name: "", phone: "", whatsapp: "", email: "",
  hasOnwardBooking: "", onwardBookingId: "",
  pickupAddress: "", deliveryAddress: "",
  retDate: "", retSlot: "", totalBags: "", bagDetails: "",
  ackProhibited: false,
});

function phoneOk(v: string) { return /^[6-9]\d{9}$/.test(v.replace(/\D/g, "")); }

function errorsFor(f: FormState): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.name.trim()) e.name = "Required";
  if (!phoneOk(f.phone)) e.phone = "Enter a valid 10-digit mobile number";
  if (f.whatsapp && !phoneOk(f.whatsapp)) e.whatsapp = "Enter a valid 10-digit number";
  if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) e.email = "Enter a valid email";
  if (!f.hasOnwardBooking) e.hasOnwardBooking = "Please choose one";
  if (!f.pickupAddress.trim()) e.pickupAddress = "Required";
  if (!f.deliveryAddress.trim()) e.deliveryAddress = "Required";
  if (!f.retDate) e.retDate = "Choose a date";
  if (!f.retSlot) e.retSlot = "Choose a time";
  const n = parseInt(f.totalBags, 10);
  if (!n || n < 1 || n > 50) e.totalBags = "Enter a number between 1 and 50";
  if (!f.ackProhibited) e.ackProhibited = "Please acknowledge this";
  return e;
}

export default function ReturnBag() {
  const [f, setF] = useState<FormState>(fresh());
  const [touched, setTouched] = useState(false);
  const [sending, setSending] = useState(false);
  const [serverErr, setServerErr] = useState("");
  const [reference, setReference] = useState<string | null>(null);

  const errors = errorsFor(f);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setTouched(true);
    setServerErr("");
    if (Object.keys(errorsFor(f)).length) return;
    setSending(true);
    try {
      const res = await fetch("/api/y2k/return-bag", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(f),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setServerErr(data.error || "Could not save your request. Please try again."); return; }
      setReference(data.reference || "received");
    } catch {
      setServerErr("Could not reach Bagdrop. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  if (reference) {
    return (
      <div className="rb">
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="stylesheet" href={FONTS} />
        <SiteHeader />
        <div className="rb-wrap">
          <div className="rb-card rb-done">
            <div className="rb-eyebrow">Request received</div>
            <h1>We&rsquo;ve got your return-bag request</h1>
            <p className="rb-ref">Reference: <b>{reference}</b></p>
            <p>This is <b>not a confirmed booking yet</b> — our team will review it and WhatsApp/call you to confirm pickup timing. There is nothing to pay here.</p>
            <button type="button" className="rb-btn rb-btn-ghost" onClick={() => { setF(fresh()); setReference(null); setTouched(false); }}>
              Submit another request
            </button>
          </div>
        </div>
        <SiteFooter />
      </div>
    );
  }

  return (
    <div className="rb">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="stylesheet" href={FONTS} />
      <SiteHeader />
      <div className="rb-wrap">
        <header className="rb-head">
          <div className="rb-eyebrow">Y2K Wedding · Return Journey</div>
          <h1>Return Bag Service</h1>
          <p>Udaipur → Mumbai, one way. Open to every Y2K wedding guest — whether or not you booked the onward luggage pickup.</p>
        </header>

        <div className="rb-card rb-facts">
          <div><span className="rb-label">Route</span><span>Taj Aravali, Udaipur → Mumbai</span></div>
          <div><span className="rb-label">Eligibility</span><span>All guests — onward booking optional</span></div>
          <div><span className="rb-label">Pricing</span><span>Confirmed by our team, not shown here</span></div>
        </div>

        <form className="rb-card" onSubmit={submit}>
          <h2>Book your return pickup</h2>
          <p className="rb-sub">One request per guest. We&rsquo;ll confirm pickup timing and pricing with you directly.</p>

          <Field label="Full name" error={touched ? errors.name : undefined}>
            <input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Full name" />
          </Field>
          <div className="rb-row2">
            <Field label="Mobile number" error={touched ? errors.phone : undefined}>
              <input value={f.phone} onChange={(e) => set("phone", e.target.value)} placeholder="10-digit number" inputMode="numeric" />
            </Field>
            <Field label="WhatsApp number (if different)" error={touched ? errors.whatsapp : undefined}>
              <input value={f.whatsapp} onChange={(e) => set("whatsapp", e.target.value)} placeholder="Leave blank if same as mobile" inputMode="numeric" />
            </Field>
          </div>
          <Field label="Email (optional)" error={touched ? errors.email : undefined}>
            <input value={f.email} onChange={(e) => set("email", e.target.value)} placeholder="your@email.com" type="email" />
          </Field>

          <Field label="Do you have an existing onward booking?" error={touched ? errors.hasOnwardBooking : undefined}>
            <div className="rb-choice">
              <label><input type="radio" name="hob" checked={f.hasOnwardBooking === "yes"} onChange={() => set("hasOnwardBooking", "yes")} /> Yes</label>
              <label><input type="radio" name="hob" checked={f.hasOnwardBooking === "no"} onChange={() => set("hasOnwardBooking", "no")} /> No</label>
            </div>
          </Field>
          {f.hasOnwardBooking === "yes" && (
            <Field label="Onward booking ID (optional)">
              <input value={f.onwardBookingId} onChange={(e) => set("onwardBookingId", e.target.value)} placeholder="e.g. Y2K-F012 — leave blank if unsure" />
            </Field>
          )}

          <Field label="Udaipur pickup address / location" error={touched ? errors.pickupAddress : undefined}>
            <textarea value={f.pickupAddress} onChange={(e) => set("pickupAddress", e.target.value)} placeholder="Taj Aravali, room number if known" rows={2} />
          </Field>
          <Field label="Mumbai delivery address" error={touched ? errors.deliveryAddress : undefined}>
            <textarea value={f.deliveryAddress} onChange={(e) => set("deliveryAddress", e.target.value)} placeholder="Full address with pincode" rows={2} />
          </Field>

          <div className="rb-row2">
            <Field label="Pickup date" error={touched ? errors.retDate : undefined}>
              <select value={f.retDate} onChange={(e) => set("retDate", e.target.value)}>
                <option value="">Choose a date</option>
                {RET_DATES.map((d) => <option key={d} value={d}>{d} 2026</option>)}
              </select>
            </Field>
            <Field label="Pickup time" error={touched ? errors.retSlot : undefined}>
              <select value={f.retSlot} onChange={(e) => set("retSlot", e.target.value)}>
                <option value="">Choose a time</option>
                {RET_SLOTS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
          </div>

          <Field label="Total bag count" error={touched ? errors.totalBags : undefined}>
            <input value={f.totalBags} onChange={(e) => set("totalBags", e.target.value)} placeholder="e.g. 2" inputMode="numeric" />
          </Field>
          <Field label="Bag details / special instructions (optional)">
            <textarea value={f.bagDetails} onChange={(e) => set("bagDetails", e.target.value)} placeholder="Sizes, fragile items, anything we should know" rows={2} />
          </Field>

          <div className="rb-prohibited">
            <div className="rb-label">Please don&rsquo;t pack these in your bags</div>
            <ul>{Y2K_PROHIBITED_ITEMS.map((i) => <li key={i}>{i}</li>)}</ul>
            <p className="rb-alcohol">{ALCOHOL_LINE}</p>
            <label className="rb-ack">
              <input type="checkbox" checked={f.ackProhibited} onChange={(e) => set("ackProhibited", e.target.checked)} />
              I confirm none of the above items are packed in my bags.
            </label>
            {touched && errors.ackProhibited && <div className="rb-err">{errors.ackProhibited}</div>}
          </div>

          {serverErr && <div className="rb-err rb-err-banner">{serverErr}</div>}

          <button type="submit" className="rb-btn" disabled={sending}>
            {sending ? "Sending…" : "Submit request"}
          </button>
        </form>

        <a className="rb-back" href={withBase("/e/y2k")}>← Back to the Y2K wedding desk</a>
      </div>
      <SiteFooter />
    </div>
  );
}

function SiteHeader() {
  return (
    <header className="rb-sitehead-bg">
      <div className="rb-sitehead">
        <a className="rb-sitehead-logo" href={withBase("/e/y2k")}>
          <img src={withBase("/logo-white.png")} alt="Bagdrop" />
          <span>Y2K Wedding</span>
        </a>
        <nav className="rb-sitehead-links" aria-label="Main">
          <a href={withBase("/e/y2k#celebration")}>Celebration</a>
          <a href={withBase("/e/y2k#destination")}>Destination</a>
          <a href={withBase("/e/y2k#travel")}>Travel</a>
          <a href={withBase("/e/y2k/my")}>My Bags</a>
          <a className="rb-sitehead-current" aria-current="page" href={withBase("/e/y2k/return-bag")}>Return Bag</a>
          <a className="rb-sitehead-pill" href={withBase("/e/y2k/my")}>Bookings Closed</a>
        </nav>
      </div>
    </header>
  );
}

function SiteFooter() {
  return (
    <footer className="rb-sitefoot">
      <img src={withBase("/logo-white.png")} alt="Bagdrop" />
      <div className="rb-foot-n">Yashna · Yash</div>
      <div className="rb-foot-d">17 & 18 DECEMBER 2026 · UDAIPUR</div>
      <div className="rb-foot-h">#Y2K</div>
      <div className="rb-foot-base">Luggage handled by Bagdrop · Bag. Box. Delivered.</div>
    </footer>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="rb-field">
      <span className="rb-label">{label}</span>
      {children}
      {error && <span className="rb-err">{error}</span>}
    </label>
  );
}

const CSS = `
.rb{--cream:#F4EEE4;--paper:#FBF8F2;--card:#FFFFFF;--ink:#2B2620;--body:#5A5145;--label:#6B5A3E;--stone:#8A8172;--line:#E0D5C2;--line-2:#EDE5D6;
  --forest:#2A3329;--forest-2:#24291F;--on-dark:#F4EEE4;--gold:#C8A96E;--sand:#E8CE9A;--ok:#4E6B3F;--warn:#A8742A;--err:#A4452C;
  --serif:"Cormorant Garamond",serif;--sans:"Inter",system-ui,sans-serif;
  min-height:100vh;background:var(--cream);color:var(--ink);font:400 15px/1.55 var(--sans)}
.rb-sitehead-bg{background:var(--forest-2)}
.rb-sitehead{padding:14px 20px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;max-width:1180px;margin:0 auto}
.rb-sitehead-logo{display:flex;align-items:center;gap:10px;text-decoration:none;flex-shrink:0}
.rb-sitehead img{height:28px;width:auto;opacity:.95}
.rb-sitehead-logo span{font:600 13px/1 var(--sans);letter-spacing:.08em;text-transform:uppercase;color:var(--on-dark)}
.rb-sitehead-links{display:flex;align-items:center;gap:22px;flex-wrap:wrap;font:500 11.5px/1 var(--sans);letter-spacing:.1em;text-transform:uppercase}
.rb-sitehead-links a{color:rgba(244,238,228,.75);text-decoration:none;transition:color .2s ease}
.rb-sitehead-links a:hover{color:var(--gold)}
.rb-sitehead-current{color:var(--on-dark)!important;font-weight:700}
.rb-sitehead-pill{border:1px solid rgba(244,238,228,.5);padding:7px 16px;border-radius:999px;color:var(--on-dark)!important}
.rb-sitehead-pill:hover{background:var(--gold);border-color:var(--gold);color:var(--forest-2)!important}
.rb-wrap{max-width:640px;margin:0 auto;padding:40px 20px 80px}
.rb-sitefoot{background:var(--forest-2);color:var(--on-dark);text-align:center;padding:48px 20px 32px}
.rb-sitefoot img{display:block;margin:0 auto 20px;height:48px;width:auto;opacity:.95}
.rb-foot-n{font:italic 500 28px/1.1 var(--serif);margin:0 0 6px}
.rb-foot-d{font-size:11px;letter-spacing:.2em;color:rgba(244,238,228,.6)}
.rb-foot-h{color:var(--gold);letter-spacing:.16em;margin-top:6px;font-size:13px}
.rb-foot-base{border-top:1px solid rgba(244,238,228,.1);margin-top:24px;padding-top:16px;font-size:12px;color:rgba(244,238,228,.5)}
.rb-head{text-align:center;margin-bottom:28px}
.rb-eyebrow{font:600 11px/1 var(--sans);letter-spacing:.14em;text-transform:uppercase;color:var(--gold);margin-bottom:10px}
.rb-head h1{font:500 40px/1.1 var(--serif);margin:0 0 10px;color:var(--forest)}
.rb-head p{color:var(--body);margin:0;font-size:15px}
.rb-card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:24px;margin-bottom:18px}
.rb-facts{display:flex;flex-wrap:wrap;gap:18px;justify-content:space-between}
.rb-facts > div{display:flex;flex-direction:column;gap:4px;flex:1 1 160px}
.rb-facts .rb-label{font-size:11px}
.rb-card h2{font:500 24px/1.2 var(--serif);margin:0 0 4px;color:var(--forest)}
.rb-sub{color:var(--stone);margin:0 0 20px;font-size:13.5px}
.rb-field{display:block;margin-bottom:16px}
.rb-label{display:block;font:600 11px/1 var(--sans);letter-spacing:.06em;text-transform:uppercase;color:var(--label);margin-bottom:6px}
.rb input[type=text],.rb input:not([type=radio]):not([type=checkbox]),.rb textarea,.rb select{
  width:100%;border:1px solid var(--line);border-radius:10px;padding:11px 13px;font:400 15px/1.4 var(--sans);color:var(--ink);background:var(--paper);box-sizing:border-box}
.rb textarea{resize:vertical}
.rb-row2{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media (max-width:520px){.rb-row2{grid-template-columns:1fr}}
.rb-choice{display:flex;gap:20px}
.rb-choice label{display:flex;align-items:center;gap:6px;font-size:14px}
.rb-err{display:block;color:var(--err);font-size:12.5px;margin-top:4px}
.rb-err-banner{background:#FBEAE6;border:1px solid var(--err);border-radius:10px;padding:10px 12px;margin-bottom:14px}
.rb-prohibited{background:var(--paper);border:1px solid var(--line-2);border-radius:12px;padding:16px;margin:8px 0 18px}
.rb-prohibited ul{margin:8px 0;padding-left:18px;columns:2;font-size:13.5px;color:var(--body)}
.rb-alcohol{font-size:13px;color:var(--warn);margin:4px 0 10px;font-weight:600}
.rb-ack{display:flex;align-items:flex-start;gap:8px;font-size:13.5px;color:var(--ink)}
.rb-btn{width:100%;background:var(--forest);color:var(--on-dark);border:none;border-radius:999px;padding:14px;font:600 14px/1 var(--sans);letter-spacing:.04em;cursor:pointer}
.rb-btn:disabled{opacity:.6;cursor:default}
.rb-btn-ghost{background:transparent;color:var(--forest);border:1px solid var(--forest);margin-top:16px}
.rb-back{display:block;text-align:center;color:var(--stone);font-size:13px;text-decoration:none;margin-top:10px}
.rb-done h1{margin-top:4px}
.rb-ref{font-size:15px}
`;
