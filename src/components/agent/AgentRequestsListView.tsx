"use client";
import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { Badge, DocRef, LoadState, Ref, money, useLoad } from "./curatorUi";
import { Ref as Oref } from "@/components/ui/proto";
import { DeskThreadModal, MessageDeskButton } from "./DeskThread";
import { ConfirmQuoteButton, UploadSignedButton, UploadSignedModal } from "./AgreementActions";

type FilterKey = "all" | "waiting" | "quoted" | "confirmed" | "expired";
type SortKey = "newest" | "oldest" | "flight";

interface Row {
  id: string;
  kind: "request" | "quote" | "trip";
  ref: Ref;
  client: string;
  route: string;
  flight: string;
  flightAt: string | null;
  status: Exclude<FilterKey, "all">;
  statusLabel: string;
  statusRef?: Ref;
  clientPrice: number | null;
  currency: string;
  expires: string | null;
  action: { label: string; href?: string; message?: boolean } | null;
  createdAt: string;
  requestId: string | null;
  /** Conversation with the desk about this row (its request, or its trip) */
  threadKey?: string | null;
  unread?: number;
  /** Where an open quote stands: quoted → confirmed → agreement_sent → signed_uploaded */
  deal?: { state: string; quoteId?: string; agreementRef?: Ref };
  canConfirm?: boolean;
  canUploadSigned?: boolean;
}

function StatusBadge({ row }: { row: Row }) {
  if (row.statusRef) {
    return (
      <Badge tone="slate">
        {row.statusLabel} → <DocRef value={row.statusRef} mono={false} />
      </Badge>
    );
  }
  if (row.status === "confirmed") return <Badge tone="green">{row.statusLabel}</Badge>;
  if (row.status === "quoted") return <Badge tone="amber">{row.statusLabel}</Badge>;
  if (row.status === "expired") return <Badge tone="grey">{row.statusLabel}</Badge>;
  return <Badge tone="slate">{row.statusLabel}</Badge>;
}

/** Where a row opens: the request page, the quote or the trip. */
const rowHref = (row: Row) =>
  row.kind === "request" && row.requestId ? `/agent/requests/${encodeURIComponent(row.requestId)}` : row.action?.href || (row.requestId ? `/agent/requests/${encodeURIComponent(row.requestId)}` : "");

