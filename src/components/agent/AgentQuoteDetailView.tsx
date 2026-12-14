"use client";
import { Ref as Oref } from "@/components/ui/proto";
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "@/components/ui/Toaster";
import { api } from "@/lib/api";
import {
  Card,
  GhostButton,
  GoldButton,
  HeadingRef,
  LoadState,
  Modal,
  Ref,
  fieldCls,
  goldLinkCls,
  money,
  refText,
  useLoad,
  useConfirm,
  useOpenTripDocument
} from "./curatorUi";
import { DeskThreadModal, MessageDeskButton, announceMessagesChanged } from "./DeskThread";
import CuratorAgreementCard, { type CuratorAgreement } from "./CuratorAgreementCard";
import CuratorBreakdownTable, { type BreakdownRow } from "./CuratorBreakdownTable";
import { DECLINE_REASONS } from "@/lib/cancelReasons";
import type { DocumentType } from "@/lib/aviationContext";

/** The request as the Curator first sent it (shown inside the quote once quoted) */
interface SentRequest {
  id: string;
  ref: Ref;
  createdAt: string;
  tripType: string;
  legs: { n: number; from: string; to: string; date: string; time: string; pax?: number; aircraft: { categoryLabel?: string; category?: string; model?: string; why?: string } | null }[];
  pax: number;
  luggage: string;
  pets: { name?: string; species?: string; breed?: string; weightKg?: number; travels?: string }[];
  services: string[];
  notes: string;
  marginPct?: number | null;
}

const sentDay = (v?: string) => {
  if (!v) return "";
  const d = new Date(v.length === 10 ? `${v}T12:00:00` : v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" });
};
const sentStamp = (v?: string) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};

