"use client";

import React, { useState } from "react";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";
import NameFields from "@/components/ui/NameFields";

const MAX_FILE = 6 * 1024 * 1024;
const VIA = ["WhatsApp", "Email", "In person", "Courier", "Other"];
const today = () => new Date().toISOString().slice(0, 10);

/**
 * The client signed outside the app (WhatsApp, email, in person): the desk uploads the signed agreement.
 * An MD or admin can book the trip in the same step: it does everything an online signature does
 * (QUO → TRI, countersigned copy, first invoice, payment and passenger reminders).
 * Operations upload only; an MD or admin then confirms the copy.
 */
export default function UploadSignedAgreementModal({
  bookingId,
  agreementRef,
  defaultSigner,
  canBook,
  onClose,
  onBooked,
  onUploaded
}: {
  bookingId: string;
  agreementRef: string;
  defaultSigner?: string;
  canBook: boolean;
  onClose: () => void;
  onBooked: (tripNumber?: string) => void;
  onUploaded: () => void;
}) {
  const [file, setFile] = useState<{ name: string; url: string; size: number } | null>(null);
  const [signerName, setSignerName] = useState(defaultSigner || "");
  const [signerPosition, setSignerPosition] = useState("");
  const [signedAt, setSignedAt] = useState(today());
  const [receivedVia, setReceivedVia] = useState("WhatsApp");
  const [note, setNote] = useState("");
  const [bookNow, setBookNow] = useState(canBook);
  const [emailClient, setEmailClient] = useState(false);
  const [checked, setChecked] = useState(false);
  const [step, setStep] = useState<"" | "upload" | "book">("");
  const [error, setError] = useState("");

  const pick = (f?: File | null) => {
    setError("");
    if (!f) return;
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
    if (step) return;
    if (!file) return setError("Attach the signed agreement.");
    if (!signerName.trim()) return setError("Enter the name of the person who signed.");
    if (!signedAt || signedAt > today()) return setError("The signing date cannot be in the future.");
    if (!checked) return setError("Tick the box to confirm the copy is complete and signed.");
    setError("");
    setStep("upload");
    try {
      await api.agreements.uploadWet(bookingId, {
        file: file.url,
        fileName: file.name,
        signerName: signerName.trim(),
        signerPosition: signerPosition.trim(),
        signedAt,
        receivedVia,
        note: note.trim() || undefined
      });
    } catch (err: any) {
      setStep("");
      setError(err?.message || "The signed copy could not be uploaded.");
      return;
    }
    if (!(canBook && bookNow)) {
      toast(`Signed copy of ${agreementRef} uploaded. An MD or admin confirms it to book the trip.`);
      setStep("");
      onUploaded();
      return;
    }
    setStep("book");
    try {
      const res = await api.agreements.confirmWet(bookingId, typeof window !== "undefined" ? window.location.origin : "", emailClient);
      const trip = res.data?.tripNumber || "";
      toast(`Booked${trip ? ` · ${trip}` : ""}${res.data?.invoice?.number ? ` · invoice ${res.data.invoice.number} issued` : ""}.`);
      onBooked(trip);
    } catch (err: any) {
      // The copy is saved; only the booking step failed. It can be confirmed from "Review signed agreement".
      setStep("");
      setError(`The signed copy is saved, but the trip could not be booked: ${err?.message || "try again"}. Use Review signed agreement to confirm it.`);
      onUploaded();
    }
  };

  const busy = step !== "";
  return (
    <div className="ds" style={{ position: "fixed", inset: 0, zIndex: 70, background: "rgba(15,26,38,.35)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onMouseDown={() => !busy && onClose()}>
      <div className="card" style={{ width: "100%", maxWidth: 620, maxHeight: "92vh", overflowY: "auto" }} onMouseDown={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
          <div>
            <h2 style={{ margin: 0 }}>Upload signed agreement</h2>
            <div className="mu" style={{ marginTop: 4 }}>
              {agreementRef} · for a client who signed outside the app (WhatsApp, email, in person).
            </div>
          </div>
          <button type="button" className="btn ghost sm" onClick={onClose} disabled={busy} aria-label="Close">
            ×
          </button>
        </div>

        <div style={{ display: "grid", gap: 12, marginTop: 14 }}>
          <div>
            <label className="f">Signed agreement (PDF, JPG or PNG, max. 6 MB)</label>
            <input type="file" accept="application/pdf,image/png,image/jpeg" className="in" onChange={(e) => pick(e.target.files?.[0])} disabled={busy} />
            {file && (
              <div className="mu" style={{ marginTop: 4 }}>
                {file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB
              </div>
            )}
          </div>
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
            <input className="in" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. signed copy sent from his assistant's number" disabled={busy} />
          </div>

          <label className="s" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} disabled={busy} style={{ marginTop: 3 }} />
            <span>I checked the copy: every page is there and it is signed by the client or their authorised person.</span>
          </label>

          {canBook ? (
            <label className="s" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
              <input type="checkbox" checked={bookNow} onChange={(e) => setBookNow(e.target.checked)} disabled={busy} style={{ marginTop: 3 }} />
              <span>
                <b>Book the trip now.</b> The quote becomes a trip and the first invoice is issued with its payment reminders.
              </span>
            </label>
          ) : null}
          {canBook && bookNow ? (
            <label className="s" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
              <input type="checkbox" checked={emailClient} onChange={(e) => setEmailClient(e.target.checked)} disabled={busy} style={{ marginTop: 3 }} />
              <span>Email the countersigned copy to the client</span>
            </label>
          ) : !canBook ? (
            <div className="note" style={{ marginBottom: 0 }}>
              An MD or admin confirms the signed copy to book the trip. They are told when you upload it.
            </div>
          ) : null}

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
              {step === "upload" ? "Uploading…" : step === "book" ? "Booking the trip…" : canBook && bookNow ? "Upload and book the trip" : "Upload signed copy"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
