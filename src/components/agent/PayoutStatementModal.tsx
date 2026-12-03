"use client";
import React from "react";
import { api } from "@/lib/api";
import PayoutStatementDoc, { type PayoutStatement } from "@/components/documents/PayoutStatementDoc";
import { downloadDocumentAsPdf } from "@/lib/pdfExporter";
import { LoadState, useLoad } from "./curatorUi";

/** Payout statement PO-{trip}-{version}: the printable statement, with Download and Close. */
export default function PayoutStatementModal({ token, onClose }: { token: string; onClose: () => void }) {
  const { data, error, loading, reload } = useLoad<PayoutStatement>(() => api.curator.payoutStatement(token), [token]);
  const [busy, setBusy] = React.useState(false);
  const download = async () => {
    if (!data) return;
    setBusy(true);
    try {
      const last = data.versions[data.versions.length - 1];
      await downloadDocumentAsPdf("po-pdf-export", { fileName: `PO-${data.trip.replace(/^TRI-/, "")}${last ? last.label : ""}.pdf` });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/60 overflow-y-auto p-4" onClick={onClose}>
      <div style={{ maxWidth: 860, margin: "16px auto" }} onClick={(e) => e.stopPropagation()}>
        <div className="card" style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10, padding: "10px 14px" }}>
          <b style={{ flex: 1 }}>Payout statement</b>
          <button type="button" className="btn sm" disabled={!data || busy} onClick={download}>
            {busy ? "Making the PDF…" : "Download"}
          </button>
          <button type="button" className="btn sm ghost" onClick={onClose}>
            Close
          </button>
        </div>
        {!data ? (
          <div className="card">
            <LoadState loading={loading} error={error} onRetry={reload} />
          </div>
        ) : (
          <div id="po-pdf-export">
            <PayoutStatementDoc s={data} />
          </div>
        )}
      </div>
    </div>
  );
}
