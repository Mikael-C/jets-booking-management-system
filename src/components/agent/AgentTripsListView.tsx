"use client";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { LoadState, money, refText, useLoad, type Ref } from "./curatorUi";
import { Ref as Oref } from "@/components/ui/proto";
import { DeskThreadModal, MessageDeskButton } from "./DeskThread";

interface TripRow {
  token: string;
  ref: Ref;
  title: string;
  client: string;
  route: string;
  flight: string;
  status: "Booked" | "Paid" | "Flown" | "Cancelled";
  price: number;
  currency: string;
  open: number | null;
  missingPassports: number;
  threadKey?: string;
  unread?: number;
}

const tone = (s: TripRow["status"]) => (s === "Cancelled" ? "red" : s === "Flown" ? "grey" : "green");

export default function AgentTripsListView() {
  const router = useRouter();
  const { data, error, loading, reload } = useLoad<TripRow[]>(() => api.curator.trips(), []);
  const [messaging, setMessaging] = useState<TripRow | null>(null);

  // Unread desk replies change when a conversation is opened or answered
  useEffect(() => {
    const onChange = () => reload();
    window.addEventListener("curator-messages-changed", onChange);
    return () => window.removeEventListener("curator-messages-changed", onChange);
  }, [reload]);

  return (
    <div>
      <div className="ph">
        <h1>Trips</h1>
      </div>
      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : (
        <div className="card" style={{ padding: "4px 8px" }}>
          <table>
            <thead>
              <tr>
                <th>Trip</th>
                <th>Client</th>
                <th>Route</th>
                <th>First flight</th>
                <th>Status</th>
                <th style={{ textAlign: "right" }}>Open</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.length === 0 && (
                <tr>
                  <td colSpan={7} className="s">
                    No trips yet.
                  </td>
                </tr>
              )}
              {data.map((t) => (
                <tr key={t.token} className="cl" onClick={() => router.push(`/agent/trips/${t.token}`)}>
                  <td>
                    <Oref value={refText(t.ref)} />
                  </td>
                  <td>{t.client}</td>
                  <td>{t.route}</td>
                  <td>{t.flight || "—"}</td>
                  <td>
                    <span className={`pill ${t.status === "Paid" ? "ok" : t.status === "Booked" ? "warn" : t.status === "Cancelled" ? "bad" : "gr"}`}>{t.status}</span>
                    {t.missingPassports ? <div className="mu">{t.missingPassports} passport{t.missingPassports === 1 ? "" : "s"} missing</div> : null}
                  </td>
                  <td style={{ textAlign: "right" }}>{t.open === null ? "—" : money(t.open, t.currency, 2)}</td>
                  <td style={{ textAlign: "right" }} onClick={(e) => e.stopPropagation()}>
                    <MessageDeskButton unread={t.unread} onClick={() => setMessaging(t)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {messaging && (
        <DeskThreadModal threadKey={messaging.threadKey || `TRI-${messaging.token}`} title={messaging.ref} onClose={() => setMessaging(null)} />
      )}
    </div>
  );
}
