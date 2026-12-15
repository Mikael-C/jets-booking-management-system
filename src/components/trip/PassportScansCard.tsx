"use client";

import React, { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";

/**
 * Passport photos a Curator sent from the OrbAero app (Scan passport). The desk opens each photo, types the
 * details into the passenger above, and marks the photo verified or rejected (the Curator sees the outcome).
 */
interface Scan {
  id: string;
  trip: string;
  personKey: string;
  personName: string;
  fileName: string;
  bytes: number;
  uploadedBy: string;
  status: "new" | "verified" | "rejected";
  verifiedBy: string;
  verifiedAt: string | null;
  note: string;
  createdAt: string;
}

const when = (d?: string | null) => {
  if (!d) return "";
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? "" : t.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

const pill = (s: Scan["status"]) =>
  s === "verified" ? "bg-emerald-50 text-emerald-700 border-emerald-200" : s === "rejected" ? "bg-red-50 text-red-700 border-red-200" : "bg-amber-50 text-amber-800 border-amber-200";

export default function PassportScansCard({ tripToken }: { tripToken: string }) {
  const [scans, setScans] = useState<Scan[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<{ scan: Scan; dataUrl: string } | null>(null);
  const [loadingImage, setLoadingImage] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!tripToken) return;
    try {
      const res = await api.passportScans.list(tripToken);
      setScans(Array.isArray(res?.data) ? res.data : []);
      setError("");
    } catch (err: any) {
      setError(err?.message || "The passport photos could not be loaded.");
      setScans([]);
    }
  }, [tripToken]);

  useEffect(() => {
    load();
  }, [load]);

  const view = async (scan: Scan) => {
    setLoadingImage(scan.id);
    try {
      const res = await api.passportScans.image(scan.id);
      if (!res?.data?.dataUrl) throw new Error("The photo is empty.");
      setNote(scan.note || "");
      setOpen({ scan, dataUrl: res.data.dataUrl });
    } catch (err: any) {
      toast(err?.message || "The photo could not be opened.", "error");
    } finally {
      setLoadingImage(null);
    }
  };

  const check = async (status: "verified" | "rejected") => {
    if (!open || busy) return;
    if (status === "rejected" && !note.trim()) {
      toast("Add a short note so the Curator knows what to fix (e.g. photo blurred).", "error");
      return;
    }
    setBusy(true);
    try {
      await api.passportScans.check(open.scan.id, status, note.trim());
      toast(status === "verified" ? "Passport photo marked verified." : "Passport photo rejected. The Curator is told.");
      setOpen(null);
      load();
    } catch (err: any) {
      toast(err?.message || "It could not be saved.", "error");
    } finally {
      setBusy(false);
    }
  };

  if (scans === null) return null;
  if (!scans.length && !error) return null;
  const waiting = scans.filter((s) => s.status === "new").length;

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-100">
        <div className="flex items-center gap-3">
          <h3 className="text-[17px] font-bold text-slate-900 m-0">Passport photos from the Curator</h3>
          {waiting > 0 && <span className="px-2.5 py-0.5 rounded-full text-[12px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">{waiting} to verify</span>}
        </div>
        <button type="button" onClick={load} className="text-[13px] font-semibold text-slate-600 hover:text-slate-900">
          Refresh
        </button>
      </div>
      {error ? <p className="px-5 py-4 text-sm text-red-700 m-0">{error}</p> : null}
      <ul className="divide-y divide-slate-100 m-0 p-0 list-none">
        {scans.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <div className="flex-1 min-w-[200px]">
              <div className="text-sm font-semibold text-slate-900">{s.personName || "New passenger (not named yet)"}</div>
              <div className="text-[12px] text-slate-500">
                {[`Sent by ${s.uploadedBy || "the Curator"}`, when(s.createdAt), s.bytes ? `${Math.max(1, Math.round(s.bytes / 1024))} KB` : ""].filter(Boolean).join(" · ")}
                {s.status !== "new" && s.verifiedBy ? ` · ${s.status} by ${s.verifiedBy} ${when(s.verifiedAt)}` : ""}
                {s.note ? ` · ${s.note}` : ""}
              </div>
            </div>
            <span className={`px-2.5 py-0.5 rounded-full text-[12px] font-semibold border ${pill(s.status)}`}>{s.status === "new" ? "To verify" : s.status === "verified" ? "Verified" : "Rejected"}</span>
            <button
              type="button"
              onClick={() => view(s)}
              disabled={loadingImage === s.id}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-[13px] font-semibold text-slate-800 hover:border-slate-500 disabled:opacity-60"
            >
              {loadingImage === s.id ? "Opening…" : "View photo"}
            </button>
          </li>
        ))}
      </ul>

      {open && (
        <div className="fixed inset-0 z-[80] bg-black/60 flex items-center justify-center p-4" onClick={() => !busy && setOpen(null)}>
          <div className="bg-white rounded-xl max-w-3xl w-full max-h-[92vh] overflow-auto shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
              <div>
                <div className="text-[15px] font-bold text-slate-900">{open.scan.personName || "New passenger"} · passport photo</div>
                <div className="text-[12px] text-slate-500">
                  {open.scan.trip} · {when(open.scan.createdAt)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <a href={open.dataUrl} download={open.scan.fileName || "passport.jpg"} className="px-3 py-1.5 rounded-lg border border-slate-300 text-[13px] font-semibold text-slate-800 hover:border-slate-500">
                  Download
                </a>
                <button type="button" onClick={() => setOpen(null)} className="px-3 py-1.5 rounded-lg text-[13px] font-semibold text-slate-600 hover:text-slate-900">
                  Close
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-50 flex justify-center">
              {/^data:application\/pdf/i.test(open.dataUrl) ? (
                <iframe title="Passport" src={open.dataUrl} className="w-full h-[60vh] border-0 bg-white" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={open.dataUrl} alt={`Passport of ${open.scan.personName || "the passenger"}`} className="max-w-full max-h-[60vh] object-contain rounded" />
              )}
            </div>
            <div className="px-5 py-4 space-y-3">
              <p className="text-[13px] text-slate-600 m-0">Type the name, date of birth, nationality, passport number and expiry into the passenger in the panel above, then mark the photo.</p>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Note for the Curator (needed when rejecting, e.g. photo blurred)"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
              />
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" disabled={busy} onClick={() => check("rejected")} className="px-4 py-2 rounded-lg border border-red-300 text-red-700 text-sm font-semibold hover:bg-red-50 disabled:opacity-60">
                  Reject
                </button>
                <button type="button" disabled={busy} onClick={() => check("verified")} className="px-4 py-2 rounded-lg bg-[#0B1320] text-white text-sm font-semibold hover:opacity-90 disabled:opacity-60">
                  {busy ? "Saving…" : "Mark verified"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
