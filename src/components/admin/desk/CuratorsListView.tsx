"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, type CuratorRow, type StaffRow } from "@/lib/api";
import { useAviation } from "@/lib/aviationContext";
import { toast } from "@/components/ui/Toaster";
import { DeskModal, deskBtn, deskGhostBtn, deskField, deskLabel, deskTh, CountBadge } from "./deskUi";

const TIER_ORDER = ["Founding", "Patron", "Associate"];

/**
 * Desk · Curators (build pack §8): grouped Founding, Patron, Associate with owner, what is waiting,
 * requests, quotes, trips and agreement status. Account managers see only their own Curators (server scope).
 */
export default function CuratorsListView() {
  const router = useRouter();
  const { role } = useAviation();
  const [rows, setRows] = useState<CuratorRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [inviting, setInviting] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.curators.list();
      setRows(Array.isArray(res?.data) ? res.data : []);
      setError(null);
    } catch (err: any) {
      setError(err?.message || "Curators could not be loaded.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (rows || []).filter(
      (r) => !q || [r.name, r.email, r.city, r.owner?.name].some((x) => String(x || "").toLowerCase().includes(q))
    );
    const tiers = [...TIER_ORDER, ...Array.from(new Set(list.map((r) => r.tier))).filter((t) => !TIER_ORDER.includes(t))];
    return tiers
      .map((tier) => ({
        tier,
        rows: list.filter((r) => r.tier === tier).sort((a, b) => b.waiting - a.waiting || a.name.localeCompare(b.name))
      }))
      .filter((g) => g.rows.length);
  }, [rows, query]);

  const canInvite = role === "super_admin" || role === "admin";
  const total = rows?.length || 0;

  return (
    <div className="space-y-5 max-w-6xl mx-auto pb-12">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight m-0">Curators</h1>
          <p className="text-[13px] text-slate-500 mt-1 m-0">
            {role === "admin" ? "Your Curators, and those you stand in for while their owner is away." : `${total} Curator${total === 1 ? "" : "s"}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/curators/tiers" className={deskGhostBtn}>
            Tier rules
          </Link>
          {canInvite && (
            <button type="button" onClick={() => setInviting(true)} className={deskBtn}>
              Invite Curator
            </button>
          )}
        </div>
      </div>

      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search name, city, owner…"
        className="w-full sm:w-72 bg-white border border-slate-200 rounded-lg px-3.5 py-2 text-[13px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-400"
      />

      {error && !rows && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-[13px] text-rose-700 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={load} className="underline">
            Try again
          </button>
        </div>
      )}
      {!rows && !error && <div className="bg-white border border-slate-200 rounded-xl p-6 text-[13px] text-slate-400">Loading Curators…</div>}
      {rows && groups.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-[13px] text-slate-500">
          {query ? "No Curator matches your search." : "No Curators yet."}
          {!query && canInvite && (
            <div className="mt-3">
              <button type="button" onClick={() => setInviting(true)} className={deskBtn}>
                Invite the first Curator
              </button>
            </div>
          )}
        </div>
      )}

      {groups.map((g) => (
        <section key={g.tier} className="space-y-2">
          <h2 className="text-[12px] font-bold uppercase tracking-wider text-slate-500 m-0">
            {g.tier} · {g.rows.length}
          </h2>
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className={deskTh}>Curator</th>
                    <th className={deskTh}>Owner</th>
                    <th className={deskTh}>Waiting on you</th>
                    <th className={deskTh}>New requests</th>
                    <th className={deskTh}>Open quotes</th>
                    <th className={deskTh}>Trips</th>
                    <th className={deskTh}>Agreement</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {g.rows.map((r) => (
                    <tr key={r.id} onClick={() => router.push(`/curators/${r.id}`)} className="hover:bg-slate-50/70 cursor-pointer">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 flex items-center gap-2">
                          {r.name}
                          {r.unread > 0 && (
                            <span className="text-[12px] font-semibold text-amber-700" title="Unread messages">
                              ● {r.unread}
                            </span>
                          )}
                        </div>
                        <div className="text-[12px] text-slate-500">{[r.city, r.email].filter(Boolean).join(" · ")}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-800 whitespace-nowrap">
                        {r.owner ? (
                          <>
                            {r.owner.name}
                            {r.owner.away && <span className="text-[12px] text-amber-700"> · away{r.standin ? `, ${r.standin.name} stands in` : ""}</span>}
                          </>
                        ) : (
                          <span className="text-slate-400">Not assigned</span>
                        )}
                      </td>
                      <td className="px-4 py-3">{r.waiting ? <CountBadge n={r.waiting} /> : <span className="text-slate-400">—</span>}</td>
                      <td className="px-4 py-3 text-slate-900">{r.newRequests || <span className="text-slate-400">—</span>}</td>
                      <td className="px-4 py-3 text-slate-900">{r.openQuotes || <span className="text-slate-400">—</span>}</td>
                      <td className="px-4 py-3 text-slate-900">{r.trips || <span className="text-slate-400">—</span>}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {!r.active ? (
                          <span className="pill bg-slate-100 text-slate-600">Inactive</span>
                        ) : r.signed ? (
                          <span className="pill bg-emerald-50 text-emerald-700">Signed</span>
                        ) : (
                          <span className="pill bg-amber-50 text-amber-800">Practice account</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ))}

      {inviting && (
        <InviteCuratorModal
          superAdmin={role === "super_admin"}
          onClose={() => setInviting(false)}
          onDone={(id) => {
            setInviting(false);
            load();
            router.push(`/curators/${id}`);
          }}
        />
      )}
    </div>
  );
}

function InviteCuratorModal({ superAdmin, onClose, onDone }: { superAdmin: boolean; onClose: () => void; onDone: (id: string) => void }) {
  const [form, setForm] = useState({ name: "", email: "", tier: "Associate", city: "", ownerStaffId: "", standinStaffId: "" });
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ id: string; firstPassword?: string; emailed: boolean } | null>(null);

  useEffect(() => {
    api.curators
      .staff()
      .then((r) => setStaff((r?.data || []).filter((s) => s.role === "admin" || s.role === "super_admin")))
      .catch(() => setStaff([]));
  }, []);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const valid = form.name.trim().length > 1 && /^\S+@\S+\.\S+$/.test(form.email.trim());

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await api.curators.invite({
        name: form.name.trim(),
        email: form.email.trim(),
        tier: form.tier,
        city: form.city.trim(),
        ...(superAdmin && form.ownerStaffId ? { ownerStaffId: form.ownerStaffId } : {}),
        ...(form.standinStaffId ? { standinStaffId: form.standinStaffId } : {})
      });
      setCreated(res.data);
      if (res.data.emailed) toast(`Invitation sent to ${form.email.trim()}.`);
    } catch (err: any) {
      setError(err?.message || "The Curator could not be invited.");
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    return (
      <DeskModal title="Curator invited" onClose={() => onDone(created.id)}>
        <div className="space-y-3 text-[13px] text-slate-700">
          <p className="m-0">
            {form.name.trim()} has a practice account until their Curator agreement is signed. They choose their own password at first sign-in.
          </p>
          {created.emailed ? (
            <p className="m-0">The invitation with the first password went to {form.email.trim()}.</p>
          ) : (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
              <div className="font-semibold text-amber-900">Email could not be sent. Pass these on yourself:</div>
              <div className="mt-1 font-mono text-slate-900">
                {form.email.trim()} · {created.firstPassword}
              </div>
            </div>
          )}
          <div className="flex justify-end">
            <button type="button" className={deskBtn} onClick={() => onDone(created.id)}>
              Open channel
            </button>
          </div>
        </div>
      </DeskModal>
    );
  }

  return (
    <DeskModal title="Invite Curator" onClose={onClose}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <label className="col-span-2">
            <span className={deskLabel}>Name</span>
            <input className={deskField} value={form.name} onChange={set("name")} autoFocus />
          </label>
          <label className="col-span-2">
            <span className={deskLabel}>Email</span>
            <input className={deskField} type="email" value={form.email} onChange={set("email")} />
          </label>
          <label>
            <span className={deskLabel}>Tier</span>
            <select className={deskField} value={form.tier} onChange={set("tier")}>
              {TIER_ORDER.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            <span className={deskLabel}>City</span>
            <input className={deskField} value={form.city} onChange={set("city")} />
          </label>
          {superAdmin && (
            <label>
              <span className={deskLabel}>Owner</span>
              <select className={deskField} value={form.ownerStaffId} onChange={set("ownerStaffId")}>
                <option value="">Me</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.roleLabel}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className={superAdmin ? "" : "col-span-2"}>
            <span className={deskLabel}>Stand-in</span>
            <select className={deskField} value={form.standinStaffId} onChange={set("standinStaffId")}>
              <option value="">None</option>
              {staff
                .filter((s) => s.id !== form.ownerStaffId)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.roleLabel}
                  </option>
                ))}
            </select>
          </label>
        </div>
        {error && <div className="text-[13px] text-rose-700">{error}</div>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={deskGhostBtn} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={deskBtn} onClick={submit} disabled={!valid || busy}>
            {busy ? "Inviting…" : "Invite"}
          </button>
        </div>
      </div>
    </DeskModal>
  );
}
