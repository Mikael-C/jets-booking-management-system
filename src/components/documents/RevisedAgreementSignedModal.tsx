"use client";

import React, { useState } from "react";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";
import NameFields from "@/components/ui/NameFields";

const MAX_FILE = 6 * 1024 * 1024;
const VIA = ["WhatsApp", "Email", "In person", "Courier", "Other"];
const today = () => new Date().toISOString().slice(0, 10);

/**
 * A booking revision's charter agreement was signed outside the app. The trip is already booked, so this only
 * records the signature (nothing is booked again). The signed copy is optional; with `attachOnly` the agreement is
 * already marked signed and the desk adds the copy.
 */
export default function RevisedAgreementSignedModal({
  bookingId,
  agreementRef,
  defaultSigner,
  attachOnly = false,
  waitingCopy = false,
  onClose,
  onDone
}: {
  bookingId: string;
  agreementRef: string;
  defaultSigner?: string;
  /** Already marked signed without a copy: only the file is asked for. */
  attachOnly?: boolean;
  /** The Curator uploaded a signed copy that is waiting: it is used unless another file is picked. */
  waitingCopy?: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [file, setFile] = useState<{ name: string; url: string; size: number } | null>(null);
  const [signerName, setSignerName] = useState(defaultSigner || "");
  const [signerPosition, setSignerPosition] = useState("");
  const [signedAt, setSignedAt] = useState(today());
  const [receivedVia, setReceivedVia] = useState("Email");
  const [note, setNote] = useState("");
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const pick = (f?: File | null) => {
    setError("");
    if (!f) {
      setFile(null);
      return;
    }
    if (!/^(application\/pdf|image\/(png|jpeg))$/.test(f.type)) {
      setError("Use a PDF, JPG or PNG file.");
      return;
    }
    if (f.size > MAX_FILE) {
      setError("The file is larger than 6 MB. Compress it or send a PDF.");
      return;
    }
    const r = new FileReader();
    r.onload = () => setFile({ name: f.name, url: String(r.result || ""), size: f.size });
    r.onerror = () => setError("The file could not be read.");
    r.readAsDataURL(f);
  };

  const submit = async () => {
    if (busy) return;
    if (attachOnly && !file) return setError("Attach the signed agreement.");
    if (!attachOnly) {
      if (!signerName.trim()) return setError("Enter the name of the person who signed.");
      if (!signedAt || signedAt > today()) return setError("The signing date cannot be in the future.");
      if (!checked) return setError("Tick the box to confirm the client signed this revised agreement.");
    }
    setError("");
    setBusy(true);
    try {
      const res = await api.agreements.revisedSigned(
        bookingId,
        attachOnly
          ? { file: file!.url, fileName: file!.name }
          : {
              signerName: signerName.trim(),
              signerPosition: signerPosition.trim() || undefined,
              signedAt,
              receivedVia,
              note: note.trim() || undefined,
              ...(file ? { file: file.url, fileName: file.name } : {})
            }
      );
      toast(attachOnly ? `Signed copy of ${agreementRef} added.` : `${agreementRef} recorded as signed${res.data?.file ? " with its signed copy" : ""}.`);
      onDone();
    } catch (err: any) {
      setBusy(false);
      setError(err?.message || "The agreement could not be recorded as signed.");
    }
  };

  return (
    <div
      className="ds"
      style={{ position: "fixed", inset: 0, zIndex: 70, background: "rgba(15,26,38,.35)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      onMouseDown={() => !busy && onClose()}
    >
      <div className="card" style={{ width: "100%", maxWidth: 600, maxHeight: "92vh", overflowY: "auto" }} onMouseDown={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
          <div>
            <h2 style={{ margin: 0 }}>{attachOnly ? "Add the signed copy" : "Revised agreement signed"}</h2>
            <div className="mu" style={{ marginTop: 4 }}>
              {agreementRef} · {attachOnly ? "already recorded as signed; attach the copy the client signed." : "the client signed the revised agreement outside the app. The trip stays booked as it is."}
            </div>
          </div>
          <button type="button" className="btn ghost sm" onClick={onClose} disabled={busy} aria-label="Close">
            ×
          </button>
        </div>

        <div style={{ display: "grid", gap: 12, marginTop: 14 }}>
          <div>
            <label className="f">Signed copy (PDF, JPG or PNG, max. 6 MB){attachOnly ? "" : " · optional"}</label>
            <input type="file" accept="application/pdf,image/png,image/jpeg" className="in" onChange={(e) => pick(e.target.files?.[0])} disabled={busy} />
            {file ? (
              <div className="mu" style={{ marginTop: 4 }}>
                {file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB
              </div>
            ) : !attachOnly ? (
              <div className="mu" style={{ marginTop: 4 }}>
                {waitingCopy ? "The copy the Curator uploaded is used if you attach nothing." : "You can add the copy later from the Documents tab."}
              </div>
            ) : null}
          </div>

          {!attachOnly && (
            <>
              <div>
                <span className="f">Signed by</span>
                <NameFields value={signerName} onChange={(full) => setSignerName(full)} inputClassName="in" labelClassName="f" disabled={busy} />
              </div>
              <div className="grid3">
                <div>
                  <label className="f">Position (optional)</label>
                  <input className="in" value={signerPosition} onChange={(e) => setSignerPosition(e.target.value)} placeholder="e.g. Director" disabled={busy} />
                </div>
                <div>
                  <label className="f">Signed on</label>
                  <input type="date" className="in" max={today()} value={signedAt} onChange={(e) => setSignedAt(e.target.value)} disabled={busy} />
                </div>
                <div>
                  <label className="f">Received via</label>
                  <select className="in" value={receivedVia} onChange={(e) => setReceivedVia(e.target.value)} disabled={busy}>
                    {VIA.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="f">Note (optional)</label>
                <input className="in" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. confirmed by email from the client's office" disabled={busy} />
              </div>
              <label className="s" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} disabled={busy} style={{ marginTop: 3 }} />
                <span>The client (or their authorised person) signed this revised agreement.</span>
              </label>
            </>
          )}

          {error && (
            <div className="pill bad" style={{ whiteSpace: "normal", padding: "8px 12px", borderRadius: 8 }}>
              {error}
            </div>
          )}

          <div className="acts" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="btn" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn p" onClick={submit} disabled={busy}>
              {busy ? "Saving…" : attachOnly ? "Add signed copy" : file ? "Upload and mark signed" : "Mark as signed"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
