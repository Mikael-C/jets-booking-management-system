"use client";

import React, { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";

const when = (v?: string) => (v ? new Date(v).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

/**
 * Review of a signed charter agreement uploaded by the Curator (or the desk): shows the uploaded file itself,
 * who signed, who uploaded it and when. An online signature by the client waits here too. Confirm books the trip
 * (nothing is booked before); Reject sends it back to the Curator with the reason.
 */
export default function SignedCopyReview({
  bookingId,
  agreementRef,
  wet,
  canConfirm,
  onClose,
  onDone
}: {
  bookingId: string;
  agreementRef: string;
  wet: { fileName?: string; signerName?: string; signerPosition?: string; uploadedAt?: string; uploadedBy?: string; uploadedByRole?: string };
  canConfirm: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [file, setFile] = useState<{ name: string; url: string; type: "pdf" | "image" } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "confirm" | "reject">("");
  // Off by default (P1-8): emails leave the app only when the desk decides
  // A client who signed online is always sent the countersigned copy (ticked by default)
  const [emailClient, setEmailClient] = useState(wet.uploadedByRole === "client_online");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  useEffect(() => {
    let revoke = "";
    api.agreements
      .file(bookingId, "signed_upload")
      .then(async (r) => {
        const dataUrl = r.data.dataUrl;
        const type = /^data:application\/pdf/.test(dataUrl) ? "pdf" : "image";
        // A blob URL shows a PDF inline in every browser (data: URLs are blocked in frames by some)
        const blob = await (await fetch(dataUrl)).blob();
        revoke = URL.createObjectURL(blob);
        setFile({ name: r.data.fileName || "signed-agreement", url: revoke, type });
      })
      .catch((err: any) => setError(err?.message || "The signed copy could not be loaded."));
    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [bookingId]);

  const confirm = async () => {
    setBusy("confirm");
    try {
      const res = await api.agreements.confirmWet(bookingId, typeof window !== "undefined" ? window.location.origin : "", emailClient);
      toast(`Signed copy confirmed · ${res?.data?.tripNumber || "trip"} booked${res?.data?.invoice?.number ? ` · invoice ${res.data.invoice.number} issued` : ""}.`);
      onDone();
    } catch (err: any) {
      toast(err?.message || "The signed copy could not be confirmed.", "error");
    } finally {
      setBusy("");
    }
  };
  const reject = async () => {
    if (!reason.trim()) return toast("Say why the copy cannot be accepted.", "error");
    setBusy("reject");
    try {
      await api.agreements.rejectWet(bookingId, reason.trim());
      toast("Sent back to the Curator with your reason.");
      onDone();
    } catch (err: any) {
      toast(err?.message || "The signed copy could not be sent back.", "error");
    } finally {
      setBusy("");
    }
  };

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(0,0,0,.55)", overflowY: "auto" }} onClick={onClose}>
      <div className="ds" style={{ maxWidth: 1180, margin: "28px auto", padding: "0 16px" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 320px", gap: 16, alignItems: "start" }}>
          <div className="card" style={{ padding: 8, minHeight: 640 }}>
            {error ? (
              <p className="s" style={{ color: "var(--red)", padding: 12 }}>
                {error}
              </p>
            ) : !file ? (
              <p className="s" style={{ padding: 12 }}>
                Loading the signed copy…
              </p>
            ) : file.type === "pdf" ? (
              <iframe title="Signed agreement" src={file.url} style={{ width: "100%", height: "78vh", border: 0, borderRadius: 8 }} />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={file.url} alt="Signed agreement" style={{ width: "100%", height: "auto", display: "block", borderRadius: 8 }} />
            )}
          </div>
          <div className="card" style={{ position: "sticky", top: 16 }}>
            <div className="mu">SIGNED COPY · {agreementRef}</div>
            <h2 style={{ margin: "6px 0 10px" }}>Review signed agreement</h2>
            <div className="row">
              <span className="s">Signed by</span>
              <span>
                {wet.signerName || "—"}
                {wet.signerPosition ? ` · ${wet.signerPosition}` : ""}
              </span>
            </div>
            <div className="row">
              <span className="s">Uploaded by</span>
              <span>
                {wet.uploadedBy || "—"}
                {wet.uploadedByRole === "curator" ? " (Curator)" : ""}
                {wet.uploadedByRole === "client_online" ? " · signed online with a one-time code" : ""}
              </span>
            </div>
            <div className="row">
              <span className="s">Uploaded</span>
              <span>{when(wet.uploadedAt)}</span>
            </div>
            <div className="row">
              <span className="s">File</span>
              <span>
                {file ? (
                  <a className="link" href={file.url} download={file.name}>
                    {file.name}
                  </a>
                ) : (
                  wet.fileName || "—"
                )}
              </span>
            </div>
            <p className="mu" style={{ marginTop: 10 }}>
              Check that every page is there, the signature and date are on the signature page, and the signer is authorised for the client. Confirming books the
              trip, issues the first invoice and sends the countersigned copy, as an online signature does.
            </p>
            {canConfirm ? (
              rejecting ? (
                <>
                  <label className="f">Why can it not be accepted?</label>
                  <textarea className="in" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Page 3 (signatures) is missing." />
                  <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 10 }}>
                    <button type="button" className="btn" onClick={() => setRejecting(false)} disabled={busy !== ""}>
                      Back
                    </button>
                    <button type="button" className="btn p" onClick={reject} disabled={busy !== ""}>
                      {busy === "reject" ? "Sending…" : "Send back to the Curator"}
                    </button>
                  </div>
                </>
              ) : (
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 10, flexWrap: "wrap" }}>
                  <button type="button" className="btn" onClick={onClose}>
                    Close
                  </button>
                  <button type="button" className="btn" onClick={() => setRejecting(true)} disabled={!file || busy !== ""}>
                    Reject
                  </button>
                  <label className="s" style={{ display: "inline-flex", gap: 6, alignItems: "center", marginRight: 10 }}>
                    <input type="checkbox" checked={emailClient} onChange={(e) => setEmailClient(e.target.checked)} /> Email the countersigned copy to the client
                  </label>
                  <button type="button" className="btn p" onClick={confirm} disabled={!file || busy !== ""}>
                    {busy === "confirm" ? "Booking…" : "Confirm and book"}
                  </button>
                </div>
              )
            ) : (
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
                <span className="mu" style={{ marginRight: "auto", alignSelf: "center" }}>
                  The MD or an account manager confirms it.
                </span>
                <button type="button" className="btn" onClick={onClose}>
                  Close
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
