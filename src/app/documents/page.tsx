"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import AppShell from "@/components/layout/AppShell";
import { api, type DeskDocument } from "@/lib/api";
import { useCurators, CuratorCell } from "@/lib/useCurators";
import { Ref, Seg } from "@/components/ui/proto";
import TablePager, { usePagedRows } from "@/components/ui/TablePager";

type Tab = "all" | "quotes" | "agreements" | "money" | "briefs";
const TYPES: Record<Tab, string[]> = {
  all: [],
  quotes: ["Quote"],
  agreements: ["Charter agreement"],
  money: ["Invoice", "Credit note"],
  briefs: ["Flight brief"]
};

/** Documents (prototype documents): every quote, agreement, invoice, credit note and flight brief the user can see. */
function DocumentsList() {
  const router = useRouter();
  const dir = useCurators();
  const [tab, setTab] = useState<Tab>("all");
  const [docs, setDocs] = useState<DeskDocument[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const h = window.location.hash.replace("#", "") as Tab;
    if (h in TYPES) setTab(h);
    api.curators
      .documents()
      .then((r) => setDocs(r.data || []))
      .catch((err) => setError(err?.message || "Documents could not be loaded."));
  }, []);

  const go = (t: Tab) => {
    setTab(t);
    try {
      window.history.replaceState(null, "", t === "all" ? window.location.pathname : `#${t}`);
    } catch {
      // address stays
    }
  };
  const shown = useMemo(() => (docs || []).filter((d) => !TYPES[tab].length || TYPES[tab].includes(d.type)), [docs, tab]);
  const paged = usePagedRows(shown, 25, tab);
  const day = (v?: string) => {
    if (!v) return "—";
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  };

  return (
    <>
      <div className="ph">
        <h1>Documents</h1>
        <div className="acts">
          <Seg
            value={tab}
            onChange={go}
            options={[
              { key: "all", label: "All" },
              { key: "quotes", label: "Quotes" },
              { key: "agreements", label: "Agreements" },
              { key: "money", label: "Invoices and credit notes" },
              { key: "briefs", label: "Flight briefs" }
            ]}
          />
        </div>
      </div>
      <div className="card" style={{ padding: "4px 8px" }} id="docs-table">
        <table>
          <thead>
            <tr>
              <th>Document</th>
              <th>Type</th>
              <th>Curator</th>
              <th>Date</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {!docs && !error && (
              <tr>
                <td colSpan={5} className="s">
                  Loading documents…
                </td>
              </tr>
            )}
            {error && !docs && (
              <tr>
                <td colSpan={5} className="s">
                  {error}
                </td>
              </tr>
            )}
            {docs && shown.length === 0 && (
              <tr>
                <td colSpan={5} className="s">
                  No documents here yet.
                </td>
              </tr>
            )}
            {paged.pageRows.map((d) => (
              <tr key={d.ref + d.type} className="cl" onClick={() => router.push(d.href)}>
                <td>
                  <Ref value={d.ref} />
                </td>
                <td>
                  {d.type}
                  {d.client ? <span className="mu"> · {d.client}</span> : null}
                </td>
                <td>
                  <CuratorCell email={d.agentEmail} name={d.curator} find={dir.find} />
                </td>
                <td>{day(d.date)}</td>
                <td>
                  <span className="link">Open</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <TablePager {...paged} label="documents" scrollToId="docs-table" />
      </div>
    </>
  );
}

export default function DocumentsPage() {
  return (
    <AppShell navKey="documents">
      <DocumentsList />
    </AppShell>
  );
}