/** "Your original request": folded by default, so the quote stays the one thing to read */
function OriginalRequestCard({ request }: { request: SentRequest }) {
  const [openCard, setOpenCard] = useState(false);
  const route = request.legs.map((l) => `${l.from} → ${l.to}`).join(", ");
  const item = (label: string, value: React.ReactNode) => (
    <div>
      <div className="text-[12px] font-bold tracking-[0.08em] text-[#93A1B5] uppercase mb-1">{label}</div>
      <div className="text-[15px] text-white">{value || "—"}</div>
    </div>
  );
  return (
    <Card title="Your original request">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <span className="text-[15px] text-white">
          <span className="font-mono">{refText(request.ref)}</span>
          <span className="text-[#93A1B5]"> · sent {sentStamp(request.createdAt)} · {route} · {request.pax} pax</span>
        </span>
        <button
          type="button"
          className={goldLinkCls}
          onClick={() => setOpenCard((v) => !v)}
          aria-expanded={openCard}
          style={{ background: "none", border: 0, padding: 0, cursor: "pointer", font: "inherit" }}
        >
          {openCard ? "Hide" : "Show what you sent"}
        </button>
      </div>
      {openCard && (
        <div className="mt-4 space-y-4">
          <p className="text-[14px] text-[#93A1B5] m-0">
            This is the request as you first sent it. The quote above shows the trip as quoted now, including any changes agreed with the desk.
          </p>
          <div className="space-y-2">
            {request.legs.map((l) => (
              <div key={l.n} className="border border-[#263345] rounded-xl px-4 py-3">
                <div className="font-mono font-bold text-white text-[14px]">
                  Leg {l.n} · {l.from} → {l.to} · {sentDay(l.date)}
                  {l.time ? ` ${l.time} LT` : ""}
                </div>
                {l.aircraft && (
                  <div className="text-[14px] text-[#C7D0DC] mt-1">
                    {[l.aircraft.categoryLabel || l.aircraft.category, l.aircraft.model].filter(Boolean).join(" · ") || "Any aircraft"}
                    {l.aircraft.why ? <span className="text-[#93A1B5]"> — {l.aircraft.why}</span> : null}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {item("Passengers", request.pax)}
            {item("Luggage", request.luggage)}
            {item(
              "Pets",
              request.pets.length
                ? request.pets.map((p) => [p.name, p.species, p.breed, p.weightKg ? `${p.weightKg} kg` : "", p.travels].filter(Boolean).join(" · ")).join("; ")
                : "None"
            )}
            {item("Services", request.services.length ? request.services.join(", ") : "None")}
            {item("Margin set in the request", request.marginPct != null ? `${request.marginPct} %` : "—")}
            {item("Note to the desk", request.notes)}
          </div>
        </div>
      )}
    </Card>
  );
}

interface QuoteData {
  id: string;
  mongoId: string;
  ref: Ref;
  title: string;
  client: string;
  owner: string;
  departure: string;
  pax: number;
  expires: string;
  isExpired: boolean;
  flight: { route: string; aircraft: string; luggage: string; departs: string; arrives: string; services: string };
  legs?: {
    n: number;
    route: string;
    date: string;
    departs: string;
    arrives: string;
    pax: number;
    requestedPax?: number | null;
    aircraft: string;
    flightTime?: string;
    seats?: number | null;
    category?: string;
  }[];
  price: { net: number; marginPct: number; margin: number; client: number; currency: string };
  kind?: "single" | "options";
  options?: {
    letter: string;
    aircraft: string;
    category: string;
    year: number | null;
    seats: number | null;
    lavatory: boolean;
    image: string;
    sameAircraft: boolean;
    legs: { legNo: number; aircraft: string; category: string }[];
    clientTotal: number;
    curatorMarkup: number;
    currency: string;
    recommended: boolean;
    closed: boolean;
    aircraftText?: string;
    legPlan?: OptionLeg[];
  }[];
  chosenOption?: string | null;
  versions: { label: string; text: string; when: string; id: string }[];
  state: {
    confirmedAt: string | null;
    booked: boolean;
    tripHref: string | null;
    isLatest: boolean;
    latestHref: string;
    changesUsed: number;
    freeChangesLeft: number;
    recheck?: "pending" | "available" | "not_available" | null;
    agreementSent?: boolean;
    declined?: { at: string; reason: string; note: string; by: string } | null;
    signPath?: string | null;
  };
  agreement?: CuratorAgreement | null;
  breakdown?: BreakdownRow[] | null;
  request?: SentRequest | null;
}

/** One leg of an option as quoted: route, times, flying time and the aircraft flying it */
interface OptionLeg {
  n: number;
  route: string;
  date: string;
  pax: number;
  departs: string;
  arrives: string;
  dayOffset?: number;
  flightTime: string;
  minutes?: number | null;
  estimated?: boolean;
  aircraft: string;
  category: string;
  year: number | null;
  seats: number | null;
  lavatory: boolean;
  image: string;
}

const totalFlying = (legs: OptionLeg[]) => {
  const m = legs.reduce((a, l) => a + (Number(l.minutes) || 0), 0);
  if (!m) return "";
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
};

const Field = ({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) => (
  <div>
    <div className="text-[12px] font-bold tracking-[0.08em] text-[#93A1B5] uppercase mb-1.5">{label}</div>
    <div className={`text-[17px] text-white ${mono ? "font-mono" : ""}`}>{value || "—"}</div>
  </div>
);

export default function AgentQuoteDetailView({ quoteId }: { quoteId: string }) {
  const router = useRouter();
  const id = decodeURIComponent(quoteId);
  const { data: q, error, loading, reload } = useLoad<QuoteData>(() => api.curator.quote(id), [id]);
  const { open, busy } = useOpenTripDocument();
  const [asking, setAsking] = useState(false);
  // The client declines the quote: reason (required) and a note
  const [declining, setDeclining] = useState(false);
  const [declineReason, setDeclineReason] = useState("");
  const [declineNote, setDeclineNote] = useState("");
  const [changeText, setChangeText] = useState("");
  const [working, setWorking] = useState<"change" | "confirm" | string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string; newRequest?: boolean } | null>(null);
  const [messaging, setMessaging] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  // In-app confirmation (the browser's own box can be blocked, and the click then did nothing)
  const [ask, confirmEl] = useConfirm();
  // Opening the quote reads the desk's messages about it, so the Requests count drops
  const readKey = useRef("");
  const threadKey = q ? String((q as any).id || (q as any).mongoId || "") : "";
  useEffect(() => {
    if (!threadKey || readKey.current === threadKey) return;
    readKey.current = threadKey;
    api.curator
      .thread(threadKey)
      .then(() => announceMessagesChanged())
      .catch(() => undefined);
  }, [threadKey]);

  if (!q) {
    return (
      <div className="space-y-4">
        <Link href="/agent/requests" className={goldLinkCls}>
          ← My requests
        </Link>
        <LoadState loading={loading} error={error} onRetry={reload} />
      </div>
    );
  }

  const cur = q.price.currency;
  const sub = [q.client, q.owner, q.departure, q.pax ? `${q.pax} pax` : "", q.expires].filter(Boolean).join(" · ");

  const askChange = async () => {
    if (!changeText.trim()) return;
    setWorking("change");
    try {
      const res = await api.curator.askChange(q.id, changeText.trim());
      setAsking(false);
      setChangeText("");
      const left = res?.data?.freeChangesLeft ?? 0;
      toast(`Change request sent to the desk for ${refText(q.ref)}.`);
      setMessage({
        tone: "ok",
        text: `Sent to the desk. The revised quote shows here when it is ready. ${left} free change${left === 1 ? "" : "s"} left on this request.`
      });
      reload();
    } catch (err: any) {
      if (err?.code === "NEW_REQUEST_NEEDED") {
        setAsking(false);
        setMessage({ tone: "err", text: err.message, newRequest: true });
        toast(err.message, "error");
      } else {
        setMessage({ tone: "err", text: err?.message || "The change could not be sent." });
        toast(err?.message || "The change could not be sent.", "error");
      }
    } finally {
      setWorking(null);
    }
  };

  const confirm = async () => {
    if (!(await ask("The client agrees to this quote? The desk rechecks the aircraft before the contract goes out.", { title: "Client agrees", ok: "Yes, confirm" }))) return;
    setWorking("confirm");
    try {
      await api.curator.confirmQuote(q.id);
      setMessage({ tone: "ok", text: "Confirmed. The desk is rechecking the aircraft; the contract follows." });
      toast(`Client confirmation for ${refText(q.ref)} sent to the desk.`);
      reload();
    } catch (err: any) {
      setMessage({ tone: "err", text: err?.message || "The confirmation could not be sent." });
      toast(err?.message || "The confirmation could not be sent.", "error");
    } finally {
      setWorking(null);
    }
  };

  const locked = q.state.booked || Boolean(q.state.confirmedAt) || q.isExpired || !q.state.isLatest || Boolean(q.state.declined);

  // "Download client PDF" follows the stage (client change, Dec 2026): the charter agreement once the desk has sent it,
  // the quotation before that. An older version of the quote always gives its own quotation.
  const clientDoc: { bookingId: string; docType: DocumentType; name: string; ref: string } =
    q.state.isLatest && (q.agreement || q.state.agreementSent)
      ? { bookingId: q.agreement?.bookingId || q.id, docType: "charter_agreement", name: "Charter agreement", ref: q.agreement?.ref || "" }
      : { bookingId: q.id, docType: "quotation", name: "Quotation", ref: refText(q.ref) };
  const isOptions = q.kind === "options" && (q.options || []).length > 1;
  // The option whose details show: the one clicked, else the chosen, recommended or first open one
  const optList = q.options || [];
  const shown =
    optList.find((o) => o.letter === picked) ||
    optList.find((o) => o.letter === q.chosenOption) ||
    optList.find((o) => o.recommended && !o.closed) ||
    optList.find((o) => !o.closed) ||
    optList[0] ||
    null;

  // Options quote: choosing creates the next version with that option only (build pack §6 F6)
  const choose = async (letter: string) => {
    if (
      !(await ask(`Choose option ${letter} for your client? The desk rechecks that aircraft before the agreement goes out; the other options close.`, {
        title: `Choose option ${letter}`,
        ok: `Choose option ${letter}`
      }))
    )
      return;
    setWorking(`choose-${letter}`);
    try {
      const res = await api.curator.confirmQuote(q.id, letter);
      toast(`Option ${letter} sent to the desk.`);
      if (res?.data?.id) router.push(`/agent/quotes/${encodeURIComponent(res.data.id)}`);
      else reload();
    } catch (err: any) {
      setMessage({ tone: "err", text: err?.message || "The choice could not be sent." });
      toast(err?.message || "The choice could not be sent.", "error");
    } finally {
      setWorking(null);
    }
  };

  // One status line from the data (build pack §5)
  const statusLine = q.state.declined
    ? `Declined · ${q.state.declined.reason}`
    : q.state.booked
    ? "Booked"
    : q.state.agreementSent
      ? "Aircraft confirmed · send your client the signing link"
      : q.state.recheck === "not_available"
        ? "Not available · the desk is preparing a replacement"
        : q.state.confirmedAt
          ? `${q.chosenOption ? `Option ${q.chosenOption} chosen · ` : ""}Desk is rechecking availability`
          : q.isExpired
            ? "Expired · ask the desk to renew"
            : isOptions
              ? "Choose an option"
              : "Sent · waiting for your client";

  return (
    <div>
      {confirmEl}
      <div className="ph">
        <div>
          <div style={{ fontSize: 20 }}>
            <Oref value={refText(q.ref)} /> <span style={{ fontSize: 18 }}>· {q.title}</span>
          </div>
          <div className="s">{sub}</div>
        </div>
        <div className="acts">
          <MessageDeskButton onClick={() => setMessaging(true)} />
        </div>
      </div>

      <div className="status">
        <span className={`pill ${q.state.booked || q.state.agreementSent ? "ok" : "inf"}`}>{statusLine}</span>
        {q.state.agreementSent && !q.state.booked && (
          <span className="s">Send your client the signing link (Charter agreement, right), or upload the copy they signed. The desk then confirms the signed agreement and books the trip.</span>
        )}
        {q.state.booked && q.state.tripHref && (
          <Link className="btn p" style={{ marginLeft: "auto" }} href={q.state.tripHref}>
            Open trip
          </Link>
        )}
        {!q.state.isLatest && (
          <span className="s">
            A newer version exists ·{" "}
            <Link href={q.state.latestHref} className="link">
              open the latest
            </Link>
          </span>
        )}
      </div>

      <div className="grid2">
        <div className="space-y-6">
          {isOptions && (
            <Card title="Options">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {optList.map((o) => {
                  const on = shown?.letter === o.letter;
                  const photo = o.image || o.legPlan?.find((l) => l.image)?.image || "";
                  return (
                  <div
                    key={o.letter}
                    role="button"
                    tabIndex={0}
                    aria-pressed={on}
                    title={`Show the details of option ${o.letter}`}
                    onClick={() => setPicked(o.letter)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setPicked(o.letter);
                      }
                    }}
                    className={`opt ${o.recommended && !o.closed ? "rec" : ""}`}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                      opacity: o.closed ? 0.5 : 1,
                      cursor: "pointer",
                      outline: on ? "2px solid #C9A24A" : undefined,
                      outlineOffset: on ? 2 : undefined
                    }}
                  >
                    <div style={{ height: 90, borderRadius: 8, background: "#eef1f4", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }} className="mu">
                      {photo ? <img src={photo} alt={o.aircraft} className="w-full h-full object-cover" /> : "Photo follows"}
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="text-[17px] font-bold text-white">
                        Option {o.letter}
                        {o.recommended && <span className="pill gold" style={{ marginLeft: 8 }}>Recommended</span>}
                      </div>
                      {o.closed && <span className="text-[12px] text-[#93A1B5]">Not chosen</span>}
                    </div>
                    <div className="text-[15px] text-[#E8EDF3]">
                      {o.aircraftText || (o.sameAircraft ? o.aircraft : o.legs.map((l) => `Leg ${l.legNo}: ${l.aircraft}`).join(" · "))}
                    </div>
                    <div className="text-[13px] text-[#93A1B5]">
                      {(() => {
                        const plan = o.legPlan || [];
                        const names = new Set(plan.map((l) => l.aircraft).filter(Boolean));
                        if (plan.length > 1 && names.size > 1) return `${names.size} aircraft · ${totalFlying(plan) ? `${totalFlying(plan)} flying in all` : "leg by leg below"}`;
                        const first = plan[0];
                        return [
                          first?.category || o.category,
                          first?.year || o.year ? `built ${first?.year || o.year}` : "",
                          first?.seats || o.seats ? `${first?.seats || o.seats} seats` : "",
                          o.lavatory ? "Yes, enclosed lavatory" : "no lavatory"
                        ]
                          .filter(Boolean)
                          .join(" · ");
                      })()}
                    </div>
                    <div className="text-[13px]" style={{ color: on ? "#C9A24A" : "#93A1B5" }}>
                      {on ? "Details shown below" : "Click to see the details"}
                    </div>
                    <div className="flex items-baseline justify-between border-t border-white/[0.08] pt-3">
                      <span className="text-[14px] text-[#93A1B5]">Client price</span>
                      <span className="text-[19px] font-bold text-[#C9A24A]">{money(o.clientTotal, o.currency, 2)}</span>
                    </div>
                    <div className="flex items-baseline justify-between -mt-1">
                      <span className="text-[14px] text-[#93A1B5]">Your mark-up</span>
                      <span className="text-[15px] text-white">{money(o.curatorMarkup, o.currency, 2)}</span>
                    </div>
                    {!o.closed &&
                      (q.isExpired ? (
                        <GhostButton className="w-full" onClick={() => setMessaging(true)}>
                          Ask the desk to renew
                        </GhostButton>
                      ) : (
                        <span style={{ display: "block" }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                          <GoldButton className="w-full" disabled={locked || working !== null} onClick={() => choose(o.letter)}>
                            {working === `choose-${o.letter}` ? "Sending…" : `Choose option ${o.letter}`}
                          </GoldButton>
                        </span>
                      ))}
                  </div>
                  );
                })}
              </div>
            </Card>
          )}

          {isOptions && shown && (
            <Card title={`Option ${shown.letter} · leg by leg`}>
              <div className="space-y-4">
                {(shown.legPlan || []).map((l) => {
                  const short = l.seats && l.pax > l.seats;
                  return (
                    <div key={l.n} className="flex gap-3 items-start border-t border-white/10 pt-3 first:border-t-0 first:pt-0">
                      <div
                        style={{ width: 92, height: 60, borderRadius: 6, background: "#eef1f4", overflow: "hidden", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11 }}
                        className="mu"
                      >
                        {l.image ? <img src={l.image} alt={l.aircraft} className="w-full h-full object-cover" /> : "No photo"}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                          <span className="text-[15px] text-white font-semibold">
                            Leg {l.n} · <span className="font-mono">{l.route}</span>
                          </span>
                          <span className="text-[14px] text-white opacity-80">
                            {[
                              l.date,
                              l.departs && l.arrives ? `${l.departs} → ${l.arrives}${l.dayOffset ? ` (+${l.dayOffset})` : ""} LT` : l.departs ? `departs ${l.departs} LT` : ""
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </div>
                        <div className="text-[15px] text-[#E8EDF3] mt-1">{l.aircraft || "Aircraft to be confirmed"}</div>
                        <div className="text-[13px] text-[#93A1B5] mt-0.5">
                          {[
                            l.flightTime ? `${l.estimated ? "≈ " : ""}${l.flightTime} flying` : "",
                            l.category,
                            l.year ? `built ${l.year}` : "",
                            l.seats ? `${l.seats} seats` : "",
                            l.lavatory ? "Yes, enclosed lavatory" : "no lavatory",
                            `${l.pax} pax`
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          {short && (
                            <span className="pill warn" style={{ marginLeft: 6 }}>
                              {l.pax} pax · only {l.seats} seats
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {(shown.legPlan || []).length === 0 && <div className="text-[14px] text-[#93A1B5]">The legs of this option are not available.</div>}
              </div>
              <div className="border-t border-white/[0.08] mt-4 pt-3 space-y-1.5">
                {totalFlying(shown.legPlan || []) && (
                  <div className="flex justify-between text-[14px]">
                    <span className="text-[#93A1B5]">Flying time, all legs</span>
                    <span className="text-white">
                      {(shown.legPlan || []).some((l) => l.estimated) ? "≈ " : ""}
                      {totalFlying(shown.legPlan || [])}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-[14px]">
                  <span className="text-[#93A1B5]">Your mark-up</span>
                  <span className="text-white">{money(shown.curatorMarkup, shown.currency, 2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-bold text-white">Client price</span>
                  <span className="font-bold text-[#C9A24A]">{money(shown.clientTotal, shown.currency, 2)}</span>
                </div>
              </div>
              {(shown.legPlan || []).some((l) => l.estimated) && (
                <p className="text-[13px] text-[#93A1B5] mt-3 mb-0">≈ Flying times estimated for this aircraft; the desk confirms the exact times with the agreement.</p>
              )}
              {!shown.closed && !q.isExpired && (
                <div className="mt-4">
                  <GoldButton className="w-full" disabled={locked || working !== null} onClick={() => choose(shown.letter)}>
                    {working === `choose-${shown.letter}` ? "Sending…" : `Choose option ${shown.letter}`}
                  </GoldButton>
                </div>
              )}
            </Card>
          )}
          <Card title="Flight">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-5">
              <Field label="Route" value={q.flight.route} mono />
              <Field label="Aircraft" value={isOptions && shown ? `Option ${shown.letter}: ${shown.aircraftText || shown.aircraft}` : q.flight.aircraft} />
              <Field label="Luggage" value={q.flight.luggage} />
              {!(q.legs && q.legs.length > 1) && <Field label="Departs" value={q.flight.departs} />}
              {!(q.legs && q.legs.length > 1) && <Field label="Arrives" value={q.flight.arrives} />}
              <Field label="Services" value={q.flight.services} />
            </div>
            {q.legs && q.legs.length > 1 && !isOptions && (
              <div className="mt-5">
                {q.legs.map((l) => (
                  <div key={l.n} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-[15px] border-t border-white/10">
                    <span className="text-white">
                      Leg {l.n} · <span className="font-mono">{l.route}</span>
                    </span>
                    <span className="text-white opacity-70">
                      {[
                        l.date,
                        l.departs && l.arrives ? `${l.departs} → ${l.arrives} LT` : l.departs ? `${l.departs} LT` : "",
                        l.flightTime ? `${l.flightTime} flying` : "",
                        new Set((q.legs || []).map((x) => x.aircraft).filter(Boolean)).size > 1 ? l.aircraft : "",
                        `${l.pax} pax`
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      {l.requestedPax && l.requestedPax !== l.pax ? <span className="pill warn" style={{ marginLeft: 6 }}>changed by the desk · requested {l.requestedPax}</span> : null}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {!isOptions && (
          <Card title="Price">
            {q.breakdown && q.breakdown.length > 0 ? (
              <>
                <CuratorBreakdownTable rows={q.breakdown} currency={cur} total={q.price.margin} />
                <div className="row" style={{ marginTop: 8 }}>
                  <span>Client price</span>
                  <b>{money(q.price.client, cur, 2)}</b>
                </div>
              </>
            ) : (
            <div className="space-y-2.5 text-[17px]">
              <div className="flex justify-between">
                <span className="text-white">Net price to you</span>
                <span className="text-white">{money(q.price.net, cur, 2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white">Your margin {q.price.marginPct} %</span>
                <span className="text-white">{money(q.price.margin, cur, 2)}</span>
              </div>
              <div className="border-t border-white/[0.08] pt-3 flex justify-between">
                <span className="font-bold text-white">Client price</span>
                <span className="font-bold text-[#C9A24A]">{money(q.price.client, cur, 2)}</span>
              </div>
            </div>
            )}
            <p className="text-[15px] text-[#93A1B5] mt-4 mb-0">
              Operator name and company margin are never shown. The client PDF shows only the client price.
            </p>
          </Card>
          )}

          {q.request && <OriginalRequestCard request={q.request} />}

          <Card title="Versions">
            <div className="space-y-2.5">
              {q.versions.map((v) => (
                <div key={v.id} className="flex items-baseline justify-between gap-4 text-[17px]">
                  <span className="text-white">
                    <span className="font-mono">{v.label}</span> {v.text}
                  </span>
                  <span className="text-[15px] text-[#93A1B5] whitespace-nowrap">{v.when}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          {q.agreement && (
            <CuratorAgreementCard
              quoteId={q.id}
              agreement={q.agreement}
              opening={busy === "ca"}
              onOpenPdf={() => open("ca", q.agreement!.bookingId || q.id, "charter_agreement")}
              onChanged={reload}
            />
          )}
          <GhostButton
            className="w-full"
            disabled={busy !== null}
            onClick={() => open("pdf", clientDoc.bookingId, clientDoc.docType)}
          >
            {busy === "pdf" ? "Opening…" : `Download client PDF · ${clientDoc.name}`}
          </GhostButton>
          <GhostButton className="w-full" disabled={locked || asking} onClick={() => setAsking(true)}>
            Ask for a change
          </GhostButton>
          {q.state.booked ? (
            <GoldButton className="w-full" onClick={() => q.state.tripHref && router.push(q.state.tripHref)}>
              Booked · open trip
            </GoldButton>
          ) : isOptions ? null : (
            <GoldButton className="w-full" disabled={locked || working !== null} onClick={confirm}>
              {q.state.confirmedAt ? "Client confirmed ✓" : working === "confirm" ? "Sending…" : "Client agrees · confirm"}
            </GoldButton>
          )}
          {!q.state.booked && !q.state.declined && q.state.isLatest && !q.state.confirmedAt && (
            <GhostButton className="w-full" disabled={working !== null} onClick={() => setDeclining((v) => !v)}>
              Client declined
            </GhostButton>
          )}
          {declining && !q.state.declined && (
            <div className="rounded-xl border border-white/[0.1] p-4 space-y-3">
              <div className="text-[15px] font-semibold text-white">The client declined {refText(q.ref)}</div>
              <select className={fieldCls} value={declineReason} onChange={(e) => setDeclineReason(e.target.value)} data-plain>
                <option value="">Choose the reason</option>
                {DECLINE_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <textarea
                value={declineNote}
                onChange={(e) => setDeclineNote(e.target.value)}
                rows={3}
                placeholder="Note (optional), e.g. went with a cheaper turboprop"
                className={`${fieldCls} resize-none`}
              />
              <div className="flex justify-end gap-2">
                <GhostButton onClick={() => setDeclining(false)}>Back</GhostButton>
                <GoldButton
                  disabled={working !== null || !declineReason}
                  onClick={async () => {
                    setWorking("decline");
                    setMessage(null);
                    try {
                      await api.curator.declineQuote(q.id, { reason: declineReason, note: declineNote.trim() || undefined });
                      setDeclining(false);
                      setMessage({ tone: "ok", text: `Recorded: the client declined ${refText(q.ref)}. The desk was told.` });
                      reload();
                    } catch (e: any) {
                      setMessage({ tone: "err", text: e?.message || "It could not be saved." });
                    } finally {
                      setWorking(null);
                    }
                  }}
                >
                  {working === "decline" ? "Saving…" : "Record decline"}
                </GoldButton>
              </div>
            </div>
          )}
          {q.state.declined && (
            <p className="text-[14px] text-[#93A1B5] m-0">
              Declined · {q.state.declined.reason}
              {q.state.declined.note ? ` · ${q.state.declined.note}` : ""}. Ask the desk for a new quote if your client changes their mind.
            </p>
          )}
          <p className="text-[15px] text-[#93A1B5] leading-relaxed m-0">
            Confirming sends it to the desk, who recheck the aircraft is still available before the contract goes out. Nothing is final until the
            client signs the contract.
          </p>
          {asking && (
            <div className="rounded-xl border border-white/[0.1] p-4 space-y-3">
              <div className="text-[15px] font-semibold text-white">Ask for a change · {refText(q.ref)}</div>
              <p className="text-[14px] text-[#93A1B5] m-0">
                {q.state.freeChangesLeft > 0
                  ? `${q.state.freeChangesLeft} of 2 free changes left before signing. A third change is a new request.`
                  : "Both free changes are used. A further change is a new request."}
              </p>
              <textarea
                value={changeText}
                onChange={(e) => setChangeText(e.target.value)}
                rows={4}
                autoFocus
                placeholder="e.g. Depart at 14:15 instead of 12:00"
                className={`${fieldCls} resize-none`}
              />
              <div className="flex justify-end gap-2">
                <GhostButton onClick={() => setAsking(false)}>Cancel</GhostButton>
                <GoldButton onClick={askChange} disabled={working !== null || !changeText.trim()}>
                  {working === "change" ? "Sending…" : "Send to the desk"}
                </GoldButton>
              </div>
            </div>
          )}
          {message && (
            <div className={`text-[14px] ${message.tone === "ok" ? "text-[#6BD49E]" : "text-[#F08C8C]"}`}>
              {message.text}{" "}
              {message.newRequest && (
                <Link href="/agent/requests/new" className={goldLinkCls}>
                  New request
                </Link>
              )}
            </div>
          )}
        </div>
      </div>

      {messaging && <DeskThreadModal threadKey={q.id || q.mongoId} title={q.ref} onClose={() => setMessaging(false)} />}
    </div>
  );
}
