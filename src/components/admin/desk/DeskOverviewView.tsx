"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAviation } from "@/lib/aviationContext";
import { api } from "@/lib/api";
import { Ref, Pill, Seg, eur, toneOf, Loading, inChannel, type Tone } from "@/components/ui/proto";

/**
 * Desk overview (prototype "overview"): Waiting on you (most urgent first), Flights today and next days,
 * Money this month. Everyone/Mine filters the tasks; Today/Next 24 h filters the flights.
 * Data: GET /api/dashboard/overview (scoped to the user's Curators; tasks include unanswered messages,
 * direct requests and, for the MD, payouts to authorise).
 */

type Task = {
  id: string;
  kind?: string;
  sev?: string;
  badgeVariant?: string;
  title: string;
  detail?: string;
  code?: string;
  urgency?: string;
  ago?: string;
  shortBadge?: string;
  linkText?: string;
  linkTextShort?: string;
  linkUrl: string;
  isMine?: boolean;
  category?: string;
  curator?: string;
  curatorName?: string;
  curatorTier?: string;
  curatorId?: string;
  direct?: boolean;
  forMd?: boolean;
};

type Flight = {
  id: string;
  time: string;
  code: string;
  version?: string;
  route: string;
  leg?: string;
  dateLabel?: string;
  badgeText: string;
  badgeVariant: string;
  tripId: string;
  curator?: string;
  agentEmail?: string;
};

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
};

// "Changes not yet sent in a brief · TRI-AB123" → kind "Changes not yet sent in a brief", rest "TRI-AB123"
function split(t: Task) {
  const parts = String(t.title || "").split(" · ");
  if (t.kind) return { kind: t.kind, text: t.category === "request" ? t.detail || t.title : t.title };
  if (parts.length > 1) return { kind: parts[0], text: parts.slice(1).join(" · ") };
  return { kind: t.category ? t.category[0].toUpperCase() + t.category.slice(1) : "Task", text: t.title };
}

const toneFor = (t: Task, kind: string): Tone => {
  if (t.sev) return t.sev as Tone;
  if (/^new request/i.test(kind)) return "inf";
  if (/overdue|recheck|not available/i.test(kind)) return "bad";
  if (/change/i.test(kind)) return "warn";
  if (/waiting for client|signature/i.test(kind)) return "gr";
  return toneOf(t.badgeVariant);
};

const actionLabel = (t: Task) => String(t.linkTextShort || t.linkText || "Open").replace(/\s*→\s*$/, "") || "Open";

