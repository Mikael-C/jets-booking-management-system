"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import CharterAgreementDoc from "@/components/documents/CharterAgreementDoc";
import { documentPdfDataUri } from "@/lib/pdfExporter";
import { agreementLinksFor, docMoney, documentPricing } from "@/lib/documentData";
import NameFields from "@/components/ui/NameFields";

interface SignInfo {
  number: string;
  quote: string;
  signed: boolean;
  signedAt: string | null;
  signedBy: string;
  wetPending: boolean;
  /** Signed (online or by hand), waiting for OrbAero to confirm the booking */
  pendingConfirmation?: { signedBy: string; signedAt: string | null; online: boolean } | null;
  signer: { name: string; position: string; email: string; company: string };
  versions: { C1: string; C2: string; C3: string; C5: string };
  links: any;
  booking: any;
}

/** Signature box: draw with a mouse, finger or pen. */
function SignaturePad({ onChange }: { onChange: (dataUrl: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const drawn = useRef(false);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
    c.width = w * ratio;
    c.height = h * ratio;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111827";
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e: React.PointerEvent) => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ref.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    const p = pos(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const p = pos(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    drawn.current = true;
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (drawn.current && ref.current) onChange(ref.current.toDataURL("image/png"));
  };
  const clear = () => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.restore();
    drawn.current = false;
    onChange("");
  };
  return (
    <div>
      <canvas
        ref={ref}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerLeave={up}
        style={{ width: "100%", height: 110, borderRadius: 10, border: "1px dashed #cdbb93", background: "#fff", touchAction: "none", cursor: "crosshair", display: "block" }}
      />
      <div className="mu" style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
        <span>Sign in the box</span>
        <span className="link" onClick={clear}>
          Clear
        </span>
      </div>
    </div>
  );
}

/** S-SignAgreement: the client reads the agreement, confirms four points, signs and enters the emailed code. */
export default function SignAgreementPage({ params }: { params: { number: string } }) {
  const [key, setKey] = useState("");
  const [info, setInfo] = useState<SignInfo | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [checks, setChecks] = useState({ flights: false, legal: false, passengers: false, authorised: false });
  const [name, setName] = useState("");
  const [position, setPosition] = useState("");
  const [signature, setSignature] = useState("");
  const [code, setCode] = useState("");
  const [codeSentTo, setCodeSentTo] = useState("");
  const [sendingCode, setSendingCode] = useState(false);
  const [signing, setSigning] = useState(false);
  const [result, setResult] = useState<any | null>(null);
  const [signedPreview, setSignedPreview] = useState<any | null>(null);

  const load = useCallback(async (k: string) => {
    try {
      const res = await api.sign.get(params.number, k, window.location.origin);
      setInfo(res.data);
      setName(res.data?.signer?.name || "");
      setPosition(res.data?.signer?.position || "");
      setState("ready");
    } catch (err: any) {
      // An options quote is chosen first (build pack §6 F6): go to the quote link
      if (err?.code === "CHOOSE_OPTION" && err?.data?.quoteLink) {
        window.location.replace(err.data.quoteLink);
        return;
      }
      setError(err?.message || "This signing link could not be opened.");
      setState("error");
    }
  }, [params.number]);

  useEffect(() => {
    const k = new URLSearchParams(window.location.search).get("k") || "";
    setKey(k);
    if (!k) {
      setError("This signing link is incomplete. Open the link from your email.");
      setState("error");
      return;
    }
    load(k);
  }, [load]);

  const sendCode = async () => {
    setSendingCode(true);
    setError("");
    try {
      const res = await api.sign.code(params.number, key);
      setCodeSentTo(res.data.sentTo);
    } catch (err: any) {
      setError(err?.message || "The code could not be sent.");
    } finally {
      setSendingCode(false);
    }
  };

  const allTicked = checks.flights && checks.legal && checks.passengers && checks.authorised;
  const ready = Boolean(allTicked && name.trim().length > 1 && position.trim().length > 1 && signature && /^\d{6}$/.test(code.replace(/\s+/g, "")));

  const sign = async () => {
    if (!info || !ready || signing) return;
    setSigning(true);
    setError("");
    try {
      // The signed copy: the agreement with the client's signature and the countersignature, as one PDF
      const company = info.booking?.documentSnapshot?.company || {};
      setSignedPreview({
        ...info.booking,
        isContractSigned: true,
        contractSignedBy: name,
        contractSignedDate: new Date().toISOString().slice(0, 10),
        contractSignature: { method: "online", name, position, signatureImage: signature, signedAt: new Date().toISOString(), email: "" },
        countersignature: { name: company.representativeName || "", title: company.signatoryTitle || "", at: new Date().toISOString() }
      });
      await new Promise((r) => setTimeout(r, 150));
      const pdf = (await documentPdfDataUri("signed-agreement-pdf", { scale: 1.5, quality: 0.85 })) || "";
      const res = await api.sign.sign(params.number, key, {
        checks,
        name: name.trim(),
        position: position.trim(),
        signature,
        code: code.replace(/\s+/g, ""),
        pdf: pdf.length < 7.5 * 1024 * 1024 ? pdf : "",
        origin: window.location.origin
      });
      setResult(res.data);
    } catch (err: any) {
      setError(err?.message || "The agreement could not be signed. Please try again.");
    } finally {
      setSigning(false);
    }
  };

  const booking = info?.booking;
  const pricing = booking ? documentPricing(booking) : null;
  const links = booking ? agreementLinksFor(booking) : null;
  const v = info?.versions || ({} as any);
  const [showDoc, setShowDoc] = useState(false);

  // Summary for the card header (prototype: route · dates, aircraft, passengers, total)
  const legs: any[] = (booking?.legs || []).filter((l: any) => !l?.isCancelled);
  const place = (a: any) => String(a?.city || a?.name || a?.icao || "").split(",")[0];
  const first = legs[0];
  const last = legs[legs.length - 1];
  const roundTrip = legs.length > 1 && first?.origin?.icao && first?.origin?.icao === last?.destination?.icao;
  const route = first ? `${place(first.origin)} ${roundTrip ? "⇄" : "→"} ${place(roundTrip ? first.destination : last.destination)}` : "";
  const dayOf = (d?: string) => (d ? new Date(`${d}T12:00:00`) : null);
  const d1 = dayOf(first?.flightDate);
  const d2 = dayOf(last?.flightDate);
  const fmtDay = (d: Date | null, withMonth = true) => (d ? d.toLocaleDateString("en-GB", withMonth ? { day: "numeric", month: "short" } : { day: "numeric" }) : "");
  const dates =
    d1 && d2 && legs.length > 1 && d1.getTime() !== d2.getTime()
      ? d1.getMonth() === d2.getMonth()
        ? `${fmtDay(d1, false)}–${fmtDay(d2)}`
        : `${fmtDay(d1)} – ${fmtDay(d2)}`
      : fmtDay(d1);
  const aircraft = String(booking?.aircraft?.name || first?.aircraftType || first?.aircraftSpec?.name || "");
  // Passengers per leg (P2-12): "5" when every leg carries the same, else "4 / 5 / 5"
  const pax = (() => {
    const legsAll: any[] = Array.isArray(booking?.legs) ? booking.legs.filter((l: any) => l && !l.isCancelled) : [];
    const counts = legsAll.map((l: any) => Number(l.paxCount) || (Array.isArray(l.passengers) ? l.passengers.length : 0) || 0);
    if (counts.some((n) => n > 0)) return Array.from(new Set(counts)).length > 1 ? counts.join(" / ") : String(counts[0]);
    return String(Math.max(Number(booking?.paxCount) || 0, Number(first?.paxCount) || 0, Array.isArray(first?.passengers) ? first.passengers.length : 0) || "");
  })();
  const company = String(booking?.documentSnapshot?.company?.legalEntity || "OrbAero GmbH");

  return (
    <div className="ds" style={{ background: "var(--cream)", minHeight: "100vh" }}>
      <div className="sign">
        {state === "loading" && <div className="card s">Loading the agreement…</div>}
        {state === "error" && (
          <div className="card" style={{ color: "var(--red)" }}>
            {error}
          </div>
        )}

        {state === "ready" && info && (
          <div className="card">
            <div className="mu">
              CHARTER AGREEMENT {info.number} · {company}
            </div>
            <h1 style={{ margin: "6px 0" }}>{[route, dates].filter(Boolean).join(" · ") || info.number}</h1>
            {/* Wraps on a phone: the total takes a full row rather than spilling out of its box */}
            <div style={{ margin: "12px 0", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))", gap: 10 }}>
              <div className="stat" style={{ minWidth: 0 }}>
                <span className="s">Aircraft</span>
                <b style={{ fontSize: 16, whiteSpace: "normal", overflowWrap: "anywhere" }}>{aircraft || "—"}</b>
              </div>
              <div className="stat" style={{ minWidth: 0 }}>
                <span className="s">Passengers</span>
                <b style={{ fontSize: 16 }}>{pax || "—"}</b>
              </div>
              <div className="stat" style={{ minWidth: 0 }}>
                <span className="s">Total</span>
                <b style={{ fontSize: 16, whiteSpace: "nowrap" }}>{pricing ? docMoney(pricing.total, pricing.currency) : "—"}</b>
              </div>
            </div>
            <div className="row" style={{ borderTop: 0, paddingTop: 0 }}>
              <span className="link" onClick={() => setShowDoc((x) => !x)}>
                {showDoc ? "Hide the full agreement" : "Read the full agreement"}
              </span>
            </div>
            {showDoc && (
              <div style={{ overflowX: "auto", border: "1px solid var(--line)", borderRadius: 10, margin: "6px 0 12px" }}>
                <CharterAgreementDoc booking={booking} />
              </div>
            )}

            {(result && result.pending) || (!info.signed && (info.pendingConfirmation || info.wetPending)) ? (
              <div className="note" style={{ background: "#e3f1e6", borderColor: "#bfdcc6", color: "var(--green)", marginTop: 12 }}>
                <b>Agreement signed.</b>{" "}
                {result && result.pending ? (
                  <>
                    Thank you. {info.number} is signed and is now with OrbAero. We confirm your booking shortly and send you the
                    countersigned agreement and your signature certificate by email.
                  </>
                ) : (
                  <>
                    {info.pendingConfirmation?.signedBy ? `Signed by ${info.pendingConfirmation.signedBy}` : "A signed copy has been received"}
                    {info.pendingConfirmation?.signedAt
                      ? ` on ${new Date(info.pendingConfirmation.signedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`
                      : ""}
                    . OrbAero is confirming the booking.
                  </>
                )}
              </div>
            ) : result || info.signed ? (
              <div className="note" style={{ background: "#e3f1e6", borderColor: "#bfdcc6", color: "var(--green)", marginTop: 12 }}>
                <b>Agreement signed.</b>{" "}
                {result ? (
                  <>
                    {info.number} is signed and countersigned, and booking <b>{result.tripNumber}</b> is confirmed.
                    {result.invoice && (
                      <>
                        {" "}
                        Invoice {result.invoice.number} · {docMoney(result.invoice.amount, pricing?.currency)}
                        {result.invoice.dueDate ? ` · due ${new Date(result.invoice.dueDate).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}.
                      </>
                    )}{" "}
                    {result.emailed
                      ? "The countersigned agreement and your signature certificate are on their way by email."
                      : "Your representative will send you the countersigned agreement and your signature certificate."}
                  </>
                ) : (
                  <>
                    Signed by {info.signedBy}
                    {info.signedAt ? ` on ${new Date(info.signedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}.
                  </>
                )}
              </div>
            ) : info.booking?.isCancelled ? (
              <div className="note" style={{ marginTop: 12 }}>
                This agreement has been replaced by a newer version. Please use the link in the latest email.
              </div>
            ) : (
              <>
                {(
                  [
                    ["flights", <>I confirm the flights, aircraft, times and price{pricing ? ` of ${docMoney(pricing.total, pricing.currency)}` : ""}.</>],
                    [
                      "legal",
                      <>
                        I accept the{" "}
                        <a className="link" href={links?.terms.href} target="_blank" rel="noopener noreferrer">
                          Brokerage Terms{v.C1 ? ` ${v.C1}` : ""}
                        </a>
                        ,{" "}
                        <a className="link" href={links?.cancellation.href} target="_blank" rel="noopener noreferrer">
                          Cancellation Policy{v.C3 ? ` ${v.C3}` : ""}
                        </a>{" "}
                        and{" "}
                        <a className="link" href={links?.privacy.href} target="_blank" rel="noopener noreferrer">
                          Privacy Notice{v.C5 ? ` ${v.C5}` : ""}
                        </a>
                        .
                      </>
                    ],
                    ["passengers", <>I will send passenger names and passports at least 48 hours before departure.</>],
                    ["authorised", <>I am authorised to sign for {info.signer.company || "the client"}.</>]
                  ] as [keyof typeof checks, React.ReactNode][]
                ).map(([k, text]) => (
                  <label key={k} style={{ display: "flex", gap: 10, margin: "8px 0", cursor: "pointer" }}>
                    <input type="checkbox" checked={checks[k]} onChange={(e) => setChecks({ ...checks, [k]: e.target.checked })} />
                    <span>{text}</span>
                  </label>
                ))}

                <NameFields value={name} onChange={(full) => setName(full)} style={{ marginTop: 10 }} />
                <div className="grid3" style={{ marginTop: 10 }}>
                  <div>
                    <label className="f">Position</label>
                    <input className="in" value={position} onChange={(e) => setPosition(e.target.value)} placeholder="e.g. Director" />
                  </div>
                  <div>
                    <label className="f">One-time code (sent by email)</label>
                    <input
                      className="in"
                      inputMode="numeric"
                      maxLength={7}
                      placeholder="6-digit code"
                      value={code}
                      onChange={(e) => setCode(e.target.value.replace(/[^0-9 ]/g, ""))}
                    />
                    <div className="mu" style={{ marginTop: 4 }}>
                      <span className="link" onClick={() => !sendingCode && sendCode()}>
                        {sendingCode ? "Sending…" : codeSentTo ? "Send a new code" : `Email me a code${info.signer.email ? ` (${info.signer.email})` : ""}`}
                      </span>
                      {codeSentTo ? ` · sent to ${codeSentTo}, valid 15 minutes` : ""}
                    </div>
                  </div>
                </div>

                <div style={{ margin: "12px 0" }}>
                  <SignaturePad onChange={setSignature} />
                </div>

                {error && (
                  <p className="s" style={{ color: "var(--red)" }}>
                    {error}
                  </p>
                )}

                <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 12 }}>
                  {!ready && <span className="mu">Tick all four, fill in your name and position, sign and enter the code.</span>}
                  <button type="button" className="btn p" onClick={sign} disabled={!ready || signing}>
                    {signing ? "Signing…" : "Sign and confirm booking"}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* The signed copy is drawn here, off screen, to make the PDF kept with the trip */}
        {signedPreview && (
          <div aria-hidden style={{ position: "fixed", left: -12000, top: 0, width: 820 }}>
            <div id="signed-agreement-pdf">
              <CharterAgreementDoc booking={signedPreview} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