export default function AgentRequestsListView() {
  const router = useRouter();
  const { data, error, loading, reload } = useLoad<{ rows: Row[]; counts: Record<FilterKey, number> }>(() => api.curator.requests(), []);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [sort, setSort] = useState<SortKey>("newest");
  const [messaging, setMessaging] = useState<Row | null>(null);
  const [uploading, setUploading] = useState<Row | null>(null);
  const refText = (r: Ref) => `${r.prefix ? `${r.prefix}-` : ""}${r.token}${r.suffix || ""}`;

  // Unread desk replies change when a conversation is opened or answered
  useEffect(() => {
    const onChange = () => reload();
    window.addEventListener("curator-messages-changed", onChange);
    return () => window.removeEventListener("curator-messages-changed", onChange);
  }, [reload]);

  const rows = useMemo(() => {
    const list = (data?.rows || []).filter((r) => filter === "all" || r.status === filter);
    const t = (v: string | null) => (v ? new Date(v).getTime() || 0 : 0);
    return [...list].sort((a, b) =>
      sort === "oldest" ? t(a.createdAt) - t(b.createdAt) : sort === "flight" ? t(a.flightAt) - t(b.flightAt) : t(b.createdAt) - t(a.createdAt)
    );
  }, [data, filter, sort]);

  const counts = data?.counts;
  const label = (base: string, n?: number) => (n ? `${base} ${n}` : base);

  const pillOf = (row: Row) => {
    const opts = (row as any).options || 0;
    const state = row.deal?.state || "";
    if (row.status === "confirmed") return <span className="pill ok">{row.statusLabel || "Booked"}</span>;
    if (state === "agreement_sent") return <span className="pill warn">Agreement ready</span>;
    if (state === "confirmed" || state === "rechecking") return <span className="pill warn">{row.statusLabel || "Desk rechecking"}</span>;
    if (row.status === "quoted") return <span className="pill inf">{opts > 1 ? `${opts} options · choose` : row.statusLabel || "Quoted"}</span>;
    if (row.status === "expired") return <span className="pill gr">{row.statusLabel || "Expired"}</span>;
    return <span className="pill gr">{row.statusLabel || "Waiting for quote"}</span>;
  };

  return (
    <div>
      <div className="ph">
        <h1>Requests and quotes</h1>
        <div className="acts">
          <div className="seg" style={{ borderColor: "var(--line)" }}>
            {(
              [
                ["all", "All"],
                ["waiting", "Waiting for quote"],
                ["quoted", "Quoted"],
                ["confirmed", "Booked"],
                ["expired", "Expired"]
              ] as [FilterKey, string][]
            ).map(([k, l]) => (
              <button key={k} type="button" className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>
                {l}
                {counts?.[k] && k !== "all" ? ` ${counts[k]}` : ""}
              </button>
            ))}
          </div>
          <select className="in" style={{ width: "auto" }} value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="flight">Flight date</option>
          </select>
        </div>
      </div>

      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : (
        <div className="card" style={{ padding: "4px 8px" }}>
          <table>
            <thead>
              <tr>
                <th>Reference</th>
                <th>Client</th>
                <th>Route</th>
                <th>Status</th>
                <th style={{ textAlign: "right" }}>Price</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="s">
                    {filter === "all" ? (
                      <>
                        No requests yet.{" "}
                        <Link href="/agent/requests/new" className="link">
                          Start a new request
                        </Link>
                      </>
                    ) : (
                      "Nothing here."
                    )}
                  </td>
                </tr>
              )}
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className="cl"
                  onClick={() => {
                    const href = rowHref(row);
                    if (href) router.push(href);
                  }}
                >
                  <td>
                    <Oref value={refText(row.ref)} />
                  </td>
                  <td>{row.client}</td>
                  <td>
                    {row.route || "—"}
                    {row.flight ? <div className="mu">{row.flight}</div> : null}
                  </td>
                  <td>
                    {pillOf(row)}
                    {row.expires && row.status === "quoted" ? <div className="mu">valid {row.expires}</div> : null}
                  </td>
                  <td style={{ textAlign: "right" }}>{row.clientPrice ? `${(row as any).options > 1 ? "from " : ""}${money(row.clientPrice, row.currency, 2)}` : "—"}</td>
                  <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                    <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }} onClick={(e) => e.stopPropagation()}>
                      {row.canConfirm && row.deal?.quoteId && !((row as any).options > 1) && <ConfirmQuoteButton quoteId={row.deal.quoteId} refLabel={refText(row.ref)} onDone={reload} />}
                      {row.canUploadSigned && <UploadSignedButton onClick={() => setUploading(row)} />}
                      {(row.threadKey || row.requestId) && <MessageDeskButton unread={row.unread} onClick={() => setMessaging(row)} />}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mu" style={{ padding: "8px 2px" }}>
            One row per request: once a quote exists, the row shows the quote.
          </div>
        </div>
      )}

      <p className="mu">You only ever see your own clients, requests and trips.</p>

      {uploading && (
        <UploadSignedModal
          target={uploading.requestId ? { requestId: uploading.requestId } : { quoteId: uploading.deal?.quoteId }}
          refLabel={uploading.deal?.agreementRef ? refText(uploading.deal.agreementRef) : refText(uploading.ref)}
          onClose={() => setUploading(null)}
          onDone={reload}
        />
      )}
      {messaging && (
        <DeskThreadModal threadKey={String(messaging.threadKey || messaging.requestId)} title={messaging.ref} onClose={() => setMessaging(null)} />
      )}
    </div>
  );
}
