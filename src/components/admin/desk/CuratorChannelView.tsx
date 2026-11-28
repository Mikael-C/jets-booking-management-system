"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, type CuratorChannel, type StaffRow } from "@/lib/api";
import { useAviation } from "@/lib/aviationContext";
import { toast } from "@/components/ui/Toaster";
import Oid from "@/components/ui/Oid";
import CuratorInboxPanel from "@/components/admin/CuratorInboxPanel";
import { DeskModal, DeskTabs, deskBtn, deskGhostBtn, deskField, deskLabel, deskTh, EmptyRow, eur, shortDate } from "./deskUi";

type Tab = "waiting" | "introductions" | "requests" | "quotes" | "trips" | "messages" | "documents" | "earnings";

const TONE: Record<string, string> = {
  bad: "border-l-rose-500",
  warn: "border-l-amber-500",
  info: "border-l-slate-300"
};
const REQ_PILL: Record<string, string> = {
  New: "bg-amber-50 text-amber-800",
  Quoted: "bg-slate-100 text-slate-700",
  Declined: "bg-rose-50 text-rose-700"
};
const TRIP_PILL: Record<string, string> = {
  Paid: "bg-emerald-50 text-emerald-700",
  "Part paid": "bg-amber-50 text-amber-800",
  "Booked · awaiting payment": "bg-amber-50 text-amber-800",
  Flown: "bg-slate-100 text-slate-700",
  Cancelled: "bg-rose-50 text-rose-700"
};

/**
 * Desk · Curator channel (build pack §8): everything of one Curator in one place.
 * Header with tier, city, owner and stand-in; tabs for what is waiting, their requests, quotes, trips,
 * messages, documents and earnings. Introductions shows for Founding Curators only.
 */
