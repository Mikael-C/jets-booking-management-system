"use client";
import { Ref as Oref } from "@/components/ui/proto";
import React, { useRef, useState } from "react";
import Link from "next/link";
import { toast } from "@/components/ui/Toaster";
import { api } from "@/lib/api";
import type { DocumentType } from "@/lib/aviationContext";
import {
  Badge,
  Card,
  DocRef,
  GhostButton,
  GoldButton,
  HeadingRef,
  LoadState,
  Modal,
  Ref,
  Tone,
  cardCls,
  fieldCls,
  refText,
  goldLinkCls,
  labelCls,
  money,
  readFileAsDataUrl,
  useLoad,
  useOpenTripDocument
} from "./curatorUi";
import { DeskThread, DeskThreadModal, MessageDeskButton } from "./DeskThread";
import ClientTripPageCard from "./ClientTripPageCard";
import type { ClientLinkState } from "@/lib/api";
import { downloadCuratorFile } from "./AgreementActions";

interface TripData {
  token: string;
  bookingId: string;
  ref: Ref;
  title: string;
  sub: string[];
  badges: { contract: "signed" | "awaiting"; open: number; missingPassports: number; cancelled: boolean };
  currency: string;
  invoices: { number: string; label: string; amount: number; open: number; status: { text: string; tone: Tone } }[];
  canUploadProof: boolean;
  passengers: { id: string; name: string; complete: boolean; nationality: string; passportExpiry: string }[];
  documents: {
    label: string;
    ref: Ref | null;
    bookingId: string;
    docType?: DocumentType;
    /** A stored file (signed agreement, certificate) instead of a generated document */
    file?: "agreement" | "certificate" | "signed_upload";
    ready: boolean;
    invoice?: { number: string; amount: number };
    creditNote?: any;
  }[];
  commission: { pct: number; amount: number; currency: string; note: string };
  clientLink?: ClientLinkState | null;
  threadKey?: string;
}

const INV_RE = /^INV-([A-Z0-9]+)(-\d{3}-\d+)$/i;
const invRef = (n: string): Ref => {
  const m = n.match(INV_RE);
  return m ? { prefix: "INV", token: m[1], suffix: m[2] } : { prefix: "", token: n };
};

