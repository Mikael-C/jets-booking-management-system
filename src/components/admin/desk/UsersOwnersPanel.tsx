"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, type CuratorRow, type StaffRow, type StaffAbsence } from "@/lib/api";
import { useAviation } from "@/lib/aviationContext";
import { toast } from "@/components/ui/Toaster";
import UserManagementView from "@/components/admin/UserManagementView";
import { DeskModal, deskBtn, deskGhostBtn, deskField, deskLabel, deskTh, shortDate } from "./deskUi";

/**
 * Settings · Users, roles and owners (build pack §2, §8): staff with their role, away periods,
 * the duty rota for direct clients, and which account manager owns each Curator.
 * Users are still created and edited in User management; this panel adds what the revamp needs.
 */
export default function UsersOwnersPanel() {
  const { role, currentUser } = useAviation();
  const superAdmin = role === "super_admin";
  const [staff, setStaff] = useState<StaffRow[] | null>(null);
  const [curators, setCurators] = useState<CuratorRow[]>([]);
  const [rota, setRota] = useState<string[]>([]);
  const [rotaDirty, setRotaDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [awayFor, setAwayFor] = useState<StaffRow | null>(null);
  const [managing, setManaging] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, c, r] = await Promise.all([api.curators.staff(), api.curators.list(), api.curators.dutyRota()]);
      setStaff(s.data || []);
      setCurators(c.data || []);
      setRota(r.data?.staffIds || []);
      setRotaDirty(false);
      setError(null);
    } catch (err: any) {
      setError(err?.message || "Users could not be loaded.");
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const managers = useMemo(() => (staff || []).filter((s) => s.role === "admin"), [staff]);
  const ownedCount = (id: string) => curators.filter((c) => c.owner?.id === id).length;
  const meId = String((currentUser as any)?.id || (currentUser as any)?._id || "");

  const saveRota = async () => {
    try {
      await api.curators.saveDutyRota(rota);
      setRotaDirty(false);
      toast("Duty rota saved.");
    } catch (err: any) {
      toast(err?.message || "The rota could not be saved.", "error");
    }
  };

  if (error && !staff)
    return (
      <div className="text-[13px] text-rose-700 flex items-center justify-between">
        <span>{error}</span>
        <button type="button" onClick={load} className="underline">
          Try again
        </button>
      </div>
    );
  if (!staff) return <div className="text-[13px] text-slate-400">Loading…</div>;

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-slate-900 m-0">Users and roles</h3>
            <p className="text-[13px] text-slate-500 m-0">Staff accounts. Add, deactivate or reset a password in User management.</p>
          </div>
          {superAdmin && (
            <button type="button" className={deskGhostBtn} onClick={() => setManaging((m) => !m)}>
              {managing ? "Close user management" : "User management"}
            </button>
          )}
        </div>
        {managing && superAdmin && (
          <div className="border border-slate-200 rounded-xl p-4">
            <UserManagementView />
          </div>
        )}
        <div className="border border-slate-200 rounded-xl overflow-hidden">
          <table className="w-full text-[13px]">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className={deskTh}>Name</th>
                <th className={deskTh}>Role</th>
                <th className={deskTh}>Curators owned</th>
                <th className={deskTh}>Away</th>
                <th className={deskTh} />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {staff.map((s) => {
                const upcoming = (s.absences || []).filter((a) => new Date(a.to).getTime() >= Date.now() - 86400000);
                return (
                  <tr key={s.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{s.name}</div>
                      <div className="text-[12px] text-slate-500">{s.email}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-900 whitespace-nowrap">{s.roleLabel}</td>
                    <td className="px-4 py-3 text-slate-900">{s.role === "admin" || s.role === "super_admin" ? ownedCount(s.id) || "—" : "—"}</td>
                    <td className="px-4 py-3 text-slate-900">
                      {s.away && <span className="pill bg-amber-50 text-amber-800 mr-2">Away now</span>}
                      {upcoming.length ? upcoming.map((a) => `${shortDate(a.from)} – ${shortDate(a.to)}`).join(", ") : !s.away && <span className="text-slate-400">—</span>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {(superAdmin || s.id === meId) && (
                        <button type="button" className="text-[13px] font-semibold text-blue-600 hover:underline" onClick={() => setAwayFor(s)}>
                          Away periods
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h3 className="text-lg font-bold text-slate-900 m-0">Direct clients duty rota</h3>
          <p className="text-[13px] text-slate-500 m-0">
            Account managers on the rota see Direct clients. With nobody ticked, every account manager sees them.
          </p>
        </div>
        {managers.length === 0 ? (
          <div className="text-[13px] text-slate-400">No account managers yet.</div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {managers.map((m) => (
              <label
                key={m.id}
                className={`flex items-center gap-2 border rounded-lg px-3 py-2 text-[13px] ${rota.includes(m.id) ? "border-slate-900 bg-slate-50" : "border-slate-200"} ${superAdmin ? "cursor-pointer" : "opacity-70"}`}
              >
                <input
                  type="checkbox"
                  disabled={!superAdmin}
                  checked={rota.includes(m.id)}
                  onChange={(e) => {
                    setRota((r) => (e.target.checked ? [...r, m.id] : r.filter((x) => x !== m.id)));
                    setRotaDirty(true);
                  }}
                />
                {m.name}
              </label>
            ))}
          </div>
        )}
        {superAdmin && (
          <button type="button" className={deskBtn} disabled={!rotaDirty} onClick={saveRota}>
            Save rota
          </button>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h3 className="text-lg font-bold text-slate-900 m-0">Curator owners</h3>
          <p className="text-[13px] text-slate-500 m-0">
            Each Curator has one owner and may have a stand-in who covers while the owner is away. {superAdmin ? "Open a Curator to reassign." : ""}
          </p>
        </div>
        <div className="border border-slate-200 rounded-xl overflow-hidden">
          <table className="w-full text-[13px]">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className={deskTh}>Curator</th>
                <th className={deskTh}>Tier</th>
                <th className={deskTh}>Owner</th>
                <th className={deskTh}>Stand-in</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {curators.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-slate-400">
                    No Curators yet.
                  </td>
                </tr>
              )}
              {curators.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3">
                    <Link href={`/curators/${c.id}`} className="font-semibold text-slate-900 hover:underline">
                      {c.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-slate-900">{c.tier}</td>
                  <td className="px-4 py-3 text-slate-900">{c.owner ? c.owner.name : <span className="text-amber-700">Not assigned</span>}</td>
                  <td className="px-4 py-3 text-slate-900">{c.standin ? c.standin.name : <span className="text-slate-400">None</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {awayFor && (
        <AbsencesModal
          person={awayFor}
          onClose={() => setAwayFor(null)}
          onSaved={() => {
            setAwayFor(null);
            load();
          }}
        />
      )}
    </div>
  );
}

const day = (iso: string) => (iso ? new Date(iso).toISOString().slice(0, 10) : "");

function AbsencesModal({ person, onClose, onSaved }: { person: StaffRow; onClose: () => void; onSaved: () => void }) {
  const [rows, setRows] = useState<StaffAbsence[]>(
    (person.absences || []).map((a) => ({ from: day(a.from), to: day(a.to), note: a.note || "" }))
  );
  const [busy, setBusy] = useState(false);
  const valid = rows.every((r) => r.from && r.to && r.to >= r.from);

  const save = async () => {
    setBusy(true);
    try {
      // Whole days: the server counts the last day in full
      await api.curators.absences(
        person.id,
        rows.map((r) => ({ from: `${r.from}T00:00:00`, to: `${r.to}T00:00:00`, note: r.note }))
      );
      toast(`Away periods saved for ${person.name}.`);
      onSaved();
    } catch (err: any) {
      toast(err?.message || "Away periods could not be saved.", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <DeskModal title={`${person.name} · away periods`} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-[13px] text-slate-500 m-0">While away, the stand-in sees and works this person&apos;s Curators.</p>
        {rows.length === 0 && <div className="text-[13px] text-slate-400">No away periods.</div>}
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_1.4fr_auto] gap-2 items-end">
            <label>
              <span className={deskLabel}>From</span>
              <input type="date" className={deskField} value={r.from} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, from: e.target.value } : y)))} />
            </label>
            <label>
              <span className={deskLabel}>To</span>
              <input type="date" className={deskField} value={r.to} min={r.from} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, to: e.target.value } : y)))} />
            </label>
            <label>
              <span className={deskLabel}>Note</span>
              <input className={deskField} value={r.note || ""} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, note: e.target.value } : y)))} />
            </label>
            <button type="button" className="text-[13px] text-rose-700 px-2 py-2" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        ))}
        <button
          type="button"
          className={deskGhostBtn}
          onClick={() => {
            const today = new Date().toISOString().slice(0, 10);
            setRows((x) => [...x, { from: today, to: today, note: "" }]);
          }}
        >
          Add away period
        </button>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={deskGhostBtn} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={deskBtn} disabled={!valid || busy} onClick={save}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </DeskModal>
  );
}
