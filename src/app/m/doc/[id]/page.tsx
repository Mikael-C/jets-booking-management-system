"use client";

/**
 * One client document for the Curator app (Orbelo Curator Mobile): the same quotation, charter agreement, invoice
 * or flight brief the web portal makes, laid out for a phone. The app opens this page in its document viewer,
 * signed in with the Curator's session; "Share PDF" makes the same A4 PDF as the portal and hands it to the app's
 * share sheet (in a normal browser it downloads). ?share=1 makes the PDF as soon as the page is ready.
 *   /m/doc/<bookingId>?type=quotation|charter_agreement|invoice|flight_brief&inv=<number>&amt=<amount>&share=1
 */
import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { normalizeBooking } from "@/lib/aviationContext";
import { invoiceDocBooking } from "@/lib/financeDocs";
import { documentPdfDataUri } from "@/lib/pdfExporter";
import type { Booking } from "@/types/aviation";
import QuotationDoc from "@/components/documents/QuotationDoc";
import CharterAgreementDoc from "@/components/documents/CharterAgreementDoc";
import InvoiceDoc from "@/components/documents/InvoiceDoc";
import FlightBriefDoc from "@/components/documents/FlightBriefDoc";

type Kind = "quotation" | "charter_agreement" | "invoice" | "flight_brief";
const KINDS: Kind[] = ["quotation", "charter_agreement", "invoice", "flight_brief"];
const NAMES: Record<Kind, string> = {
  quotation: "Quotation",
  charter_agreement: "Charter_Agreement",
  invoice: "Tax_Invoice",
  flight_brief: "Flight_Brief"
};
const A4 = 794;

function MobileDocument({ id }: { id: string }) {
  const params = useSearchParams();
  const kindParam = String(params?.get("type") || "quotation") as Kind;
  const kind: Kind = KINDS.includes(kindParam) ? kindParam : "quotation";
  const autoShare = params?.get("share") === "1";
  const [booking, setBooking] = useState<Booking | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState(1);
  const shared = useRef(false);

  useEffect(() => {
    let alive = true;
    api.bookings
      .get(id)
      .then((res: any) => {
        if (!alive) return;
        let b = normalizeBooking(res?.data || res);
        const inv = params?.get("inv");
        const amt = Number(params?.get("amt"));
        if (kind === "invoice" && inv && amt > 0) b = invoiceDocBooking(b, { number: inv, amount: amt });
        setBooking(b);
      })
      .catch((err: any) => alive && setError(err?.status === 401 ? "Your session has ended. Sign in again in the app." : err?.message || "The document could not be loaded."));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, kind]);

  // The A4 page shrinks to the phone's width (the PDF itself is always made at A4)
  useEffect(() => {
    const fit = () => setZoom(Math.min(1, (window.innerWidth - 16) / A4));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const fileName = booking ? `Orbelo_${NAMES[kind]}_${booking.tripNumber || id}.pdf` : "Orbelo_Document.pdf";

  const share = useCallback(async () => {
    if (!booking || busy) return;
    setBusy(true);
    setError("");
    try {
      await new Promise((r) => setTimeout(r, 300));
      const dataUri = await documentPdfDataUri("m-doc-content", { scale: 2, quality: 0.92 });
      if (!dataUri) throw new Error("The PDF could not be made.");
      const rn = (window as any).ReactNativeWebView;
      if (rn && typeof rn.postMessage === "function") {
        rn.postMessage(JSON.stringify({ type: "pdf", fileName, dataUri }));
      } else {
        const a = document.createElement("a");
        a.href = dataUri;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (err: any) {
      setError(err?.message || "The PDF could not be made.");
    } finally {
      setBusy(false);
    }
  }, [booking, busy, fileName]);

  useEffect(() => {
    if (!autoShare || !booking || shared.current) return;
    shared.current = true;
    // Photos first, then the PDF
    const t = setTimeout(share, 600);
    return () => clearTimeout(t);
  }, [autoShare, booking, share]);

  return (
    <div style={{ minHeight: "100vh", background: "#EDE8DF", paddingBottom: 84 }}>
      {error ? (
        <div style={{ padding: 24, textAlign: "center", color: "#B42318", fontFamily: "Manrope, sans-serif" }}>{error}</div>
      ) : null}
      {!booking && !error ? (
        <div style={{ padding: 40, textAlign: "center", color: "#5B6578", fontFamily: "Manrope, sans-serif" }}>Loading the document…</div>
      ) : null}
      {booking ? (
        <div style={{ padding: "8px 8px 0", overflowX: "hidden" }}>
          <div style={{ width: A4, zoom } as React.CSSProperties}>
            <div id="m-doc-content">
              {kind === "quotation" && <QuotationDoc booking={booking} />}
              {kind === "charter_agreement" && <CharterAgreementDoc booking={booking} />}
              {kind === "invoice" && <InvoiceDoc booking={booking} />}
              {kind === "flight_brief" && <FlightBriefDoc booking={booking} />}
            </div>
          </div>
        </div>
      ) : null}
      {booking ? (
        <div
          style={{
            position: "fixed",
            left: 0,
            right: 0,
            bottom: 0,
            padding: "12px 16px calc(12px + env(safe-area-inset-bottom))",
            background: "rgba(244,241,234,.96)",
            borderTop: "1px solid #E0DAD0",
            display: "flex",
            gap: 10,
            alignItems: "center"
          }}
        >
          <span style={{ flex: 1, fontFamily: "Manrope, sans-serif", fontSize: 13, color: "#5B6578" }}>
            {busy ? "Making the PDF…" : "The client sees this document."}
          </span>
          <button
            type="button"
            onClick={share}
            disabled={busy}
            style={{
              border: 0,
              borderRadius: 14,
              padding: "12px 18px",
              fontFamily: "Manrope, sans-serif",
              fontWeight: 700,
              fontSize: 14,
              color: "#1E2D44",
              background: busy ? "#E6D9B4" : "linear-gradient(90deg,#D08A1E,#E0601A)",
              opacity: busy ? 0.7 : 1
            }}
          >
            {busy ? "Making…" : "Share PDF"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default function MobileDocumentPage({ params }: { params: { id: string } }) {
  return (
    <Suspense fallback={null}>
      <MobileDocument id={decodeURIComponent(params.id)} />
    </Suspense>
  );
}
