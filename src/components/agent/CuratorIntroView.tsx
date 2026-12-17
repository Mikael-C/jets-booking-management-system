"use client";

import React, { useState } from "react";
import { api } from "@/lib/api";
import { IntroCards } from "@/components/ui/IntroCards";
import { LoadState, Modal, useLoad } from "./curatorUi";
import type { CuratorIntroductions } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";

/** Curator portal · Introductions (Patrons, prototype cIntro). */
export default function CuratorIntroView() {
  const { data, error, loading, reload } = useLoad<CuratorIntroductions>(() => api.curator.introductions(), []);
  const [open, setOpen] = useState(false);

  if (!data) {
    if (error && /Founding|Patron/i.test(error)) return <div className="card">Introductions are for Patrons.</div>;
    return <LoadState loading={loading} error={error} onRetry={reload} />;
  }
  return (
    <>
      <div className="ph">
        <h1>Introductions</h1>
        <div className="acts">
          <a className="btn" href={`/scan/${data.code}`} target="_blank" rel="noopener noreferrer">
            Preview what a client sees
          </a>
          <button type="button" className="btn p" onClick={() => setOpen(true)}>
            Introduce a client
          </button>
        </div>
      </div>
      <IntroCards
        code={data.code}
        scans={data.scans}
        rules={
          data.rule
            ? {
                window: Number(data.rule.window) || 3,
                rescan: /continue/i.test(String(data.rule.rescan || "")) ? "continue" : "fresh",
                goesTo: /patron|curator/i.test(String(data.rule.goesTo || "")) ? "curator" : "desk",
                windowText: data.rule.windowText,
                rescanText: data.rule.rescan,
                goesToText: data.rule.goesTo
              }
            : null
        }
      />
      {open && (
        <IntroduceModal
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            reload();
          }}
        />
      )}
    </>
  );
}

function IntroduceModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [need, setNeed] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!name.trim()) return toast("Enter the client’s name.", "error");
    if (!phone.trim() && !email.trim()) return toast("Enter a phone number or an email.", "error");
    setBusy(true);
    try {
      await api.curator.introduce({ name: name.trim(), phone: phone.trim(), email: email.trim(), need: need.trim() });
      toast("Sent to the desk. They contact your client within the hour; you are credited for the next 3 bookings.");
      onDone();
    } catch (err: any) {
      toast(err?.message || "Could not send.", "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Introduce a client" onClose={onClose} width="max-w-md">
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div>
          <label className="f">Client name</label>
          <input className="in" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        <div>
          <label className="f">Phone or WhatsApp</label>
          <input className="in" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
        </div>
        <div>
          <label className="f">Email (optional)</label>
          <input className="in" value={email} onChange={(e) => setEmail(e.target.value)} inputMode="email" />
        </div>
        <div>
          <label className="f">What do they need? (optional)</label>
          <input className="in" value={need} onChange={(e) => setNeed(e.target.value)} placeholder="Lagos to London, early December" />
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn p" onClick={send} disabled={busy}>
          {busy ? "Sending…" : "Send to the desk"}
        </button>
      </div>
    </Modal>
  );
}
