"use client";

import React, { useEffect, useState } from "react";
import { api, type ClientLinkState } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

/**
 * Trip · Documents · Client trip page (build pack §7 F12). For a Curator's trip the card is read-only
 * ("Waiting for the Curator" until authorised; the Super admin may revoke). For a direct client the desk shares it.
 */
export default function DeskClientLinkCard({ tripToken, role }: { tripToken: string; role?: string }) {
  const [link, setLink] = useState<ClientLinkState | null | undefined>(undefined);
  const [showPrices, setShowPrices] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!tripToken) return;
    api.clientLinks
      .get(tripToken)
      .then((r) => {
        setLink(r.data);
        setShowPrices(Boolean(r.data?.showPrices));
      })
      .catch(() => setLink(null));
  }, [tripToken]);

  if (link === undefined || link === null) return null;
  const direct = link.hasCurator === false;
  const canShare = direct && (role === "super_admin" || role === "admin");
  const canRevoke = role === "super_admin" || (direct && role === "admin");

  const share = async () => {
    setBusy(true);
    try {
      const r = await api.clientLinks.share(tripToken, showPrices);
      setLink(r.data);
      toast("Client trip page shared. Send the link to the client.");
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
      const r = await api.clientLinks.revoke(tripToken);
      setLink(r.data);
      toast("Client trip page revoked.");
    } catch (err: any) {
      toast(err?.message || "The link could not be revoked.", "error");
    } finally {
      setBusy(false);
    }
  };

  const host = link.url ? link.url.replace(/^https?:\/\//, "") : "";
  const statePill =
    link.state === "shared" ? <span className="pill ok">Shared with client</span> : link.state === "revoked" ? <span className="pill bad">Revoked</span> : link.state === "expired" ? <span className="pill gr">Expired</span> : <span className="pill gr">Not shared</span>;
  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0 }}>Client trip page</h2>
          <div className="mu" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {host ? (
              <a className="link" href={link.url} target="_blank" rel="noopener noreferrer">
                {host}
              </a>
            ) : (
              "Link made when shared"
            )}{" "}
            · opens in any browser, no login
          </div>
        </div>
        {statePill}
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <span>{direct ? "Shared by the desk" : "Curator authorisation"}</span>
        <span>
          {link.state === "shared" ? (
            `Authorised by ${link.authorisedBy || "—"}${link.authorisedByRole === "curator" ? "" : " (desk)"}${link.authorisedAt ? ` · ${day(link.authorisedAt)}` : ""}`
          ) : link.state === "revoked" ? (
            `Revoked by ${link.revokedBy || "—"} · ${day(link.revokedAt)}`
          ) : canShare && link.state !== "expired" ? (
            <button type="button" className="btn p sm" disabled={busy} onClick={share}>
              {busy ? "Sharing…" : "Share with the client"}
            </button>
          ) : direct ? (
            <span className="mu">An account manager shares it</span>
          ) : (
            <span className="pill warn">Waiting for the Curator</span>
          )}
        </span>
      </div>
      <div className="row">
        <span>Show prices and payment status</span>
        <span>
          {canShare && link.state !== "expired" ? (
            <span className="link" onClick={() => setShowPrices(!showPrices)}>
              {showPrices ? "Shown · hide" : "Hidden · show"}
            </span>
          ) : link.showPrices ? (
            "Shown"
          ) : (
            "Hidden"
          )}
          {canShare && link.state === "shared" && showPrices !== link.showPrices && (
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
        {canRevoke && link.state === "shared" && (
          <button type="button" className="btn ghost" disabled={busy} onClick={revoke}>
            Revoke
          </button>
        )}
        <a className="btn" href={`/t/${encodeURIComponent(tripToken)}?preview=desk&prices=${(canShare ? showPrices : link.showPrices) ? 1 : 0}`} target="_blank" rel="noopener noreferrer">
          Preview client view
        </a>
      </div>
    </div>
  );
}