export default function DeskOverviewView() {
  const { currentUser } = useAviation();
  const [who, setWho] = useState<"everyone" | "mine">("everyone");
  const [when, setWhen] = useState<"today" | "next_24h">("today");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [flights, setFlights] = useState<Flight[]>([]);
  const [money, setMoney] = useState<any>(null);
  const [state, setState] = useState<"loading" | "ready" | "offline">("loading");

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res: any = await api.dashboard.getOverview({ timeframe: when, assignee: who });
        if (!alive) return;
        if (res?.data && !res.offline) {
          setTasks(res.data.needsAction?.items || []);
          setFlights(res.data.flights?.items || []);
          setMoney(res.data.financialHealth || null);
          setState("ready");
        } else setState((s) => (s === "ready" ? s : "offline"));
      } catch {
        if (alive) setState((s) => (s === "ready" ? s : "offline"));
      }
    };
    load();
    const timer = window.setInterval(load, 60000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [who, when]);

  const first = String(currentUser?.name || "").split(" ")[0];
  const role = String((currentUser as any)?.role || "");
  const seesMoney = role !== "operations";
  const month = useMemo(() => new Date().toLocaleDateString("en-GB", { month: "long" }), []);

  const curatorLine = (t: Task) => {
    if (t.forMd) return <div className="mu">{t.detail || "For you as MD · per Curator agreement"}</div>;
    if (t.direct) return <div className="mu">Direct client · website</div>;
    const name = t.curatorName || t.curator;
    if (!name || name === "Desk") return null;
    return (
      <div className="mu">
        {t.curatorTier ? `${t.curatorTier} Curator · ` : "Curator · "}
        {t.curatorId ? (
          <Link className="link" href={`/curators/${encodeURIComponent(t.curatorId)}`}>
            {name}
          </Link>
        ) : (
          name
        )}
      </div>
    );
  };

  return (
    <>
      <div className="ph">
        <h1>
          {greeting()}
          {first ? `, ${first}` : ""}
        </h1>
        <div className="acts">
          <Seg
            value={who}
            onChange={setWho}
            options={[
              { key: "everyone", label: "Everyone" },
              { key: "mine", label: "Mine" }
            ]}
          />
          <Seg
            value={when}
            onChange={setWhen}
            options={[
              { key: "today", label: "Today" },
              { key: "next_24h", label: "Next 24 h" }
            ]}
          />
        </div>
      </div>

      {state === "offline" && (
        <div className="banner">
          <b>Could not reach the server.</b> The overview refreshes every minute; it fills in as soon as the connection is back.
        </div>
      )}

      <div className="grid2">
        <div className="card">
          <h2>
            Waiting on you <span className="mu">· {tasks.length} · most urgent first</span>
          </h2>
          {state === "loading" ? (
            <Loading />
          ) : tasks.length ? (
            tasks.map((t) => {
              const { kind, text } = split(t);
              const when = t.ago || t.shortBadge || t.urgency || "";
              return (
                <div className="row" key={t.id}>
                  <div style={{ minWidth: 0 }}>
                    <div>
                      <Pill tone={toneFor(t, kind)}>{kind}</Pill> {when ? <span className="mu">{when}</span> : null}
                    </div>
                    <div style={{ marginTop: 4 }}>{/^[A-Z]{2,4}-[A-Z0-9]+(-\d{1,3}){0,2}$/i.test(text) ? <Ref value={text} /> : text}</div>
                    {curatorLine(t)}
                  </div>
                  <Link className="btn sm" href={inChannel(t.linkUrl, t.curatorId)}>
                    {actionLabel(t)}
                  </Link>
                </div>
              );
            })
          ) : (
            <p className="s">Nothing waiting.</p>
          )}
        </div>

        <div>
          <div className="card">
            <h2>Flights · {when === "today" ? "today" : "today and next 24 h"}</h2>
            {state === "loading" ? (
              <Loading />
            ) : flights.length ? (
              flights.map((f) => (
                <div className="row" key={f.id}>
                  <div className="m" style={{ width: 44 }}>
                    {f.time || "—"}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Link href={`/trips/${encodeURIComponent(f.tripId)}`} style={{ color: "inherit", textDecoration: "none" }}>
                      <Ref value={`${f.code}${f.version ? `-${f.version}` : ""}`} />
                    </Link>
                    <div className="s">
                      {[f.leg ? f.leg.replace(/^leg/, "Leg") : "", f.route, f.dateLabel].filter(Boolean).join(" · ")}
                      {f.curator ? (
                        <>
                          {" · "}
                          {f.agentEmail ? (
                            <Link className="link" href={`/curators/${encodeURIComponent(f.agentEmail)}`}>
                              {f.curator}
                            </Link>
                          ) : (
                            f.curator
                          )}
                        </>
                      ) : null}
                    </div>
                  </div>
                  <Pill tone={toneOf(f.badgeVariant)}>{f.badgeText}</Pill>
                </div>
              ))
            ) : (
              <p className="s">No flights {when === "today" ? "today" : "in the next 24 hours"}.</p>
            )}
          </div>

          {seesMoney && money && (
            <div className="card">
              <h2>Money · {month}</h2>
              <div className="money-stats">
                {[
                  { key: "unpaid", label: "Unpaid", v: money.unpaid, sub: money.unpaid?.label, red: false },
                  { key: "overdue", label: "Overdue", v: money.overdue, sub: money.overdue?.count ? money.overdue?.label : "nothing overdue", red: true },
                  { key: "margin", label: "Margin", v: money.companyMargin, sub: money.companyMargin?.compareText, red: false }
                ].map((x) => {
                  const amount = Number(x.v?.amount) || 0;
                  return (
                    <Link key={x.key} className="stat" href={x.v?.link || "/payments"} style={{ color: "inherit", textDecoration: "none" }} title={`${x.label} · ${eur(amount)}`}>
                      <span className="s">{x.label}</span>
                      <b style={{ color: x.red && amount > 0 ? "var(--red)" : undefined }}>{eur(amount)}</b>
                      {x.sub ? <span className="mu">{x.sub}</span> : null}
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
