"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api, type CuratorChannel } from "@/lib/api";
import Oid from "@/components/ui/Oid";
import { DeskTabs, deskTh, EmptyRow, eur } from "./deskUi";

type Tab = "waiting" | "requests" | "quotes" | "trips";
type Data = { onRota: boolean; requests: CuratorChannel["requests"]; quotes: CuratorChannel["quotes"]; trips: CuratorChannel["trips"]; waiting?: CuratorChannel["waiting"] };

const TONE: Record<string, string> = { bad: "border-l-rose-500", warn: "border-l-amber-500", info: "border-l-slate-300" };

/**
 * Desk · Direct clients (build pack §8, F3): clients who come without a Curator (website, phone, desk).
 * Who sees them is set by the duty rota in Settings; an empty rota means every account manager.
 */
export default function DirectClientsView() {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("waiting");
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await api.curators.direct();
      setData(res.data);
      setError(null);
    } catch (err: any) {
      setError(err?.message || "Direct clients could not be loaded.");
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const q = query.trim().toLowerCase();
  const match = (...xs: (string | undefined)[]) => !q || xs.some((x) => String(x || "").toLowerCase().includes(q));
  const requests = useMemo(() => (data?.requests || []).filter((r) => match(r.ref, r.route, r.client, r.email)), [data, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const quotes = useMemo(() => (data?.quotes || []).filter((r) => match(r.ref, r.route, r.client)), [data, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const trips = useMemo(() => (data?.trips || []).filter((r) => match(r.ref, r.route, r.client)), [data, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const waiting = data?.waiting || [];

  return (
    <div className="space-y-5 max-w-6xl mx-auto pb-12">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight m-0">Direct clients</h1>
        <p className="text-[13px] text-slate-500 mt-1 m-0">Clients without a Curator: website requests and clients the desk serves itself.</p>
      </div>

      {error && !data && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-[13px] text-rose-700 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={load} className="underline">
            Try again
          </button>
        </div>
      )}
      {!data && !error && <div className="bg-white border border-slate-200 rounded-xl p-6 text-[13px] text-slate-400">Loading…</div>}

      {data && !data.onRota && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-[13px] text-slate-600">
          You are not on the duty rota for direct clients. A Super admin sets the rota in Settings → Users, roles and owners.
        </div>
      )}

      {data && data.onRota && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <DeskTabs
              tabs={[
                { key: "waiting", label: "Waiting on you", count: waiting.length, red: waiting.some((w) => w.tone === "bad") },
                { key: "requests", label: "Requests", count: data.requests.filter((r) => r.status === "New").length },
                { key: "quotes", label: "Quotes" },
                { key: "trips", label: "Trips" }
              ]}
              active={tab}
              onChange={setTab}
            />
            {tab !== "waiting" && (
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search client, route, reference…"
                className="w-full sm:w-64 bg-white border border-slate-200 rounded-lg px-3.5 py-2 text-[13px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-400"
              />
            )}
          </div>

          {tab === "waiting" && (
            <div className="space-y-2">
              {waiting.length === 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-[13px] text-slate-500">Nothing is waiting for direct clients.</div>
              )}
              {waiting
                .filter((w) => w.href !== "messages")
                .map((w, i) => (
                  <div key={i} className={`bg-white border border-slate-200 border-l-4 ${TONE[w.tone]} rounded-xl px-4 py-3 flex items-center justify-between gap-3`}>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-slate-900">{w.kind}</div>
                      <div className="text-[13px] text-slate-600 truncate">{w.detail}</div>
                    </div>
                    <button
                      type="button"
                      className="bg-white text-slate-800 border border-slate-200 text-[13px] font-semibold px-4 py-2 rounded-lg hover:bg-slate-50"
                      onClick={() => router.push(w.href)}
                    >
                      {w.action}
                    </button>
                  </div>
                ))}
            </div>
          )}

          {tab === "requests" && (
            <Table head={["Request", "Client", "Route", "Date", "Pax", "Deposit", "Status"]}>
              {requests.length === 0 && <EmptyRow cols={7} text={q ? "No request matches." : "No direct requests yet."} />}
              {requests.map((r) => (
                <tr key={r.ref + r.id} onClick={() => router.push(r.href)} className="hover:bg-slate-50/70 cursor-pointer">
                  <td className="px-4 py-3"><Oid id={r.ref} /></td>
                  <td className="px-4 py-3 text-slate-900">
                    <div className="font-semibold">{r.client || "—"}</div>
                    {r.email && <div className="text-[12px] text-slate-500">{r.email}</div>}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-900 whitespace-nowrap">{r.route}</td>
                  <td className="px-4 py-3 text-slate-900 whitespace-nowrap">{r.date}</td>
                  <td className="px-4 py-3 text-slate-900">{r.pax || "—"}</td>
                  <td className="px-4 py-3 text-slate-900 whitespace-nowrap">{r.deposit ? eur(r.deposit) : "—"}</td>
                  <td className="px-4 py-3">
                    <span className={`pill ${r.status === "New" ? "bg-amber-50 text-amber-800" : r.status === "Declined" ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-700"}`}>
                      {r.status}
                    </span>
                  </td>
                </tr>
              ))}
            </Table>
          )}

          {tab === "quotes" && (
            <Table head={["Quote", "Client", "Route", "State", "Total"]}>
              {quotes.length === 0 && <EmptyRow cols={5} text={q ? "No quote matches." : "No open direct quotes."} />}
              {quotes.map((x) => (
                <tr key={x.ref} onClick={() => router.push(x.href)} className="hover:bg-slate-50/70 cursor-pointer">
                  <td className="px-4 py-3"><Oid id={x.ref} /></td>
                  <td className="px-4 py-3 text-slate-900">{x.client || "—"}</td>
                  <td className="px-4 py-3 font-mono text-slate-900 whitespace-nowrap">{x.route}</td>
                  <td className="px-4 py-3 text-slate-900">{x.state}</td>
                  <td className="px-4 py-3 text-slate-900 text-right tabular-nums whitespace-nowrap">{x.total ? eur(x.total, x.currency) : "—"}</td>
                </tr>
              ))}
            </Table>
          )}

          {tab === "trips" && (
            <Table head={["Trip", "Client", "Route", "First flight", "Status", "Total"]}>
              {trips.length === 0 && <EmptyRow cols={6} text={q ? "No trip matches." : "No direct trips yet."} />}
              {trips.map((t) => (
                <tr key={t.ref} onClick={() => router.push(t.href)} className="hover:bg-slate-50/70 cursor-pointer">
                  <td className="px-4 py-3"><Oid id={t.ref} /></td>
                  <td className="px-4 py-3 text-slate-900">{t.client || "—"}</td>
                  <td className="px-4 py-3 font-mono text-slate-900 whitespace-nowrap">{t.route}</td>
                  <td className="px-4 py-3 text-slate-900 whitespace-nowrap">{t.firstFlight || "—"}</td>
                  <td className="px-4 py-3 text-slate-900">{t.status}</td>
                  <td className="px-4 py-3 text-slate-900 text-right tabular-nums whitespace-nowrap">{eur(t.total, t.currency)}</td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </div>
  );
}

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {head.map((h) => (
                <th key={h} className={`${deskTh} ${h === "Total" ? "text-right" : ""}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">{children}</tbody>
        </table>
      </div>
    </div>
  );
}
