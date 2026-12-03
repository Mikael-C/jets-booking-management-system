"use client";
import { Ref as Oref } from "@/components/ui/proto";
import React, { useState } from "react";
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
  useOpenTripDocument
} from "./curatorUi";
import { DeskThreadModal, MessageDeskButton } from "./DeskThread";
import CuratorAgreementCard, { type CuratorAgreement } from "./CuratorAgreementCard";
import CuratorBreakdownTable, { type BreakdownRow } from "./CuratorBreakdownTable";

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
  legs?: { n: number; route: string; date: string; departs: string; arrives: string; pax: number; requestedPax?: number | null; aircraft: string }[];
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
    signPath?: string | null;
  };
  agreement?: CuratorAgreement | null;
  breakdown?: BreakdownRow[] | null;
}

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
  const [changeText, setChangeText] = useState("");
  const [working, setWorking] = useState<"change" | "confirm" | string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string; newRequest?: boolean } | null>(null);
  const [messaging, setMessaging] = useState(false);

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
    if (!window.confirm("Confirm that the client agrees to this quote? The desk rechecks the aircraft before the contract goes out.")) return;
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

  const locked = q.state.booked || Boolean(q.state.confirmedAt) || q.isExpired || !q.state.isLatest;
  const isOptions = q.kind === "options" && (q.options || []).length > 1;

  // Options quote: choosing creates the next version with that option only (build pack §6 F6)
  const choose = async (letter: string) => {
    if (!window.confirm(`Choose option ${letter} for your client? The desk rechecks that aircraft before the agreement goes out; the other options close.`)) return;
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
  const statusLine = q.state.booked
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
          <span className="s">Send your client the signing link (Charter agreement, right). Signing confirms the booking.</span>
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
                {(q.options || []).map((o) => (
                  <div key={o.letter} className={`opt ${o.recommended && !o.closed ? "rec" : ""}`} style={{ display: "flex", flexDirection: "column", gap: 8, opacity: o.closed ? 0.5 : 1 }}>
                    <div style={{ height: 90, borderRadius: 8, background: "#eef1f4", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }} className="mu">
                      {o.image ? <img src={o.image} alt={o.aircraft} className="w-full h-full object-cover" /> : "Photo follows"}
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="text-[17px] font-bold text-white">
                        Option {o.letter}
                        {o.recommended && <span className="pill gold" style={{ marginLeft: 8 }}>Recommended</span>}
                      </div>
                      {o.closed && <span className="text-[12px] text-[#93A1B5]">Not chosen</span>}
                    </div>
                    <div className="text-[15px] text-[#E8EDF3]">
                      {o.sameAircraft ? o.aircraft : o.legs.map((l) => `Leg ${l.legNo}: ${l.aircraft}`).join(" · ")}
                    </div>
                    <div className="text-[13px] text-[#93A1B5]">
                      {[o.category, o.year ? `built ${o.year}` : "", o.seats ? `${o.seats} seats` : "", o.lavatory ? "lavatory" : "no lavatory"].filter(Boolean).join(" · ")}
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
                        <GoldButton className="w-full" disabled={locked || working !== null} onClick={() => choose(o.letter)}>
                          {working === `choose-${o.letter}` ? "Sending…" : `Choose option ${o.letter}`}
                        </GoldButton>
                      ))}
                  </div>
                ))}
              </div>
            </Card>
          )}
          <Card title="Flight">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-5">
              <Field label="Route" value={q.flight.route} mono />
              <Field label="Aircraft" value={q.flight.aircraft} />
              <Field label="Luggage" value={q.flight.luggage} />
              {!(q.legs && q.legs.length > 1) && <Field label="Departs" value={q.flight.departs} />}
              {!(q.legs && q.legs.length > 1) && <Field label="Arrives" value={q.flight.arrives} />}
              <Field label="Services" value={q.flight.services} />
            </div>
            {q.legs && q.legs.length > 1 && (
              <div className="mt-5">
                {q.legs.map((l) => (
                  <div key={l.n} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-[15px] border-t border-white/10">
                    <span className="text-white">
                      Leg {l.n} · <span className="font-mono">{l.route}</span>
                    </span>
                    <span className="text-white opacity-70">
                      {[l.date, l.departs && l.arrives ? `${l.departs} → ${l.arrives} LT` : l.departs ? `${l.departs} LT` : "", `${l.pax} pax`]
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
          <GhostButton className="w-full" disabled={busy !== null} onClick={() => open("pdf", q.id, "quotation")}>
            {busy ? "Opening…" : "Download client PDF"}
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