export default function AgentTripDetailView({ tripId }: { tripId: string }) {
  const id = decodeURIComponent(tripId);
  const { data: t, error, loading, reload } = useLoad<TripData>(() => api.curator.trip(id), [id]);
  const { open, busy } = useOpenTripDocument();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [passportOpen, setPassportOpen] = useState(false);
  const [passportForm, setPassportForm] = useState<Record<string, { passportNumber: string; nationality: string; passportExpiry: string; dateOfBirth: string }>>({});
  const [sendingPassports, setSendingPassports] = useState(false);
  const [messaging, setMessaging] = useState(false);
  const [changing, setChanging] = useState(false);
  const [changeText, setChangeText] = useState("");
  const [sendingChange, setSendingChange] = useState(false);

  if (!t) {
    return (
      <div className="space-y-4">
        <Link href="/agent/trips" className={goldLinkCls}>
          ← My trips
        </Link>
        <LoadState loading={loading} error={error} onRetry={reload} />
      </div>
    );
  }

  const onFile = async (file?: File | null) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setNotice({ tone: "err", text: "The file is larger than 4 MB. Send a smaller PDF or image." });
      return;
    }
    setUploading(true);
    setNotice(null);
    try {
      const proofUrl = await readFileAsDataUrl(file);
      const res = await api.curator.uploadProof(t.token, { proofUrl, proofName: file.name });
      setNotice({ tone: "ok", text: `Proof uploaded for ${res?.data?.invoiceNumber || "the open invoice"}. The desk confirms once the money arrives.` });
      toast(`Transfer proof sent to the desk for ${res?.data?.invoiceNumber || "the open invoice"}.`);
      reload();
    } catch (err: any) {
      setNotice({ tone: "err", text: err?.message || "The proof could not be uploaded." });
      toast(err?.message || "The proof could not be uploaded.", "error");
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const missing = t.passengers.filter((p) => !p.complete);
  const openPassports = () => {
    const init: typeof passportForm = {};
    missing.forEach((p) => (init[p.id] = { passportNumber: "", nationality: p.nationality || "", passportExpiry: p.passportExpiry || "", dateOfBirth: "" }));
    setPassportForm(init);
    setPassportOpen(true);
  };
  const sendPassports = async () => {
    const list = missing
      .map((p) => ({ id: p.id, name: p.name, ...passportForm[p.id] }))
      .filter((p) => p.passportNumber && p.passportNumber.trim());
    if (!list.length) return;
    setSendingPassports(true);
    try {
      await api.curator.sendPassports(t.token, list);
      setPassportOpen(false);
      setNotice({ tone: "ok", text: `Passport details sent for ${list.length} passenger${list.length === 1 ? "" : "s"}.` });
      toast(`Passport details for ${list.length} passenger${list.length === 1 ? "" : "s"} sent to the desk.`);
      reload();
    } catch (err: any) {
      toast(err?.message || "The passport details could not be sent.", "error");
    } finally {
      setSendingPassports(false);
    }
  };

  const askChange = async () => {
    if (!changeText.trim()) return;
    setSendingChange(true);
    try {
      await api.curator.askTripChange(t.token, changeText.trim());
      setChanging(false);
      setChangeText("");
      setNotice({ tone: "ok", text: "Sent to the desk. You see the revised trip here once it is saved." });
      toast("Change request sent to the desk.");
    } catch (err: any) {
      toast(err?.message || "The change could not be sent.", "error");
    } finally {
      setSendingChange(false);
    }
  };

  return (
    <div>
      <div className="ph">
        <div>
          <div style={{ fontSize: 20 }}>
            <Oref value={refText(t.ref)} /> <span style={{ fontSize: 18 }}>· {t.title}</span>
          </div>
          <div className="s">{t.sub.join(" · ")}</div>
        </div>
        <div className="acts">
          <MessageDeskButton onClick={() => setMessaging(true)} />
          {!t.badges.cancelled && t.badges.contract === "signed" && (
            <button type="button" className="btn" onClick={() => setChanging((x) => !x)}>
              Ask for a change
            </button>
          )}
        </div>
      </div>
      <div className="status">
        {t.badges.cancelled ? (
          <span className="pill bad">Cancelled</span>
        ) : t.badges.contract !== "signed" ? (
          <span className="pill warn">Contract awaiting signature</span>
        ) : t.badges.open > 0 ? (
          <span className="pill warn">Booked · awaiting payment</span>
        ) : (
          <span className="pill ok">Paid</span>
        )}
        <span className="s">
          {t.badges.cancelled
            ? "This trip was cancelled."
            : [t.badges.open > 0 ? `${money(t.badges.open, t.currency)} open` : "", t.badges.missingPassports > 0 ? `${t.badges.missingPassports} passport${t.badges.missingPassports === 1 ? "" : "s"} missing · send them at least 48 h before departure` : ""]
                .filter(Boolean)
                .join(" · ") || "Everything is in place."}
        </span>
      </div>
      {changing && (
        <div className="card">
          <h2>Ask for a change · {refText(t.ref)}</h2>
          <p className="text-[14px] text-[#93A1B5] m-0">The desk revises the booking: date, route or aircraft changes need a revised agreement; same-day times are only logged.</p>
          <textarea value={changeText} onChange={(e) => setChangeText(e.target.value)} rows={3} className={`${fieldCls} resize-none`} placeholder="e.g. Move the return flight one day later" autoFocus />
          <div className="flex justify-end gap-2">
            <GhostButton onClick={() => setChanging(false)}>Cancel</GhostButton>
            <GoldButton onClick={askChange} disabled={sendingChange || !changeText.trim()}>
              {sendingChange ? "Sending…" : "Send to the desk"}
            </GoldButton>
          </div>
        </div>
      )}

      <div className="grid2">
        <div className="space-y-6">
          <Card title="Payment">
            {t.invoices.length === 0 ? (
              <p className="text-[15px] text-[#93A1B5] m-0">No invoice yet. It appears here when the desk issues it.</p>
            ) : (
              <div className="space-y-2.5">
                {t.invoices.map((inv) => (
                  <div key={inv.number} className="flex items-center justify-between gap-4">
                    <span className="text-[17px] text-white">
                      <DocRef value={invRef(inv.number)} mono={false} /> · {inv.label}
                    </span>
                    <Badge tone={inv.status.tone} className="min-w-[180px] justify-start">
                      {inv.status.text}
                    </Badge>
                  </div>
                ))}
              </div>
            )}

            {t.canUploadProof && (
              <div
                className="mt-5 border-2 border-dashed border-[#2A3749] rounded-xl px-6 py-7 text-center"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  onFile(e.dataTransfer.files?.[0]);
                }}
              >
                <div className="text-[19px] font-bold text-white">Client paid? Upload the transfer proof</div>
                <div className="text-[15px] text-[#93A1B5] mt-1">The desk confirms once the money arrives. Until then it shows amber.</div>
                <input
                  ref={fileInput}
                  type="file"
                  accept="application/pdf,image/*"
                  className="hidden"
                  onChange={(e) => onFile(e.target.files?.[0])}
                />
                <GhostButton className="mt-4" disabled={uploading} onClick={() => fileInput.current?.click()}>
                  {uploading ? "Uploading…" : "Choose file"}
                </GhostButton>
              </div>
            )}
            {notice && <div className={`mt-4 text-[14px] ${notice.tone === "ok" ? "text-[#6BD49E]" : "text-[#F08C8C]"}`}>{notice.text}</div>}
          </Card>

          <Card title="Passengers">
            {t.passengers.length === 0 ? (
              <p className="text-[15px] text-[#93A1B5] m-0">No passengers on the manifest yet.</p>
            ) : (
              <div className="space-y-2.5">
                {t.passengers.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-4">
                    <span className="text-[17px] text-white">{p.name}</span>
                    {p.complete ? <Badge tone="green">Complete</Badge> : <Badge tone="amber">▲ Passport</Badge>}
                  </div>
                ))}
              </div>
            )}
            {missing.length > 0 && (
              <GhostButton className="mt-5" onClick={openPassports}>
                Send passport details
              </GhostButton>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Documents">
            <div className="space-y-2.5">
              {t.documents.map((d, i) => {
                const key = `${d.docType}-${i}`;
                return (
                  <div key={key} className="flex items-center justify-between gap-4">
                    <span className="text-[17px] text-white">
                      {d.label} {d.ref && <DocRef value={d.ref} mono={false} className="text-[15px]" />}
                    </span>
                    {d.ready ? (
                      <button
                        type="button"
                        disabled={busy === key}
                        onClick={() =>
                          d.file ? downloadCuratorFile(d.bookingId, d.file) : d.docType && open(key, d.bookingId, d.docType, { invoice: d.invoice, creditNote: d.creditNote })
                        }
                        className={`${goldLinkCls} disabled:opacity-50`}
                      >
                        {busy === key ? "…" : "PDF"}
                      </button>
                    ) : (
                      <span className="text-[15px] text-[#93A1B5]">when ready</span>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>

          <Card title="Messages with the desk">
            <DeskThread threadKey={t.threadKey || `TRI-${t.token}`} height="max-h-[360px]" />
          </Card>

          {t.clientLink && <ClientTripPageCard tripId={t.bookingId || t.token} initial={t.clientLink} />}

          <Card title="Your mark-up">
            <div className="flex items-center justify-between text-[17px] text-white">
              <span>Mark-up on this trip</span>
              <span>{money(t.commission.amount, t.commission.currency, 2)}</span>
            </div>
            <div className="text-[15px] text-[#93A1B5] mt-2">{t.commission.note}</div>
          </Card>
        </div>
      </div>

      {passportOpen && (
        <Modal title="Send passport details" onClose={() => setPassportOpen(false)} width="max-w-2xl">
          <div className="space-y-5">
            {missing.map((p) => {
              const f = passportForm[p.id] || { passportNumber: "", nationality: "", passportExpiry: "", dateOfBirth: "" };
              const set = (k: keyof typeof f, v: string) => setPassportForm((prev) => ({ ...prev, [p.id]: { ...f, [k]: v } }));
              return (
                <div key={p.id}>
                  <div className="text-[16px] font-bold text-white mb-2">{p.name}</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className={labelCls}>Passport no.</label>
                      <input className={fieldCls} value={f.passportNumber} onChange={(e) => set("passportNumber", e.target.value)} />
                    </div>
                    <div>
                      <label className={labelCls}>Nationality</label>
                      <input className={fieldCls} value={f.nationality} onChange={(e) => set("nationality", e.target.value)} />
                    </div>
                    <div>
                      <label className={labelCls}>Expires</label>
                      <input type="date" className={fieldCls} value={f.passportExpiry} onChange={(e) => set("passportExpiry", e.target.value)} />
                    </div>
                    <div>
                      <label className={labelCls}>Date of birth</label>
                      <input type="date" className={fieldCls} value={f.dateOfBirth} onChange={(e) => set("dateOfBirth", e.target.value)} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex justify-end mt-6">
            <GoldButton onClick={sendPassports} disabled={sendingPassports || !Object.values(passportForm).some((f) => f.passportNumber.trim())}>
              {sendingPassports ? "Sending…" : "Send to the desk"}
            </GoldButton>
          </div>
        </Modal>
      )}
      {messaging && <DeskThreadModal threadKey={t.threadKey || `TRI-${t.token}`} title={t.ref} onClose={() => setMessaging(false)} />}
    </div>
  );
}
