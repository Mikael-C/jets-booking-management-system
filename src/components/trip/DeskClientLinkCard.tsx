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

  return (
    <div className="border border-[var(--line)] rounded-xl p-4 bg-white space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-sm font-bold text-[var(--ink)] m-0">Client trip page</h4>
        <span className="text-[12px] font-semibold text-[var(--muted)]">
          {link.state === "shared" ? "Shared" : link.state === "revoked" ? "Revoked" : link.state === "expired" ? "Expired" : direct ? "Not shared" : "Waiting for the Curator"}
        </span>
      </div>
      {link.state === "shared" && (
        <>
          <div className="text-[13px] text-[var(--ink)]">
            Authorised by {link.authorisedBy || "—"}
            {link.authorisedByRole === "curator" ? " (Curator)" : ""} · {day(link.authorisedAt)} · {link.showPrices ? "with prices" : "without prices"}
            {link.expiresAt ? ` · until ${day(link.expiresAt)}` : ""}
          </div>
          {link.url && (
            <a href={link.url} target="_blank" rel="noopener noreferrer" className="text-[13px] text-blue-600 hover:underline break-all">
              {link.url}
            </a>
          )}
        </>
      )}
      {link.state === "revoked" && (
        <div className="text-[13px] text-[var(--muted)]">
          Revoked by {link.revokedBy || "—"} · {day(link.revokedAt)}
        </div>
      )}
      {!direct && link.state !== "shared" && <div className="text-[13px] text-[var(--muted)]">The Curator authorises and sends this page to their client.</div>}
      <div className="flex flex-wrap items-center gap-3 pt-1">
        {canShare && link.state !== "expired" && (
          <>
            <label className="flex items-center gap-2 text-[13px] text-[var(--ink)]">
              <input type="checkbox" checked={showPrices} onChange={(e) => setShowPrices(e.target.checked)} />
              Show prices and payment status
            </label>
            <button type="button" className="btn-primary text-xs" disabled={busy} onClick={share}>
              {link.state === "shared" ? "Update" : "Share with the client"}
            </button>
          </>
        )}
        {canRevoke && link.state === "shared" && (
          <button type="button" className="btn-secondary text-xs" disabled={busy} onClick={revoke}>
            Revoke
          </button>
        )}
      </div>
    </div>
  );
}
