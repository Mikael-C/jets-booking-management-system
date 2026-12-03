"use client";

import React, { useState } from "react";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";
import { UploadSignedModal, announceDealChanged } from "./AgreementActions";

export interface CuratorAgreement {
  ref: string;
  bookingId: string;
  sentAt: string;
  state: "awaiting" | "signed_uploaded" | "signed";
  signPath: string | null;
  clientEmail: string;
  signer: string;
  linkSentAt: string | null;
  linkSentTo: string;
  rejected: { at: string; reason: string } | null;
}

const when = (v?: string | null) => (v ? new Date(v).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

/**
 * Curator quote page · the charter agreement the desk sent: open it, send the client the online signing link
 * (emailed by OrbAero, or copied), or upload a copy the client signed on paper.
 */
export default function CuratorAgreementCard({
  quoteId,
  agreement,
  onOpenPdf,
  opening,
  onChanged
}: {
  quoteId: string;
  agreement: CuratorAgreement;
  onOpenPdf: () => void;
  opening: boolean;
  onChanged: () => void;
}) {
  const [email, setEmail] = useState(agreement.clientEmail || agreement.linkSentTo || "");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<{ to: string; at: string } | null>(agreement.linkSentAt ? { to: agreement.linkSentTo, at: agreement.linkSentAt } : null);
  const [copied, setCopied] = useState(false);
  const [uploading, setUploading] = useState(false);
  const url = agreement.signPath && typeof window !== "undefined" ? `${window.location.origin}${agreement.signPath}` : agreement.signPath || "";
  const open = agreement.state === "awaiting";

  const send = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return toast("Enter the client's email address.", "error");
    setSending(true);
    try {
      const r = await api.curator.sendSignLink(quoteId, email.trim(), note.trim());
      setSent({ to: r.data.sentTo, at: r.data.sentAt });
      setNote("");
      toast(`Signing link emailed to ${r.data.sentTo}.`);
      announceDealChanged();
    } catch (err: any) {
      toast(err?.message || "The signing link could not be sent.", "error");
    } finally {
      setSending(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy the signing link", url);
    }
  };

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <h2 style={{ margin: 0 }}>Charter agreement</h2>
        {agreement.state === "signed" ? (
          <span className="pill ok">Signed · booked</span>
        ) : agreement.state === "signed_uploaded" ? (
          <span className="pill warn">Signed copy sent · desk confirming</span>
        ) : (
          <span className="pill inf">Waiting for client signature</span>
        )}
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <span>
          <span className="tag">{agreement.ref}</span> sent by the desk {when(agreement.sentAt)}
        </span>
        <button type="button" className="btn sm" onClick={onOpenPdf} disabled={opening}>
          {opening ? "Opening…" : "Open PDF"}
        </button>
      </div>
      {agreement.rejected && (
        <div className="note" style={{ marginTop: 8 }}>
          <b>Signed copy sent back {when(agreement.rejected.at)}.</b> {agreement.rejected.reason}
        </div>
      )}
      {open && url && (
        <>
          <div className="row" style={{ alignItems: "flex-start" }}>
            <span>Client signing page</span>
            <span style={{ textAlign: "right", minWidth: 0 }}>
              <a className="link" href={url} target="_blank" rel="noopener noreferrer">
                Open
              </a>{" "}
              ·{" "}
              <span className="link" onClick={copy}>
                {copied ? "copied" : "copy link"}
              </span>
            </span>
          </div>
          <div style={{ marginTop: 8 }}>
            <label className="f">Send the signing link to the client</label>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="in" type="email" placeholder="client@email.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              <button type="button" className="btn p" onClick={send} disabled={sending || !email.trim()}>
                {sending ? "Sending…" : sent ? "Send again" : "Send"}
              </button>
            </div>
            <textarea className="in" rows={2} style={{ marginTop: 6 }} placeholder="Personal note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="mu" style={{ marginTop: 4 }}>
              {sent ? `Sent to ${sent.to} · ${when(sent.at)}. ` : ""}
              The client reads the agreement, receives a one-time code by email and signs. Signing books the trip; you and the desk are notified.
            </div>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <span className="s">Client signed on paper?</span>
            <button type="button" className="btn sm" onClick={() => setUploading(true)}>
              Upload signed copy
            </button>
          </div>
        </>
      )}
      {uploading && (
        <UploadSignedModal
          target={{ quoteId }}
          refLabel={agreement.ref}
          defaultSigner={agreement.signer}
          onClose={() => setUploading(false)}
          onDone={() => {
            setUploading(false);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
