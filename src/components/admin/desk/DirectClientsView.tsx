"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, type CuratorChannel } from "@/lib/api";
import { Ref } from "@/components/ui/proto";
import NewDirectRequestModal from "./NewDirectRequestModal";

type Data = { onRota: boolean; requests: CuratorChannel["requests"]; quotes: CuratorChannel["quotes"]; trips: CuratorChannel["trips"]; waiting?: CuratorChannel["waiting"] };


/**
 * Desk · Direct clients (build pack §8, F3): clients who come without a Curator (website, phone, desk).
 * Who sees them is set by the duty rota in Settings; an empty rota means every account manager.
 */
export default function DirectClientsView() {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);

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

  const requests = data?.requests || [];
  const money = (n: number, cur?: string) => `${cur === "EUR" ? "€" : cur === "GBP" ? "£" : "$"} ${Number(n || 0).toLocaleString("en-GB")}`;
  const statusPill = (r: Data["requests"][number]) => {
    if (r.status === "New") return <span className="pill inf">New</span>;
    if (r.status === "Declined") return <span className="pill bad">Declined</span>;
    if (/chose|recheck/i.test(r.status)) return <span className="pill bad">Client chose · recheck</span>;
    if (/quot/i.test(r.status)) return <span className="pill warn">Quote sent to client</span>;
    return <span className="pill gr">{r.status}</span>;
  };

  return (
    <>
      <div className="ph">
        <h1>Direct clients</h1>
        <div className="acts">
          <span className="mu">From the website (with a deposit) or started by the desk. No Curator, no Curator mark-up.</span>
          <button type="button" className="btn p" onClick={() => setNewOpen(true)}>
            New request
          </button>
        </div>
      </div>

      {error && !data && (
        <div className="banner">
          {error}{" "}
          <span className="link" onClick={load}>
            Try again
          </span>
        </div>
      )}
      {!data && !error && <p className="mu">Loading…</p>}

      {data && !data.onRota && (
        <div className="card">You are not on the duty rota for direct clients. A Super admin sets the rota in Settings · Users, roles and owners.</div>
      )}

      {data && data.onRota && (
        <>
          <div className="card" style={{ padding: "4px 8px" }}>
            <table>
              <thead>
                <tr>
                  <th>Request</th>
                  <th>Client</th>
                  <th>Route</th>
                  <th>Source</th>
                  <th>Deposit</th>
                  <th>Owner</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {requests.length === 0 && (
                  <tr>
                    <td colSpan={7} className="s">
                      No direct requests yet.
                    </td>
                  </tr>
                )}
                {requests.map((r) => (
                  <tr key={r.ref + r.id} className="cl" onClick={() => router.push(r.href)}>
                    <td>
                      <Ref value={r.ref} />
                    </td>
                    <td>{r.client || "—"}</td>
                    <td>
                      {r.route}
                      {r.date ? ` · ${r.date}` : ""}
                    </td>
                    <td>{r.source && r.source !== "manual" ? r.source : r.deposit ? "Website" : "—"}</td>
                    <td>{r.deposit ? <span className="pill ok">{money(r.deposit, r.depositCurrency)} paid</span> : <span className="mu">None</span>}</td>
                    <td>{r.owner ? r.owner.split(" ")[0] : <span className="mu">Duty rota</span>}</td>
                    <td>{statusPill(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {(data.quotes || []).length > 0 && (
            <div className="card" style={{ padding: "4px 8px" }}>
              <h2 style={{ padding: "10px 6px 0" }}>Direct quotes and trips</h2>
              <table>
                <thead>
                  <tr>
                    <th>Quote</th>
                    <th>Client</th>
                    <th>Route</th>
                    <th>Status</th>
                    <th style={{ textAlign: "right" }}>Client total</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.quotes || []).map((q) => (
                    <tr key={q.ref + q.id} className="cl" onClick={() => router.push(q.href)}>
                      <td>
                        <Ref value={q.ref} />
                      </td>
                      <td>{q.client || "—"}</td>
                      <td>{q.route}</td>
                      <td>
                        <span className="pill gr">{q.state}</span>
                      </td>
                      <td style={{ textAlign: "right" }}>{q.total ? money(q.total, q.currency) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="card">
            <h2>How a direct request runs</h2>
            {[
              "Website form with route, dates, pax, contact; deposit paid by card. Request REQ-… created, source “Website”. Or the desk starts it (New request) for a client who phoned, emailed, wrote on WhatsApp, a personal contact or a referral: no deposit.",
              "Assigned to the desk owner on duty (rota in Settings). Overdue after 30 min like any request.",
              "Quote (single or options) sent to the client by email with a client link; no Curator mark-up.",
              "Client chooses on the client link → desk rechecks → agreement signed online.",
              "Deposit is credited on the first invoice; refunded if no aircraft is found.",
              "After booking, the client gets the same client trip page."
            ].map((t, i) => (
              <div className="row" key={i} style={{ justifyContent: "flex-start" }}>
                <span className="pill gr">{i + 1}</span>
                <span>{t}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {newOpen && (
        <NewDirectRequestModal
          onClose={() => {
            setNewOpen(false);
            load();
          }}
        />
      )}
    </>
  );
}
