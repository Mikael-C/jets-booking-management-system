"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, type CuratorRow, type StaffRow } from "@/lib/api";
import { useAviation } from "@/lib/aviationContext";
import { toast } from "@/components/ui/Toaster";
import { DeskModal, deskBtn, deskGhostBtn, deskField, deskLabel } from "./deskUi";
import NameFields from "@/components/ui/NameFields";

// Two tiers: Patron (card and introductions) and Curator
const TIER_ORDER = ["Patron", "Curator"];

/**
 * Desk · Curators (build pack §8): grouped Patron and Curator with owner, what is waiting,
 * requests, quotes, trips and agreement status. Account managers see only their own Curators (server scope).
 */
export default function CuratorsListView() {
  const router = useRouter();
  const { role } = useAviation();
  const [rows, setRows] = useState<CuratorRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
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
    const list = rows || [];
    const tiers = [...TIER_ORDER, ...Array.from(new Set(list.map((r) => r.tier))).filter((t) => !TIER_ORDER.includes(t))];
    return tiers
      .map((tier) => ({
        tier,
        rows: list.filter((r) => r.tier === tier).sort((a, b) => b.waiting - a.waiting || a.name.localeCompare(b.name))
      }))
      .filter((g) => g.rows.length);
  }, [rows]);

  const canInvite = role === "super_admin" || role === "admin";
  const initials = (n: string) =>
    String(n || "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join("");
  const BLURB: Record<string, string> = {
    Patron: "Introduce clients with their card; requests go to the desk or to themselves",
    Curator: "Handle their own trips"
  };

  return (
    <>
      <div className="ph">
        <h1>Curators</h1>
        <div className="acts">
          <Link href="/curators/tiers" className="btn">
            Tier rules
          </Link>
          {canInvite && (
            <button type="button" onClick={() => setInviting(true)} className="btn p">
              Invite Curator
            </button>
          )}
        </div>
      </div>

      {error && !rows && (
        <div className="banner">
          {error}{" "}
          <span className="link" onClick={load}>
            Try again
          </span>
        </div>
      )}
      {!rows && !error && <p className="mu">Loading Curators…</p>}
      {rows && groups.length === 0 && (
        <div className="card">
          <p className="s" style={{ margin: 0 }}>
            No Curators yet.
          </p>
          {canInvite && (
            <div style={{ marginTop: 10 }}>
              <button type="button" onClick={() => setInviting(true)} className="btn p">
                Invite the first Curator
              </button>
            </div>
          )}
        </div>
      )}

      {groups.map((g) => (
        <React.Fragment key={g.tier}>
          <div style={{ display: "flex", gap: 10, alignItems: "baseline", margin: "16px 0 8px" }}>
            <h2 style={{ margin: 0 }}>{g.tier}</h2>
            <span className="mu">{BLURB[g.tier] || ""}</span>
          </div>
          <div className="card" style={{ padding: "4px 8px" }}>
            <table style={{ tableLayout: "fixed" }}>
              <thead>
                <tr>
                  <th style={{ width: 50 }}></th>
                  <th>Curator</th>
                  <th style={{ width: 110 }}>Owner</th>
                  <th style={{ width: 140 }}>Waiting on you</th>
                  <th style={{ width: 90 }}>Requests</th>
                  <th style={{ width: 80 }}>Quotes</th>
                  <th style={{ width: 70 }}>Trips</th>
                  <th style={{ width: 110 }}>Agreement</th>
                </tr>
              </thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.id} className="cl" onClick={() => router.push(`/curators/${r.id}`)}>
                    <td>
                      <div className="av">{initials(r.name)}</div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 500 }}>{r.name}</div>
                      <div className="mu">{r.city || r.email}</div>
                    </td>
                    <td>
                      {r.owner ? (
                        <>
                          {String(r.owner.name || "").split(" ")[0]}
                          {r.owner.away && <div className="mu">away{r.standin ? ` · ${String(r.standin.name || "").split(" ")[0]}` : ""}</div>}
                        </>
                      ) : (
                        <span className="mu">—</span>
                      )}
                    </td>
                    <td>
                      {r.waiting || r.unread ? (
                        <>
                          <span className="dot"></span> {r.waiting || r.unread}
                        </>
                      ) : (
                        <span className="mu">—</span>
                      )}
                    </td>
                    <td>{r.newRequests || "—"}</td>
                    <td>{r.openQuotes || "—"}</td>
                    <td>{r.trips || "—"}</td>
                    <td>
                      {!r.active ? (
                        <span className="pill gr">Inactive</span>
                      ) : r.signed ? (
                        <span className="pill ok">Signed</span>
                      ) : (
                        <span className="pill warn">Practice</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </React.Fragment>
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
    </>
  );
}

function InviteCuratorModal({ superAdmin, onClose, onDone }: { superAdmin: boolean; onClose: () => void; onDone: (id: string) => void }) {
  const [form, setForm] = useState({ name: "", email: "", tier: "Curator", city: "", ownerStaffId: "", standinStaffId: "" });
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
          <div className="col-span-2">
            <NameFields value={form.name} onChange={(full) => setForm((f: any) => ({ ...f, name: full }))} inputClassName={deskField} labelClassName={deskLabel} autoFocus />
          </div>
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
        {error && <div className="s" style={{ color: "var(--red)" }}>{error}</div>}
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
