"use client";

import React, { useMemo, useState } from "react";
import { PAX_FIELDS, legInfo, missingOf, whenLabel, type KnownPassenger, type LegPerson, type LegRow } from "@/lib/legPassengers";
import { joinName, nameOk, type NameParts } from "@/lib/personName";
import NationalitySelect from "@/components/ui/NationalitySelect";

const dot = (sev: string) => ({ ok: "#5d9a6c", warn: "#d9a23a", bad: "#c9473e", flown: "#aab1b8" })[sev] || "#aab1b8";
const day = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "");

/**
 * Trip → Passengers (prototype passengers.html, tab 3): a Legs table (booked vs named, what is missing,
 * brief ready or blocked) and "who flies which leg". Used by the desk and the Curator.
 * Names, details and ticks are saved on the current version and logged; seat counts change in a revision.
 */
export default function LegPassengersPanel({
  legs,
  people: initial,
  canEdit,
  isCancelled = false,
  onSave,
  onCreateContact,
  known = [],
  showFlagsNote = true
}: {
  legs: LegRow[];
  people: LegPerson[];
  canEdit: boolean;
  isCancelled?: boolean;
  onSave?: (people: LegPerson[], what: string) => Promise<void> | void;
  /** Desk only: saves the new passenger in Contacts (linked to the trip's account) and returns the contact id */
  onCreateContact?: (name: NameParts) => string | undefined;
  /** People known under the client's account (flew or added before, or in Contacts): picked to add with their details */
  known?: KnownPassenger[];
  showFlagsNote?: boolean;
}) {
  const [people, setPeople] = useState<LegPerson[]>(initial);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [newName, setNewName] = useState<NameParts>({ first: "", middle: "", last: "" });
  const [saving, setSaving] = useState(false);
  const [addError, setAddError] = useState("");
  const [showAllKnown, setShowAllKnown] = useState(false);
  React.useEffect(() => setPeople(initial), [initial]);

  // Known passengers of the account who are not on this trip yet; what is typed in the name fields filters them
  const normName = (v: string) => String(v || "").replace(/\s+/g, " ").trim().toLowerCase();
  const available = useMemo(
    () =>
      (known || []).filter(
        (k) => k && k.name && !people.some((p) => (k.contactId && p.contactId === k.contactId) || normName(p.name) === normName(k.name))
      ),
    [known, people]
  );
  const typed = normName([newName.first, newName.middle, newName.last].filter(Boolean).join(" "));
  const suggestions = useMemo(() => {
    if (!typed) return available;
    const words = typed.split(" ").filter(Boolean);
    return available.filter((k) => {
      const n = normName(k.name);
      return words.every((w) => n.split(" ").some((part) => part.startsWith(w)));
    });
  }, [available, typed]);

  const infos = useMemo(() => legs.map((_, i) => legInfo(legs, people, i)), [legs, people]);

  const commit = async (next: LegPerson[], what: string) => {
    const prev = people;
    setPeople(next);
    if (!onSave) return;
    setSaving(true);
    try {
      await onSave(next, what);
    } catch {
      setPeople(prev);
    } finally {
      setSaving(false);
    }
  };

  const toggle = (key: string, li: number) => {
    const p = people.find((x) => x.key === key);
    if (!p) return;
    const on = !p.legs[li];
    commit(
      people.map((x) => (x.key === key ? { ...x, legs: x.legs.map((v, j) => (j === li ? on : v)) } : x)),
      `${p.name || "Passenger"} ${on ? "added to" : "removed from"} leg ${li + 1}`
    );
  };
  const setField = (key: string, field: keyof LegPerson, value: string) => {
    const p = people.find((x) => x.key === key);
    if (!p || String(p[field] || "") === value.trim()) return;
    const label = PAX_FIELDS.find(([k]) => k === field)?.[1] || String(field);
    commit(
      people.map((x) => (x.key === key ? { ...x, [field]: value.trim() } : x)),
      `${p.name || "Passenger"} · ${label} updated`
    );
  };
  const legsForNew = () => legs.map((_, i) => infos[i].unnamed > 0);
  /** Adds a person known under the account with the details already on record. */
  const addKnown = (k: KnownPassenger) => {
    if (saving) return;
    if (people.some((p) => (k.contactId && p.contactId === k.contactId) || normName(p.name) === normName(k.name))) {
      setAddError(`${k.name} is already on this trip.`);
      return;
    }
    const key = k.contactId || `new-${Date.now().toString(36)}`;
    setNewName({ first: "", middle: "", last: "" });
    setAddError("");
    setOpen(key);
    commit(
      [
        ...people,
        {
          key,
          name: k.name,
          dob: k.dob || "",
          nationality: k.nationality || "",
          passport: k.passport || "",
          expiry: k.expiry || "",
          ...(k.contactId ? { contactId: k.contactId } : {}),
          legs: legsForNew()
        }
      ],
      `${k.name} added to the trip · details from ${k.source === "account" ? "Contacts" : k.lastTrip ? `TRI-${String(k.lastTrip).replace(/^TRI-/i, "")}` : "an earlier trip"}`
    );
  };
  const add = () => {
    if (!nameOk(newName) || saving) return;
    const name = joinName(newName);
    // The same name as someone known under the account: that person, with their details
    const same = available.find((k) => normName(k.name) === normName(name));
    if (same) {
      addKnown(same);
      return;
    }
    if (people.some((p) => p.name.trim().toLowerCase() === name.toLowerCase())) {
      setAddError(`${name} is already on this trip.`);
      return;
    }
    let contactId: string | undefined;
    try {
      contactId = onCreateContact?.(newName) || undefined;
    } catch {
      contactId = undefined;
    }
    const key = contactId || `new-${Date.now().toString(36)}`;
    // A new passenger starts on every leg that still has an unnamed seat
    const legsFlags = legsForNew();
    setNewName({ first: "", middle: "", last: "" });
    setAddError("");
    setOpen(key);
    commit(
      [...people, { key, name, dob: "", nationality: "", passport: "", expiry: "", ...(contactId ? { contactId } : {}), legs: legsFlags }],
      `${name} added to the trip${contactId ? " · saved in Contacts" : ""}`
    );
  };
  const setPart = (k: keyof NameParts, v: string) => {
    setNewName((p) => ({ ...p, [k]: v }));
    setAddError("");
  };

  const unnamed = infos.map((x) => x.unnamed);
  const cols = legs.length + 3;

  return (
    <>
      <div className="card">
        <h2>Legs</h2>
        <table>
          <thead>
            <tr>
              <th>Leg</th>
              <th>Flight</th>
              <th style={{ textAlign: "center" }}>Pax</th>
              <th style={{ textAlign: "center" }}>Pets</th>
              <th style={{ textAlign: "center" }}>Weapons</th>
              <th>Missing</th>
              <th>Brief</th>
            </tr>
          </thead>
          <tbody>
            {legs.map((l, i) => {
              const x = infos[i];
              return (
                <tr key={l.index}>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: isCancelled ? "#aab1b8" : dot(x.sev), marginRight: 6 }} />
                    <b>{i + 1}</b>
                  </td>
                  <td>
                    {l.from} → {l.to}
                    <div className="mu">{[day(l.date), l.departs, isCancelled ? "" : whenLabel(x.hoursToGo)].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td style={{ textAlign: "center" }}>
                    <b>{l.pax}</b>
                    <div className="mu">{x.named} named</div>
                  </td>
                  <td style={{ textAlign: "center" }}>{l.pets}</td>
                  <td style={{ textAlign: "center" }}>{l.weapons}</td>
                  <td style={{ fontSize: 12 }}>
                    {isCancelled || x.sev === "flown" ? (
                      <span className="mu">—</span>
                    ) : x.issues.length ? (
                      <span style={{ color: x.sev === "bad" ? "var(--red)" : "var(--amber)" }}>{x.issues.join(" · ")}</span>
                    ) : (
                      <span className="mu">nothing</span>
                    )}
                  </td>
                  <td>
                    {isCancelled ? <span className="pill gr">Cancelled</span> : x.sev === "ok" ? <span className="pill ok">Ready</span> : x.sev === "flown" ? <span className="pill gr">Flown</span> : <span className="pill bad">Blocked</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {showFlagsNote && (
          <div className="mu" style={{ marginTop: 8 }}>
            Amber: something is missing and the leg is more than 48 h away. Red: missing within 48 h, or more people ticked than booked.
          </div>
        )}
      </div>

      <div className="card">
        <h2>Who flies which leg</h2>
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Missing</th>
              {legs.map((l, i) => (
                <th key={l.index} style={{ textAlign: "center" }}>
                  L{i + 1}
                  <div className="mu">
                    {l.from}→{l.to}
                  </div>
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            <tr>
              <td colSpan={cols} style={{ background: "var(--bg)", fontSize: 12, color: "var(--mute)", padding: "4px 10px" }}>
                Passengers{canEdit ? " · click a row to complete details" : ""}
              </td>
            </tr>
            {people.map((p) => {
              const m = missingOf(p);
              const isOpen = open === p.key;
              return (
                <React.Fragment key={p.key}>
                  <tr className={canEdit ? "cl" : undefined} onClick={() => canEdit && setOpen(isOpen ? null : p.key)}>
                    <td>{p.name || <i className="mu">No name</i>}</td>
                    <td>{isCancelled ? <span className="mu">—</span> : m.length ? <span style={{ color: "var(--red)", fontSize: 12 }}>{m.join(", ")}</span> : <span className="mu">complete</span>}</td>
                    {legs.map((l, i) => (
                      <td key={l.index} style={{ textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={p.legs[i]} disabled={!canEdit || saving} onChange={() => toggle(p.key, i)} aria-label={`${p.name} on leg ${i + 1}`} />
                      </td>
                    ))}
                    <td className="mu" style={{ textAlign: "center" }}>
                      {canEdit ? (isOpen ? "▴" : "▾") : ""}
                    </td>
                  </tr>
                  {isOpen && canEdit && (
                    <tr>
                      <td colSpan={cols} style={{ background: "#fbfcfd" }}>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(5,minmax(0,1fr))", gap: 8 }}>
                          {PAX_FIELDS.map(([k, label]) => {
                            const id = `${p.key}:${k}`;
                            const value = draft[id] ?? String(p[k] || "");
                            const date = k === "dob" || k === "expiry";
                            if (k === "nationality")
                              return (
                                <div key={k}>
                                  <div className="mu">{label}</div>
                                  <NationalitySelect
                                    value={String(p.nationality || "")}
                                    disabled={saving}
                                    style={!p.nationality ? { borderColor: "#e0a59f", background: "#fffafa" } : undefined}
                                    onChange={(v) => setField(p.key, "nationality", v)}
                                  />
                                </div>
                              );
                            return (
                              <div key={k}>
                                <div className="mu">{label}</div>
                                <input
                                  className="in"
                                  type={date ? "date" : "text"}
                                  style={!value ? { borderColor: "#e0a59f", background: "#fffafa" } : undefined}
                                  value={value}
                                  onChange={(e) => setDraft({ ...draft, [id]: e.target.value })}
                                  onBlur={() => {
                                    if (draft[id] === undefined) return;
                                    setField(p.key, k, draft[id]);
                                    const { [id]: _, ...rest } = draft;
                                    setDraft(rest);
                                  }}
                                  onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                                />
                              </div>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
            {unnamed.some(Boolean) && (
              <tr>
                <td style={{ color: "var(--mute)", fontStyle: "italic" }}>Not named yet</td>
                <td>
                  <span style={{ color: "var(--red)", fontSize: 12 }}>name</span>
                </td>
                {unnamed.map((v, i) => (
                  <td key={i} style={{ textAlign: "center", color: "var(--mute)", fontStyle: "italic" }}>
                    {v || ""}
                  </td>
                ))}
                <td />
              </tr>
            )}
            <tr>
              <td colSpan={2} className="mu" style={{ fontSize: 12 }}>
                Ticked / booked
              </td>
              {legs.map((l, i) => {
                const t = people.filter((p) => p.legs[i]).length;
                return (
                  <td key={l.index} style={{ textAlign: "center", fontSize: 12, color: t > l.pax ? "var(--red)" : t < l.pax ? "var(--amber)" : "var(--mute)" }}>
                    {t}/{l.pax}
                  </td>
                );
              })}
              <td />
            </tr>
          </tbody>
        </table>
        {canEdit && (
          <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            {(
              [
                ["first", "First name"],
                ["middle", "Middle name (optional)"],
                ["last", "Last name"]
              ] as const
            ).map(([k, ph]) => (
              <input
                key={k}
                className="in"
                style={{ flex: "1 1 140px", maxWidth: 200, minWidth: 0 }}
                placeholder={ph}
                aria-label={ph}
                value={newName[k]}
                onChange={(e) => setPart(k, e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && add()}
              />
            ))}
            <button type="button" className="btn" onClick={add} disabled={!nameOk(newName) || saving}>
              Add passenger
            </button>
            {available.length > 0 && (
              <div style={{ flexBasis: "100%", marginTop: 2 }}>
                <div className="mu" style={{ fontSize: 12, marginBottom: 6 }}>
                  {typed
                    ? suggestions.length
                      ? `Known under this account · matching “${typed}” · click to add with their details`
                      : `No one under this account matches “${typed}”. Add them as a new passenger.`
                    : `Known under this account (${available.length}) · click to add with their details`}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {(showAllKnown || typed ? suggestions : suggestions.slice(0, 8)).map((k) => {
                    const details = ["dob", "nationality", "passport", "expiry"].filter((f) => String((k as any)[f] || "").trim()).length;
                    const meta = [
                      k.flown ? "flew" : k.source === "account" ? "in Contacts" : "added",
                      k.lastTrip ? `TRI-${String(k.lastTrip).replace(/^TRI-/i, "")}` : "",
                      k.lastDate ? day(k.lastDate) : "",
                      details === 4 ? "details complete" : details ? `${details}/4 details` : "no details yet"
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <button
                        key={k.key}
                        type="button"
                        className="btn sm"
                        disabled={saving}
                        onClick={() => addKnown(k)}
                        title={`Add ${k.name} to this trip · ${meta}`}
                        style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-start", gap: 0, lineHeight: 1.25, padding: "5px 10px", height: "auto" }}
                      >
                        <span>+ {k.name}</span>
                        <span className="mu" style={{ fontSize: 11 }}>
                          {meta}
                        </span>
                      </button>
                    );
                  })}
                  {!typed && suggestions.length > 8 && (
                    <button type="button" className="btn sm ghost" onClick={() => setShowAllKnown((v) => !v)}>
                      {showAllKnown ? "Show fewer" : `Show all ${suggestions.length}`}
                    </button>
                  )}
                </div>
              </div>
            )}
            <span className="mu" style={{ alignSelf: "center", flexBasis: "100%" }}>
              {addError ? (
                <span style={{ color: "var(--red)" }}>{addError}</span>
              ) : saving ? (
                "Saving…"
              ) : (
                <>
                  {onCreateContact ? "New passengers are saved in Contacts, linked to this account. " : ""}
                  Names and ticks are logged; no new version. Seat counts change in a revision.
                </>
              )}
            </span>
          </div>
        )}
      </div>
    </>
  );
}