export default function CuratorChannelView({ id }: { id: string }) {
  const router = useRouter();
  const { role } = useAviation();
  const [data, setData] = useState<CuratorChannel | null>(null);
  const [error, setError] = useState<{ text: string; notYours?: boolean } | null>(null);
  const [tab, setTab] = useState<Tab>("waiting");
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.curators.get(id);
      setData(res.data);
      setError(null);
    } catch (err: any) {
      setError({ text: err?.message || "This Curator could not be loaded.", notYours: err?.code === "NOT_YOURS" });
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Open a tab from the address (#messages, #trips …) so links from the Inbox land in the right place
  useEffect(() => {
    const h = typeof window !== "undefined" ? window.location.hash.replace("#", "") : "";
    if (h) setTab(h as Tab);
  }, []);
  const go = (t: Tab) => {
    setTab(t);
    if (typeof window !== "undefined") window.history.replaceState(null, "", `#${t}`);
  };

  const c = data?.curator;
  const founding = c?.tier === "Founding";

  const tabs = useMemo(() => {
    if (!data) return [];
    const list: { key: Tab; label: string; count?: number; red?: boolean }[] = [
      { key: "waiting", label: "Waiting on you", count: data.waiting.length, red: data.waiting.some((w) => w.tone === "bad") }
    ];
    if (founding) list.push({ key: "introductions", label: "Introductions" });
    list.push(
      { key: "requests", label: "Requests", count: data.requests.filter((r) => r.status === "New").length },
      { key: "quotes", label: "Quotes" },
      { key: "trips", label: "Trips" },
      { key: "messages", label: "Messages", count: data.unread },
      { key: "documents", label: "Documents" },
      { key: "earnings", label: "Earnings" }
    );
    return list;
  }, [data, founding]);

  if (error && !data) {
    return (
      <div className="max-w-6xl mx-auto space-y-4">
        <Link href="/curators" className="text-[13px] text-slate-500 hover:text-slate-800">
          ← Curators
        </Link>
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-[13px] text-rose-700 flex items-center justify-between">
          <span>{error.text}</span>
          {!error.notYours && (
            <button type="button" onClick={load} className="underline">
              Try again
            </button>
          )}
        </div>
      </div>
    );
  }
  if (!data || !c) return <div className="max-w-6xl mx-auto bg-white border border-slate-200 rounded-xl p-6 text-[13px] text-slate-400">Loading…</div>;

  const waitingAction = (href: string) => (href === "messages" ? go("messages") : router.push(href));

  return (
    <div className="space-y-5 max-w-6xl mx-auto pb-12">
      <Link href="/curators" className="text-[13px] text-slate-500 hover:text-slate-800">
        ← Curators
      </Link>

      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight m-0">{c.name}</h1>
            <span className="pill bg-[#E59700]/15 text-[#8a5a00]">{c.tier}</span>
            {!c.active ? (
              <span className="pill bg-slate-100 text-slate-600">Inactive</span>
            ) : c.signed ? (
              <span className="pill bg-emerald-50 text-emerald-700">Agreement signed</span>
            ) : (
              <span className="pill bg-amber-50 text-amber-800">Practice account · agreement not signed</span>
            )}
          </div>
          <div className="text-[13px] text-slate-600 mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
            {c.city && <span>{c.city}</span>}
            <span>{c.email}</span>
            {c.since && <span>Since {shortDate(c.since)}</span>}
          </div>
          <div className="text-[13px] text-slate-600 mt-1 flex flex-wrap gap-x-4 gap-y-1">
            <span>
              Owner: <b className="text-slate-900 font-semibold">{c.owner ? c.owner.name : "Not assigned"}</b>
              {c.owner?.away && <span className="text-amber-700"> (away)</span>}
            </span>
            <span>
              Stand-in: <b className="text-slate-900 font-semibold">{c.standin ? c.standin.name : "None"}</b>
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {(role === "super_admin" || role === "admin") && (
            <button type="button" className={deskGhostBtn} onClick={() => setEditing(true)}>
              {role === "super_admin" ? "Edit · reassign" : "Edit"}
            </button>
          )}
          <button type="button" className={deskBtn} onClick={() => go("messages")}>
            Message
          </button>
        </div>
      </div>

      <DeskTabs tabs={tabs} active={tabs.some((t) => t.key === tab) ? tab : "waiting"} onChange={go} />

      {tab === "waiting" && (
        <div className="space-y-2">
          {data.waiting.length === 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-[13px] text-slate-500">Nothing is waiting on you for {c.name}.</div>
          )}
          {data.waiting.map((w, i) => (
            <div key={i} className={`bg-white border border-slate-200 border-l-4 ${TONE[w.tone]} rounded-xl px-4 py-3 flex items-center justify-between gap-3`}>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-slate-900">{w.kind}</div>
                <div className="text-[13px] text-slate-600 truncate">{w.detail}</div>
              </div>
              <button type="button" className={deskGhostBtn} onClick={() => waitingAction(w.href)}>
                {w.action}
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === "introductions" && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-[13px] text-slate-600 space-y-2">
          <div className="font-semibold text-slate-900">Introductions from {c.name}&apos;s card</div>
          <p className="m-0">
            Clients who scan a Founding Curator&apos;s card arrive as requests in this channel, marked as introductions. They appear under Requests and
            Waiting on you with the contact deadline.
          </p>
          {data.requests.filter((r: any) => r.source === "card").length === 0 && <p className="m-0 text-slate-400">No card introductions yet.</p>}
        </div>
      )}

      {tab === "requests" && (
        <Table head={["Request", "Route", "Date", "Pax", "Status"]}>
          {data.requests.length === 0 && <EmptyRow cols={5} text="No requests yet." />}
          {data.requests.map((r) => (
            <tr key={r.ref + r.id} onClick={() => router.push(r.href)} className="hover:bg-slate-50/70 cursor-pointer">
              <Td><Oid id={r.ref} /></Td>
              <Td mono>{r.route}</Td>
              <Td>{r.date}</Td>
              <Td>{r.pax || "—"}</Td>
              <Td><span className={`pill ${REQ_PILL[r.status] || "bg-slate-100 text-slate-700"}`}>{r.status}</span></Td>
            </tr>
          ))}
        </Table>
      )}

      {tab === "quotes" && (
        <Table head={["Quote", "Route", "Client", "State", "Total"]}>
          {data.quotes.length === 0 && <EmptyRow cols={5} text="No open quotes." />}
          {data.quotes.map((q) => (
            <tr key={q.ref} onClick={() => router.push(q.href)} className="hover:bg-slate-50/70 cursor-pointer">
              <Td><Oid id={q.ref} /></Td>
              <Td mono>{q.route}</Td>
              <Td>{q.client || "—"}</Td>
              <Td>{q.state}</Td>
              <Td right>{q.total ? eur(q.total, q.currency) : "—"}</Td>
            </tr>
          ))}
        </Table>
      )}

      {tab === "trips" && (
        <Table head={["Trip", "Route", "Client", "First flight", "Status", "Total"]}>
          {data.trips.length === 0 && <EmptyRow cols={6} text="No trips yet." />}
          {data.trips.map((t) => (
            <tr key={t.ref} onClick={() => router.push(t.href)} className="hover:bg-slate-50/70 cursor-pointer">
              <Td><Oid id={t.ref} /></Td>
              <Td mono>{t.route}</Td>
              <Td>{t.client || "—"}</Td>
              <Td>{t.firstFlight || "—"}</Td>
              <Td><span className={`pill ${TRIP_PILL[t.status] || "bg-slate-100 text-slate-700"}`}>{t.status}</span></Td>
              <Td right>{eur(t.total, t.currency)}</Td>
            </tr>
          ))}
        </Table>
      )}

      {tab === "messages" && <CuratorInboxPanel onlyEmail={c.email} onUnread={() => undefined} />}

      {tab === "documents" && (
        <Table head={["Document", "Type", "Date"]}>
          {data.documents.length === 0 && <EmptyRow cols={3} text="No documents yet." />}
          {data.documents.map((d) => (
            <tr key={d.ref} onClick={() => router.push(d.href)} className="hover:bg-slate-50/70 cursor-pointer">
              <Td><Oid id={d.ref} /></Td>
              <Td>{d.type}</Td>
              <Td>{shortDate(d.date)}</Td>
            </tr>
          ))}
        </Table>
      )}

      {tab === "earnings" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Stat label={`Earned in ${new Date().getFullYear()}`} value={eur(data.earnings.earnedThisYear, data.earnings.currency)} sub="Flown trips" />
            <Stat label="Due after flights" value={eur(data.earnings.dueAfterFlights, data.earnings.currency)} sub="Booked, not flown yet" />
            <Stat label="Tokens" value={String(c.tokens)} sub="Balance" />
          </div>
          <Table head={["Trip", "Client", "First flight", "Status", "Curator mark-up"]}>
            {data.trips.length === 0 && <EmptyRow cols={5} text="No trips yet." />}
            {data.trips.map((t) => (
              <tr key={t.ref}>
                <Td><Oid id={t.ref} /></Td>
                <Td>{t.client || "—"}</Td>
                <Td>{t.firstFlight || "—"}</Td>
                <Td>{t.status}</Td>
                <Td right>{eur(t.commission, t.currency)}</Td>
              </tr>
            ))}
          </Table>
        </div>
      )}

      {editing && (
        <EditCuratorModal
          superAdmin={role === "super_admin"}
          curator={c}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            load();
          }}
        />
      )}
    </div>
  );
}

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {head.map((h, i) => (
                <th key={h} className={`${deskTh} ${i === head.length - 1 && /Total|mark-up/.test(h) ? "text-right" : ""}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">{children}</tbody>
        </table>
      </div>
    </div>
  );
}

function Td({ children, mono, right }: { children: React.ReactNode; mono?: boolean; right?: boolean }) {
  return <td className={`px-4 py-3 text-slate-900 whitespace-nowrap ${mono ? "font-mono" : ""} ${right ? "text-right tabular-nums" : ""}`}>{children}</td>;
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4">
      <div className="text-[12px] font-semibold uppercase tracking-wider text-slate-400">{label}</div>
      <div className="text-xl font-bold text-slate-900 mt-1 tabular-nums">{value}</div>
      <div className="text-[12px] text-slate-500 mt-0.5">{sub}</div>
    </div>
  );
}

function EditCuratorModal({
  superAdmin,
  curator,
  onClose,
  onSaved
}: {
  superAdmin: boolean;
  curator: CuratorChannel["curator"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    tier: curator.tier,
    city: curator.city,
    ownerStaffId: curator.owner?.id || "",
    standinStaffId: curator.standin?.id || ""
  });
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!superAdmin) return;
    api.curators
      .staff()
      .then((r) => setStaff((r?.data || []).filter((s) => s.role === "admin" || s.role === "super_admin")))
      .catch(() => setStaff([]));
  }, [superAdmin]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const patch: any = { tier: form.tier, city: form.city };
      if (superAdmin) {
        patch.ownerStaffId = form.ownerStaffId || null;
        patch.standinStaffId = form.standinStaffId || null;
      }
      const res = await api.curators.update(curator.id, patch);
      toast(res.data.changed ? `${curator.name} updated.` : "Nothing changed.", res.data.changed ? "success" : "info");
      onSaved();
    } catch (err: any) {
      setError(err?.message || "Changes could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <DeskModal title={`${curator.name} · ${superAdmin ? "edit and reassign" : "edit"}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className={deskLabel}>Tier</span>
            <select className={deskField} value={form.tier} onChange={set("tier")}>
              {["Founding", "Patron", "Associate"].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            <span className={deskLabel}>City</span>
            <input className={deskField} value={form.city} onChange={set("city")} />
          </label>
          {superAdmin && (
            <>
              <label>
                <span className={deskLabel}>Owner</span>
                <select className={deskField} value={form.ownerStaffId} onChange={set("ownerStaffId")}>
                  <option value="">Not assigned</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.away ? " (away)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className={deskLabel}>Stand-in</span>
                <select className={deskField} value={form.standinStaffId} onChange={set("standinStaffId")}>
                  <option value="">None</option>
                  {staff
                    .filter((s) => s.id !== form.ownerStaffId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </label>
              <p className="col-span-2 text-[12px] text-slate-500 m-0">
                Reassigning moves all open work with the Curator. History keeps the names of who did what. The change is logged.
              </p>
            </>
          )}
        </div>
        {error && <div className="text-[13px] text-rose-700">{error}</div>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={deskGhostBtn} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={deskBtn} onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </DeskModal>
  );
}
