"use client";
import { Ref as Oref } from "@/components/ui/proto";
import React, { useMemo, useState } from "react";
import TablePager, { usePagedRows } from "@/components/ui/TablePager";
import { api } from "@/lib/api";
import type { DocumentType } from "@/lib/aviationContext";
import { Badge, DocRef, LoadState, PageTitle, Ref, cardCls, fieldCls, goldLinkCls, refText, tdCls, thCls, useLoad, useOpenTripDocument } from "./curatorUi";

interface SharedDoc {
  code: string;
  title: string;
  note: string;
  noteBold: boolean;
  version: string;
  updated: string;
  kind: "agreement" | "conduct" | "kit" | "brochure" | "pdf";
  acknowledged: boolean;
  signed: boolean;
}
interface DeskDoc {
  key: string;
  label: string;
  ref: Ref;
  title: string;
  version: string;
  updated: string;
  bookingId: string;
  docType: DocumentType;
  invoice?: { number: string; amount: number };
  creditNote?: any;
}
interface DocsData {
  shared: SharedDoc[];
  desk: DeskDoc[];
  user: { name: string; email: string };
}

const esc = (s: string) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

/** Opens a shared document as a printable page carrying the Curator's name and the date. */
function printLibraryDocument(d: any, forward = false) {
  const w = window.open("", "_blank");
  if (!w) {
    alert("Allow pop-ups for this site to download the PDF.");
    return;
  }
  const date = new Date(d.downloadedAt || Date.now()).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const body = esc(d.content || d.description || "").replace(/\n/g, "<br/>");
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.title)} ${esc(d.version)}</title>
<style>
body{font-family:Inter,Arial,sans-serif;color:#0B121C;margin:48px;line-height:1.55}
h1{font-size:26px;margin:0 0 4px}
.meta{color:#5F6E82;font-size:13px;margin-bottom:28px}
.mark{position:fixed;bottom:24px;left:48px;right:48px;font-size:11px;color:#8C96A3;border-top:1px solid #E3E7EC;padding-top:8px}
.empty{color:#8C96A3;font-style:italic}
</style></head><body>
<h1>${esc(d.title)}</h1>
<div class="meta">${esc(d.code)} · ${esc(d.version)} · updated ${esc(d.updated)}${d.signedAt ? ` · signed ${esc(new Date(d.signedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }))}` : ""}</div>
<div>${body || '<p class="empty">The full text of this document is kept by the desk. Ask the desk for the signed copy.</p>'}</div>
<div class="mark">${forward ? "For the client" : `Downloaded by ${esc(d.downloadedBy)} on ${esc(date)}. Please don't forward.`}</div>
<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script>
</body></html>`);
  w.document.close();
}

export default function AgentDocumentsView() {
  const { data, error, loading, reload } = useLoad<DocsData>(() => api.curator.documents(), []);
  const { open, busy } = useOpenTripDocument();
  const [working, setWorking] = useState<string | null>(null);

  // Search across both lists; each list shows 10 per page
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const sharedRows = useMemo(
    () =>
      (data?.shared || []).filter(
        (d) => !q || [d.title, d.note, d.code, d.version, d.updated].filter(Boolean).join(" ").toLowerCase().includes(q)
      ),
    [data, q]
  );
  const deskRows = useMemo(
    () =>
      (data?.desk || []).filter(
        (d) => !q || [d.label, refText(d.ref), d.title, d.version, d.updated].filter(Boolean).join(" ").toLowerCase().includes(q)
      ),
    [data, q]
  );
  const sharedPage = usePagedRows(sharedRows, 10, q);
  const deskPage = usePagedRows(deskRows, 10, q);

  const openShared = async (code: string, forward = false) => {
    setWorking(code);
    try {
      const res = await api.curator.libraryDocument(code);
      printLibraryDocument(res.data, forward);
    } catch (err: any) {
      alert(err?.message || "The document could not be opened.");
    } finally {
      setWorking(null);
    }
  };
  const acknowledge = async (code: string) => {
    setWorking(`ack-${code}`);
    try {
      await api.curator.acknowledge(code);
      reload();
    } catch (err: any) {
      alert(err?.message || "Could not record the acknowledgement.");
    } finally {
      setWorking(null);
    }
  };
  const sign = async () => {
    if (!window.confirm("Sign the Curator agreement now? Your name and today's date are recorded.")) return;
    setWorking("sign");
    try {
      await api.curator.signAgreement();
      // The practice banner and the Send button follow at once
      window.dispatchEvent(new Event("curator-tokens-changed"));
      reload();
    } catch (err: any) {
      alert(err?.message || "Could not record the signature.");
    } finally {
      setWorking(null);
    }
  };

  const link = (label: string, onClick: () => void, key: string) => (
    <span className="link" style={{ opacity: working === key ? 0.5 : 1 }} onClick={() => working !== key && onClick()}>
      {label}
    </span>
  );
  const dot = <span className="mu"> · </span>;

  return (
    <div>
      <div className="ph">
        <h1>Documents</h1>
        <div className="acts">
          <input className="in" style={{ width: 260 }} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search documents, trip or quote" aria-label="Search documents" />
        </div>
      </div>
      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : (
        <>
          <div className="card" id="curator-shared-docs">
            <h2>Your agreement with OrbAero</h2>
            {sharedRows.length === 0 && <p className="s">{q ? "No shared document matches your search." : "Nothing shared with you yet."}</p>}
            {sharedPage.pageRows.map((d) => (
              <div className="row" key={d.code}>
                <span>
                  {d.title} {d.version ? <span className="mu">{d.version}</span> : null}
                  {d.note ? <span className="mu"> · {d.note}</span> : null}
                </span>
                <span style={{ whiteSpace: "nowrap" }}>
                  {d.kind === "agreement" &&
                    (d.signed ? (
                      <>
                        <span className="pill ok">Signed</span>
                        {dot}
                        {link("PDF", () => openShared(d.code), d.code)}
                      </>
                    ) : (
                      <>
                        {link("PDF", () => openShared(d.code), d.code)}{" "}
                        <button type="button" className="btn p sm" disabled={working === "sign"} onClick={sign}>
                          Read and sign
                        </button>
                      </>
                    ))}
                  {d.kind === "conduct" && (
                    <>
                      {d.acknowledged ? <span className="pill ok">Acknowledged</span> : link("Acknowledge", () => acknowledge(d.code), `ack-${d.code}`)}
                      {dot}
                      {link("PDF", () => openShared(d.code), d.code)}
                    </>
                  )}
                  {d.kind === "kit" && link("Open", () => openShared(d.code), d.code)}
                  {d.kind === "brochure" && link("PDF to forward", () => openShared(d.code, true), d.code)}
                  {d.kind === "pdf" && link("PDF", () => openShared(d.code), d.code)}
                </span>
              </div>
            ))}
            <TablePager {...sharedPage} label="documents" scrollToId="curator-shared-docs" />
          </div>

          <div className="card" id="curator-desk-docs">
            <h2>From the desk</h2>
            <table>
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Type</th>
                  <th>Date</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {deskRows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="s">
                      {q ? "No document from the desk matches your search." : "Quotes, agreements, invoices and flight briefs for your trips show here as soon as the desk produces them."}
                    </td>
                  </tr>
                )}
                {deskPage.pageRows.map((d) => (
                  <tr key={d.key}>
                    <td>
                      <Oref value={refText(d.ref)} />
                    </td>
                    <td>
                      {d.label}
                      {d.title ? <span className="mu"> · {d.title}</span> : null}
                    </td>
                    <td>{d.updated}</td>
                    <td style={{ textAlign: "right" }}>
                      <span className="link" onClick={() => busy !== d.key && open(d.key, d.bookingId, d.docType, { invoice: d.invoice, creditNote: d.creditNote })}>
                        {busy === d.key ? "Opening…" : "PDF"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <TablePager {...deskPage} label="documents" scrollToId="curator-desk-docs" />
          </div>
        </>
      )}
      <p className="mu">Downloads carry your name and the date. Please don&apos;t forward the agreement or code of conduct.</p>
    </div>
  );
}
