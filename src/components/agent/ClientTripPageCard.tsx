"use client";
import React, { useState } from "react";
import { api, type ClientLinkState } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

/**
 * Curator trip page · Client trip page (build pack §7 F12): "Authorise and send to client", the switch
 * "Show prices and payment status", the link and its expiry. Revoke at any time.
 */
export default function ClientTripPageCard({ tripId, initial }: { tripId: string; initial: ClientLinkState | null }) {
  const [link, setLink] = useState<ClientLinkState | null>(initial);
  const [showPrices, setShowPrices] = useState(Boolean(initial?.showPrices));
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!link) return null;
  const shared = link.state === "shared";

  const share = async () => {
    setBusy(true);
    try {
      const res = await api.curator.shareClientLink(tripId, showPrices);
      setLink(res.data);
      toast(res.data.emailed ? "Trip page sent to your client by email." : "Trip page authorised. Copy the link and send it to your client.");
    } catch (err: any) {
      toast(err?.message || "The trip page could not be shared.", "error");
    } finally {
      setBusy(false);
    }
  };
  const revoke = async () => {
    if (!window.confirm("Revoke the client trip page? The link stops working at once.")) return;
    setBusy(true);
    try {
      const res = await api.curator.revokeClientLink(tripId);
      setLink(res.data);
      toast("Client trip page revoked.");
    } catch (err: any) {
      toast(err?.message || "The link could not be revoked.", "error");
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy the link", link.url);
    }
  };

  const host = link.url ? link.url.replace(/^https?:\/\//, "") : "";
  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0 }}>Client trip page</h2>
          <div className="mu" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {host || "Link made when you authorise it"} · opens in any browser, no login
          </div>
        </div>
        {shared ? <span className="pill ok">Shared with client</span> : link.state === "revoked" ? <span className="pill bad">Revoked</span> : <span className="pill gr">{link.state === "expired" ? "Expired" : "Not shared"}</span>}
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <span>Curator authorisation</span>
        <span>
          {shared ? (
            <>
              Authorised by {link.authorisedBy || "you"}
              {link.authorisedAt ? ` · ${day(link.authorisedAt)}` : ""} ·{" "}
              <span className="link" onClick={copy}>
                {copied ? "copied" : "copy link"}
              </span>
            </>
          ) : link.state === "expired" ? (
            "Expired 7 days after the last flight"
          ) : (
            <button type="button" className="btn p sm" disabled={busy} onClick={share}>
              {busy ? "Sending…" : "Authorise and send to client"}
            </button>
          )}
        </span>
      </div>
      <div className="row">
        <span>Show prices and payment status</span>
        <span>
          <span className="link" onClick={() => !busy && setShowPrices(!showPrices)}>
            {showPrices ? "Shown · hide" : "Hidden · show"}
          </span>
          {shared && showPrices !== link.showPrices && (
            <button type="button" className="btn sm" style={{ marginLeft: 8 }} disabled={busy} onClick={share}>
              Update
            </button>
          )}
        </span>
      </div>
      <div className="row">
        <span>Link expires</span>
        <span>{link.expiresAt ? day(link.expiresAt) : "7 days after the last flight"}</span>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
        {shared && (
          <button type="button" className="btn ghost" disabled={busy} onClick={revoke}>
            Revoke
          </button>
        )}
        <a className="btn" href={`/t/${encodeURIComponent(tripId)}?preview=curator&prices=${showPrices ? 1 : 0}`} target="_blank" rel="noopener noreferrer">
          Preview client view
        </a>
      </div>
    </div>
  );
}
