"use client";

import React, { useEffect, useState } from "react";
import { api } from "@/lib/api";

/**
 * Card scan (public, phone screen · prototype scanPage): who introduced the person, and "Send me to the desk".
 * The code changes after every scan, so the page asks for a fresh scan when it is no longer valid.
 */
export default function ScanPage({ params }: { params: { cardId: string } }) {
  const code = decodeURIComponent(params.cardId || "");
  const [curator, setCurator] = useState<{ name: string; tier: string } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "invalid" | "sent">("loading");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [need, setNeed] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.publicScan
      .get(code)
      .then((r) => {
        setCurator(r.data.curator);
        setState("ready");
      })
      .catch(() => setState("invalid"));
  }, [code]);

  const send = async () => {
    setError("");
    if (!name.trim()) return setError("Enter your name.");
    if (!phone.trim()) return setError("Enter a phone or WhatsApp number.");
    setBusy(true);
    try {
      await api.publicScan.send(code, { name: name.trim(), phone: phone.trim(), need: need.trim() });
      setState("sent");
    } catch (err: any) {
      setError(err?.message || "Could not send. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ds cp" style={{ display: "flex", justifyContent: "center", padding: "40px 16px" }}>
      <div style={{ width: "100%", maxWidth: 440 }}>
        <div className="card" style={{ textAlign: "center" }}>
          {state === "loading" && <p className="mu">Loading…</p>}
          {state === "invalid" && (
            <>
              <h2>This code has been used</h2>
              <p className="s">Card codes change after every scan. Ask for a fresh scan of the card.</p>
            </>
          )}
          {state === "sent" && (
            <>
              <h2>Thank you</h2>
              <p className="s">The desk contacts you within the hour.</p>
            </>
          )}
          {state === "ready" && curator && (
            <>
              <div className="mu">INTRODUCED BY</div>
              <div style={{ fontSize: 20, fontWeight: 600, margin: "4px 0" }}>{curator.name}</div>
              <div className="s">{curator.tier || "Founding"} Curator · OrbAero private aviation</div>
              <div style={{ margin: "16px 0", display: "flex", flexDirection: "column", gap: 10, textAlign: "left" }}>
                <div>
                  <label className="f">Your name</label>
                  <input className="in" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
                </div>
                <div>
                  <label className="f">Phone or WhatsApp</label>
                  <input className="in" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" />
                </div>
                <div>
                  <label className="f">What do you need? (optional)</label>
                  <input className="in" value={need} onChange={(e) => setNeed(e.target.value)} />
                </div>
              </div>
              {error && (
                <p className="s" style={{ color: "var(--red)" }}>
                  {error}
                </p>
              )}
              <button type="button" className="btn p" style={{ width: "100%", justifyContent: "center" }} onClick={send} disabled={busy}>
                {busy ? "Sending…" : "Send me to the desk"}
              </button>
              <div className="mu" style={{ marginTop: 10 }}>
                The desk contacts you within the hour. Code {code} · refreshes after this scan.
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
