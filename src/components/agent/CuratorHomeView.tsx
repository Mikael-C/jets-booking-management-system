"use client";

import React, { useMemo } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useAviation } from "@/lib/aviationContext";
import { LoadState, refText, useLoad, type Ref as RefParts } from "./curatorUi";
import { Ref } from "@/components/ui/proto";

/**
 * Curator portal · Home (prototype cHome): greeting, tier, "Your next steps" from the Curator's own quotes and
 * trips, and upcoming trips.
 */
type Row = {
  id: string;
  kind: "request" | "quote" | "trip";
  ref: RefParts;
  status: string;
  statusLabel: string;
  requestId: string | null;
  action: { label: string; href?: string } | null;
  deal?: { state: string; quoteId?: string; agreementRef?: RefParts };
  canConfirm?: boolean;
  canUploadSigned?: boolean;
  options?: number;
};
type TripRow = {
  token: string;
  ref: RefParts;
  route: string;
  flight: string;
  flightAt?: string | null;
  departure?: string | null;
  status: string;
  open: number | null;
  missingPassports: number;
};

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
};

export default function CuratorHomeView() {
  const router = useRouter();
  const { currentUser } = useAviation();
  const me = useLoad<{ name: string; tier: string }>(() => api.curator.me(), []);
  const reqs = useLoad<{ rows: Row[] }>(() => api.curator.requests(), []);
  const trips = useLoad<TripRow[]>(() => api.curator.trips(), []);

  const name = String(me.data?.name || currentUser?.name || "").split(" ")[0];
  const tier = me.data?.tier || "";

  const todo = useMemo(() => {
    const out: { text: string; ref: string; href: string; action: string }[] = [];
    (reqs.data?.rows || []).forEach((r) => {
      const href = r.deal?.quoteId ? `/agent/quotes/${encodeURIComponent(r.deal.quoteId)}` : r.requestId ? `/agent/requests/${encodeURIComponent(r.requestId)}` : r.action?.href || "";
      if (!href) return;
      const state = r.deal?.state || "";
      if (state === "agreement_sent")
        out.push({ text: "Agreement ready · send the signing link to your client", ref: r.deal?.agreementRef ? refText(r.deal.agreementRef) : refText(r.ref), href, action: "Open" });
      else if (state === "quoted" && r.canConfirm)
        out.push({ text: (r.options || 0) > 1 ? "Options ready · ask your client to choose" : "Quote ready · confirm with your client", ref: refText(r.ref), href, action: "Open" });
      else if (r.canUploadSigned) out.push({ text: "Upload the signed agreement", ref: refText(r.ref), href, action: "Open" });
    });
    (trips.data || []).forEach((t) => {
      if (t.status === "Cancelled" || t.status === "Flown") return;
      if (t.missingPassports > 0) out.push({ text: `Passport details missing (${t.missingPassports})`, ref: refText(t.ref), href: `/agent/trips/${encodeURIComponent(t.token)}`, action: "Open" });
      if (t.open && t.open > 0) out.push({ text: "Payment open · remind your client", ref: refText(t.ref), href: `/agent/trips/${encodeURIComponent(t.token)}`, action: "Open" });
    });
    return out;
  }, [reqs.data, trips.data]);

  const upcoming = useMemo(
    () =>
      (trips.data || [])
        .filter((t) => t.status !== "Cancelled" && t.status !== "Flown")
        .sort((a, b) => new Date(a.flightAt || a.departure || 0).getTime() - new Date(b.flightAt || b.departure || 0).getTime()),
    [trips.data]
  );
  const tone = (s: string) => (s === "Paid" ? "ok" : s === "Booked" ? "warn" : s === "Cancelled" ? "bad" : "gr");

  return (
    <>
      <h1 style={{ marginBottom: 6 }}>
        {greeting()}
        {name ? `, ${name}` : ""}
      </h1>
      <p className="s" style={{ marginTop: 0 }}>
        {tier ? `${tier} Curator` : "Curator"}
        {tier === "Founding" ? " · your requests and card-scan clients go to the desk" : ""}
      </p>
      <div className="grid2">
        <div className="card">
          <h2>Your next steps</h2>
          {reqs.loading && !reqs.data ? (
            <LoadState loading error={null} />
          ) : reqs.error && !reqs.data ? (
            <LoadState loading={false} error={reqs.error} onRetry={reqs.reload} />
          ) : todo.length ? (
            todo.map((t, i) => (
              <div className="row" key={i}>
                <div>
                  <div>{t.text}</div>
                  <Ref value={t.ref} />
                </div>
                <button type="button" className="btn p sm" onClick={() => router.push(t.href)}>
                  {t.action}
                </button>
              </div>
            ))
          ) : (
            <p className="s">Nothing waiting on you.</p>
          )}
        </div>
        <div className="card">
          <h2>Upcoming trips</h2>
          {trips.loading && !trips.data ? (
            <LoadState loading error={null} />
          ) : upcoming.length ? (
            upcoming.map((t) => (
              <div className="row" key={t.token} style={{ cursor: "pointer" }} onClick={() => router.push(`/agent/trips/${encodeURIComponent(t.token)}`)}>
                <div>
                  <Ref value={refText(t.ref)} />
                  <div className="s">{[t.route, t.flight].filter(Boolean).join(" · ")}</div>
                </div>
                <span className={`pill ${tone(t.status)}`}>{t.status}</span>
              </div>
            ))
          ) : (
            <p className="s">None yet.</p>
          )}
        </div>
      </div>
    </>
  );
}
