"use client";

import React, { useState } from "react";
import type { CrewMember } from "@/types/aviation";
import NameFields from "@/components/ui/NameFields";
import { nameOk, splitFullName } from "@/lib/personName";

export const CREW_ROLES: { role: CrewMember["role"]; label: string }[] = [
  { role: "CMDR", label: "Captain" },
  { role: "F/O", label: "First officer" },
  { role: "Cabin Attendant", label: "Flight attendant" }
];

/**
 * Crew of one leg. Folded it is one line (who flies, their mobiles); "Edit crew" opens first, middle and
 * last name per crew member, like every contact, and folds back on Done. Saved names go to Contacts.
 */
export default function CrewEditor({
  crew,
  disabled,
  disabledNote,
  showMobiles,
  onDone
}: {
  crew: CrewMember[];
  disabled?: boolean;
  disabledNote?: string;
  showMobiles: boolean;
  onDone: (next: CrewMember[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, { name: string; phone: string }>>({});
  const [error, setError] = useState("");

  const of = (role: CrewMember["role"]) => crew.find((c) => c.role === role);
  const start = () => {
    const d: Record<string, { name: string; phone: string }> = {};
    CREW_ROLES.forEach(({ role }) => {
      const m = of(role);
      d[role] = { name: m?.name || "", phone: m?.phone || "" };
    });
    setDraft(d);
    setError("");
    setOpen(true);
  };
  const done = () => {
    for (const { role, label } of CREW_ROLES) {
      const d = draft[role];
      if (d && d.name.trim() && !nameOk(splitFullName(d.name))) {
        setError(`${label}: add the first and the last name.`);
        return;
      }
    }
    const next: CrewMember[] = [];
    CREW_ROLES.forEach(({ role }) => {
      const d = draft[role] || { name: "", phone: "" };
      const prev = of(role);
      const name = d.name.replace(/\s+/g, " ").trim();
      if (!name && !d.phone.trim()) return;
      next.push({ ...(prev || {}), role, name, phone: d.phone.trim() } as CrewMember);
    });
    setOpen(false);
    onDone(next);
  };

  const filled = CREW_ROLES.filter(({ role }) => of(role)?.name);

  if (!open)
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", border: "1px solid var(--line, #e5e8ec)", borderRadius: 10, padding: "10px 12px" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 22px", minWidth: 0 }}>
          {CREW_ROLES.map(({ role, label }) => {
            const m = of(role);
            return (
              <div key={role} style={{ minWidth: 0 }}>
                <span className="mu" style={{ fontSize: 12 }}>{label}</span>
                <div style={{ fontSize: 14 }}>
                  {m?.name || <span className="mu">{role === "Cabin Attendant" ? "None" : "Not assigned"}</span>}
                  {showMobiles && m?.phone ? <span className="mu"> · {m.phone}</span> : null}
                </div>
              </div>
            );
          })}
        </div>
        {disabled ? (
          <span className="mu" style={{ fontSize: 12 }}>{disabledNote}</span>
        ) : (
          <button type="button" className="btn sm" onClick={start}>
            {filled.length ? "Edit crew ▾" : "Add crew ▾"}
          </button>
        )}
      </div>
    );

  return (
    <div style={{ border: "1px solid var(--line, #e5e8ec)", borderRadius: 10, padding: 12, background: "#fbfcfd" }}>
      {CREW_ROLES.map(({ role, label }) => (
        <div key={role} style={{ marginBottom: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>{label}</div>
          <div style={{ display: "grid", gridTemplateColumns: showMobiles ? "minmax(0,3fr) minmax(0,1fr)" : "1fr", gap: 10, alignItems: "end" }}>
            <NameFields
              value={draft[role]?.name || ""}
              required={false}
              placeholders={["", "optional", ""]}
              onChange={(full) => {
                setDraft((p) => ({ ...p, [role]: { ...(p[role] || { phone: "" }), name: full } }));
                setError("");
              }}
            />
            {showMobiles && (
              <label style={{ display: "block" }}>
                <span className="f">Mobile</span>
                <input
                  className="in"
                  type="tel"
                  value={draft[role]?.phone || ""}
                  placeholder="Optional"
                  onChange={(e) => setDraft((p) => ({ ...p, [role]: { ...(p[role] || { name: "" }), phone: e.target.value } }))}
                />
              </label>
            )}
          </div>
        </div>
      ))}
      {error && <div style={{ color: "var(--red, #c9473e)", fontSize: 13, marginBottom: 8 }}>{error}</div>}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span className="mu" style={{ fontSize: 12 }}>Leave a role empty if nobody is assigned yet. Names are saved in Contacts as crew.</span>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn sm" onClick={() => setOpen(false)}>
            Cancel
          </button>
          <button type="button" className="btn p sm" onClick={done}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
