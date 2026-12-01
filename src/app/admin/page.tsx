"use client";
import { useState } from "react";
import AdminShell, { type ModuleKey } from "./AdminShell";
import CapacityAndRoster from "./CapacityAndRoster";
import CommandCentre from "./CommandCentre";
import Clients from "./Clients";
import CRM from "./CRM";
import DataAndPrivacy from "./DataAndPrivacy";
import Drivers from "./Drivers";
import EventsAndBulk from "./EventsAndBulk";
import Executive from "./Executive";
import Operations from "./Operations";
import LiveTracking from "./LiveTracking";
import Weddings from "./Weddings";
import LeadImport from "./LeadImport";
import Reports from "./Reports";
import Exceptions from "./Exceptions";
import Finance from "./Finance";
import Flights from "./Flights";
import AirportDesk from "./AirportDesk";
import Inbox from "./Inbox";
import IdentityAndCompliance from "./IdentityAndCompliance";
import Y2kBondDesk from "./Y2kBondDesk";
import BookingWorkflow from "./BookingWorkflow";
import Integrations from "./Integrations";
import Inspector from "./Inspector";
import LRAndTrips from "./LRAndTrips";
import PartnersAndApi from "./PartnersAndApi";
import Pricing from "./Pricing";
import QuotesAndPayments from "./QuotesAndPayments";
import RulesAndNotifications from "./RulesAndNotifications";
import SecurityAndAudit from "./SecurityAndAudit";
import WhatsAppAutomation from "./WhatsAppAutomation";

/** Shipments hub — the Shipments inbox and the Quotes & payments desk,
 *  merged into ONE module as sub-tabs. Both render unchanged, so every
 *  field, action and share link of each survives the merge. */
function ShipmentsHub({ search, initial, openId, onOpenOps, onOpenModule }: { search: string; initial: "inbox" | "quotes"; openId?: string; onOpenOps?: () => void; onOpenModule?: (tab: string, bookingId: string) => void }) {
  const [sub, setSub] = useState<"inbox" | "quotes">(initial);
  /* "Open in quote desk" from the inbox: switch to the desk with that booking loaded */
  const [quoteId, setQuoteId] = useState<string | undefined>(undefined);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-1.5">
        {([["inbox", "Shipments inbox"], ["quotes", "Quotes & payments"]] as const).map(([k, n]) => (
          <button key={k} onClick={() => { setSub(k); setQuoteId(undefined); }}
            className={`cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${sub === k ? "text-white" : "hover:opacity-80"}`}
            style={sub === k ? { background: "var(--a-navy)" } : { background: "var(--a-surface-2)", color: "var(--a-muted)" }}>{n}</button>
        ))}
      </div>
      <div key={sub} className="anim-in">
        {sub === "inbox" && <Inbox search={search} openId={openId} onOpenQuote={(id) => { setQuoteId(id); setSub("quotes"); }} onOpenOps={onOpenOps} onOpenModule={onOpenModule} />}
        {sub === "quotes" && <QuotesAndPayments openId={quoteId} />}
      </div>
    </div>
  );
}

export default function AdminPage() {
  const [tab, setTab] = useState<ModuleKey>("cmd");
  const [search, setSearch] = useState("");
  // a booking another module asked to open (Weddings, Events) — cleared on any normal navigation
  const [openId, setOpenId] = useState("");
  const go = (k: ModuleKey) => { setOpenId(""); setTab(k); };
  const openBooking = (id: string) => { setOpenId(id); setSearch(id); setTab("ship"); };
  /** Booking Workflow's "open the right module for this booking" action —
   *  reuses the same openId/search handoff Weddings/EventsAndBulk already
   *  use, just to whichever tab the next action names, not only "ship". */
  const openInModule = (k: string, id: string) => { setOpenId(id); setSearch(id); setTab(k as ModuleKey); };

  return (
    <AdminShell tab={tab} setTab={go} search={search} onSearchChange={setSearch}>
      {tab === "cmd" && <CommandCentre openModule={(k) => go(k as ModuleKey)} />}
      {tab === "flow" && <BookingWorkflow onOpenModule={openInModule} />}
      {tab === "ship" && <ShipmentsHub search={search} initial="inbox" openId={openId} onOpenOps={() => go("opsx")} onOpenModule={openInModule} />}
      {/* the old Quotes & payments tab now lands inside Shipments, quotes sub-tab open */}
      {tab === "quote" && <ShipmentsHub search={search} initial="quotes" onOpenOps={() => go("opsx")} onOpenModule={openInModule} />}
      {tab === "lr" && <LRAndTrips search={search} />}
      {tab === "opsx" && <Operations />}
      {tab === "live" && <LiveTracking />}
      {tab === "insp" && <Inspector />}
      {tab === "dash" && <Executive openModule={(k) => go(k as ModuleKey)} />}
      {tab === "wed" && <Weddings onOpenBooking={openBooking} />}
      {tab === "cli" && <Clients />}
      {tab === "ads" && <LeadImport />}
      {tab === "wa" && <WhatsAppAutomation />}
      {tab === "rep" && <Reports />}
      {tab === "exc" && <Exceptions />}
      {tab === "evt" && <EventsAndBulk onOpenBooking={openBooking} />}
      {tab === "drv" && <Drivers />}
      {tab === "flt" && <Flights />}
      {tab === "apt" && <AirportDesk />}
      {tab === "cap" && <CapacityAndRoster />}
      {tab === "crm" && <CRM />}
      {tab === "price" && <Pricing />}
      {tab === "id" && <IdentityAndCompliance />}
      {tab === "y2kb" && <Y2kBondDesk />}
      {tab === "fin" && <Finance />}
      {tab === "part" && <PartnersAndApi />}
      {tab === "rules" && <RulesAndNotifications />}
      {tab === "integ" && <Integrations />}
      {tab === "sec" && <SecurityAndAudit />}
      {tab === "data" && <DataAndPrivacy />}
    </AdminShell>
  );
}
