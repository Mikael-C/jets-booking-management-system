"use client";
import React, { useState } from "react";
import { api, type ClientLinkState } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";
import { Card, GhostButton, GoldButton } from "./curatorUi";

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

  return (
    <Card title="Client trip page">
      <p className="text-[15px] text-[#A8B3C2] mt-0 mb-4">
        A page for your client without login: flights, where to be and when, passengers and documents. Never the operator or your mark-up.
      </p>
      <label className="flex items-center gap-2 text-[15px] text-white mb-4 cursor-pointer">
        <input type="checkbox" checked={showPrices} onChange={(e) => setShowPrices(e.target.checked)} disabled={busy} />
        Show prices and payment status
      </label>
      {shared ? (
        <div className="space-y-3">
          <div className="text-[14px] text-[#6BD49E]">
            Shared {day(link.authorisedAt)}
            {link.showPrices ? " · with prices" : " · without prices"}
            {link.expiresAt ? ` · until ${day(link.expiresAt)}` : ""}
          </div>
          <div className="flex gap-2">
            <input readOnly value={link.url} className="flex-1 min-w-0 bg-[#0D1520] border border-[#263345] rounded-lg px-3 py-2 text-[13px] text-white font-mono" />
            <GhostButton onClick={copy}>{copied ? "Copied" : "Copy"}</GhostButton>
          </div>
          <div className="flex gap-2">
            {showPrices !== link.showPrices && (
              <GoldButton onClick={share} disabled={busy}>
                Update
              </GoldButton>
            )}
            <GhostButton onClick={revoke} disabled={busy}>
              Revoke
            </GhostButton>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {link.state === "revoked" && <div className="text-[14px] text-[#F0B54C]">Revoked {day(link.revokedAt)}. You can authorise a new link.</div>}
          {link.state === "expired" && <div className="text-[14px] text-[#93A1B5]">Expired 7 days after the last flight.</div>}
          {link.state !== "expired" && (
            <GoldButton className="w-full" onClick={share} disabled={busy}>
              {busy ? "Sending…" : "Authorise and send to client"}
            </GoldButton>
          )}
        </div>
      )}
    </Card>
  );
}
