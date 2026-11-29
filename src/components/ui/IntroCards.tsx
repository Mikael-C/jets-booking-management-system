"use client";

import React from "react";
import Link from "next/link";
import type { IntroScan } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";

/**
 * Founding Curator introductions (prototype introTab): the card with its code, the introduction rule, and the scan
 * log with bookings left in each 3-booking window. Used on the Curator's Introductions page and in the desk's
 * Curator channel (where `onStatus` lets the desk mark an introduction handled).
 */
export function IntroCards({
  code,
  scans,
  onStatus,
  busy
}: {
  code: string;
  scans: IntroScan[];
  onStatus?: (s: IntroScan, status: IntroScan["status"]) => void;
  busy?: string;
}) {
  const link = typeof window !== "undefined" && code ? `${window.location.origin}/scan/${code}` : code ? `/scan/${code}` : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast("Scan link copied.");
    } catch {
      toast("Copy did not work. Select the link and copy it.", "error");
    }
  };
  const when = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const today = new Date();
    return d.toDateString() === today.toDateString()
      ? `Today ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
      : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  };
  const outcome = (s: IntroScan) =>
    s.status === "new" ? (
      <span className="pill warn">{s.source === "scan" ? "Scanned · desk to call" : "Introduced · desk to call"}</span>
    ) : s.status === "contacted" ? (
      <span className="pill inf">Contacted</span>
    ) : s.status === "request" ? (
      <span className="pill ok">Request made</span>
    ) : (
      <span className="pill gr">Closed</span>
    );

  return (
    <>
      <div className="grid2">
        <div className="card">
          <h2>Card and code</h2>
          <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
            <div
              aria-hidden
              style={{ width: 110, height: 110, flex: "none", background: "repeating-linear-gradient(45deg,#16202b 0 6px,#fff 6px 12px)", borderRadius: 8, border: "1px solid var(--line)" }}
            />
            <div style={{ minWidth: 0 }}>
              <div className="m" style={{ fontSize: 18 }}>
                {code || "—"}
              </div>
              <div className="mu">Code refreshes after every scan</div>
              <div className="mu">Scan opens the &ldquo;send me to the desk&rdquo; page</div>
              {code && (
                <div style={{ marginTop: 6, display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <span className="link" onClick={copy}>
                    Copy scan link
                  </span>
                  <Link className="link" href={`/scan/${code}`} target="_blank">
                    Preview what a client sees
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="card">
          <h2>Introduction rule</h2>
          <div className="row">
            <span>Commission window</span>
            <span>First 3 bookings per introduced client</span>
          </div>
          <div className="row">
            <span>Rescan</span>
            <span>Starts a fresh 3</span>
          </div>
          <div className="row">
            <span>Requests go to</span>
            <span>The desk (Founding)</span>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Card scans and introductions</h2>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Client</th>
              <th>Outcome</th>
              <th>Reference</th>
              <th>Window</th>
              {onStatus ? <th /> : null}
            </tr>
          </thead>
          <tbody>
            {scans.length === 0 && (
              <tr>
                <td colSpan={onStatus ? 6 : 5} className="s">
                  No scans or introductions yet.
                </td>
              </tr>
            )}
            {scans.map((s) => (
              <tr key={s.id}>
                <td>{when(s.at)}</td>
                <td>
                  {s.client}
                  <div className="mu">{[s.phone, s.email, s.need ? `“${s.need}”` : ""].filter(Boolean).join(" · ")}</div>
                </td>
                <td>{outcome(s)}</td>
                <td className="m">{s.requestRef || s.code || "—"}</td>
                <td>
                  {s.bookingsLeft} of 3 bookings left
                </td>
                {onStatus ? (
                  <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                    {s.status === "new" && (
                      <button type="button" className="btn p sm" disabled={busy === s.id} onClick={() => onStatus(s, "contacted")}>
                        Contacted
                      </button>
                    )}
                    {s.status === "contacted" && (
                      <span style={{ display: "inline-flex", gap: 6 }}>
                        <button type="button" className="btn sm" disabled={busy === s.id} onClick={() => onStatus(s, "request")}>
                          Request made
                        </button>
                        <button type="button" className="btn sm ghost" disabled={busy === s.id} onClick={() => onStatus(s, "closed")}>
                          Close
                        </button>
                      </span>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
