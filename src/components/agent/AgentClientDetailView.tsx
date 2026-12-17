"use client";
import React, { useState } from "react";
import Link from "next/link";
import { toast } from "@/components/ui/Toaster";
import { api } from "@/lib/api";
import { LoadState, Modal, useLoad } from "./curatorUi";
import NameFields from "@/components/ui/NameFields";
import PhoneInput from "@/components/ui/PhoneInput";

interface Person {
  id: string;
  name: string;
  role: string;
  email: string;
  phone: string;
  canBook: boolean;
  canApprove: boolean;
  receivesDocuments: boolean;
  note?: string;
  addedBy?: string;
  addedAt?: string;
}
interface Note {
  id: string;
  kind: string;
  text: string;
  followUpAt?: string;
  visibility: "shared" | "private";
  at: string;
  by: string;
  byEmail: string;
  byRole?: string;
  doneAt?: string;
  doneBy?: string;
  editedAt?: string;
}
interface ClientCard {
  id: string;
  accountNumber: string;
  type: "company" | "person";
  companyName: string;
  ownerName: string;
  email: string;
  phone: string;
  whatsapp: string;
  assistantName: string;
  assistantEmail: string;
  documentsTo: string;
  streetAddress: string;
  cityPostalCountry: string;
  vatNumber: string;
  preferredJetCategory: string;
  tags: string[];
  preferences: Record<string, string>;
  keyDates: { id: string; label: string; date: string }[];
  authorisedPersons: Person[];
  notes: Note[];
  linked: boolean;
  personRoles: string[];
  noteKinds: string[];
}

const KIND_LABEL: Record<string, string> = {
  note: "Note",
  call: "Call",
  meeting: "Meeting",
  follow_up: "Follow-up",
  preference: "Preference",
  complaint: "Complaint"
};
const PREF_FIELDS: { key: string; label: string; ph: string }[] = [
  { key: "catering", label: "Catering", ph: "e.g. no shellfish, sparkling water, halal" },
  { key: "cabin", label: "Cabin", ph: "e.g. temperature, newspapers, flowers" },
  { key: "aircraft", label: "Aircraft", ph: "e.g. prefers Global 6000, no turboprops" },
  { key: "airports", label: "Airports & FBOs", ph: "e.g. Farnborough over Luton, Signature at LBG" },
  { key: "ground", label: "Ground transport", ph: "e.g. S-Class, driver waits airside" },
  { key: "pets", label: "Pets", ph: "e.g. travels with a small dog" },
  { key: "other", label: "Other", ph: "" }
];
const JET_CATEGORIES = ["any", "Turboprop", "Light Jet", "Midsize Jet", "Super Midsize Jet", "Heavy Jet", "Ultra Long Range", "Helicopter"];
const today = () => new Date().toISOString().slice(0, 10);
const dayText = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};
const err = (e: any, fallback: string) => toast(e?.message || fallback, "error");

/** Curator → Clients → a client: account details, authorised persons, notes and follow-ups, preferences, key dates. */
export default function AgentClientDetailView({ clientId }: { clientId: string }) {
  const { data, error, loading, reload, setData } = useLoad<ClientCard>(() => api.curator.client(clientId), [clientId]);
  const [editing, setEditing] = useState(false);
  const [person, setPerson] = useState<Partial<Person> | null>(null);
  const [prefsOpen, setPrefsOpen] = useState(false);

  if (!data) return <LoadState loading={loading} error={error} onRetry={reload} />;
  const c = data;
  const title = c.type === "company" ? c.companyName || c.ownerName : c.ownerName;
  const apply = (res: any) => res?.data && setData(res.data);

  const removePerson = async (p: Person) => {
    if (!window.confirm(`Remove ${p.name} from ${title}?`)) return;
    try {
      apply(await api.curator.removeClientPerson(c.id, p.id));
      toast(`${p.name} removed.`);
    } catch (e) {
      err(e, "Could not remove this person.");
    }
  };

  const prefsSet = PREF_FIELDS.filter((f) => (c.preferences || {})[f.key]);

  return (
    <div>
      <div className="ph">
        <div>
          <div className="mu">
            <Link href="/agent/clients" className="link">
              Clients
            </Link>{" "}
            / {c.accountNumber || "Account"}
          </div>
          <h1 style={{ margin: "4px 0 0" }}>{title}</h1>
          <div className="s">
            {c.type === "company" ? `Company · authorised owner ${c.ownerName}` : "Person"}
            {c.tags?.length ? ` · ${c.tags.join(", ")}` : ""}
          </div>
        </div>
        <div className="acts">
          <button type="button" className="btn" onClick={() => setEditing(true)}>
            Edit details
          </button>
          <Link href={`/agent/requests/new?client=${encodeURIComponent(c.id)}`} className="btn p">
            New request
          </Link>
        </div>
      </div>

      <div className="grid2">
        <div>
          <div className="card">
            <div className="row" style={{ paddingTop: 0 }}>
              <b>Authorised persons</b>
              <button type="button" className="btn sm" onClick={() => setPerson({ role: "Assistant", canBook: true, receivesDocuments: false, canApprove: false })}>
                + Add person
              </button>
            </div>
            <div className="row">
              <div>
                {c.ownerName}
                <div className="mu">Owner · {[c.email, c.whatsapp].filter(Boolean).join(" · ")}</div>
              </div>
              <span className="pill ok">Books · approves</span>
            </div>
            {c.assistantName && (
              <div className="row">
                <div>
                  {c.assistantName}
                  <div className="mu">Assistant{c.assistantEmail ? ` · ${c.assistantEmail}` : ""}</div>
                </div>
                <span className="pill gr">{/assistant/.test(c.documentsTo) ? "Gets documents" : "Contact"}</span>
              </div>
            )}
            {c.authorisedPersons.map((p) => (
              <div className="row" key={p.id}>
                <div style={{ minWidth: 0 }}>
                  {p.name}
                  <div className="mu">
                    {[p.role, p.email, p.phone].filter(Boolean).join(" · ")}
                    {p.note ? ` · ${p.note}` : ""}
                  </div>
                </div>
                <div className="acts">
                  {p.canBook && <span className="pill gr">Books</span>}
                  {p.canApprove && <span className="pill ok">Approves</span>}
                  {p.receivesDocuments && <span className="pill inf">Documents</span>}
                  <button type="button" className="btn sm ghost" onClick={() => setPerson(p)}>
                    Edit
                  </button>
                  <button type="button" className="btn sm ghost" onClick={() => removePerson(p)}>
                    Remove
                  </button>
                </div>
              </div>
            ))}
            {c.authorisedPersons.length === 0 && <p className="mu" style={{ margin: "8px 0 0" }}>Add the people who may book, approve or receive documents for this account.</p>}
          </div>

          <NotesCard client={c} onChange={apply} />
        </div>

        <div>
          <div className="card">
            <b>Account</b>
            <div className="row">
              <span className="s">Email</span>
              <span>{c.email}</span>
            </div>
            <div className="row">
              <span className="s">WhatsApp</span>
              <span>{c.whatsapp || "—"}</span>
            </div>
            {c.phone && c.phone !== c.whatsapp && (
              <div className="row">
                <span className="s">Phone</span>
                <span>{c.phone}</span>
              </div>
            )}
            <div className="row">
              <span className="s">Documents go to</span>
              <span>{c.documentsTo}</span>
            </div>
            <div className="row">
              <span className="s">Address</span>
              <span style={{ textAlign: "right" }}>{[c.streetAddress, c.cityPostalCountry].filter(Boolean).join(", ") || "—"}</span>
            </div>
            {c.vatNumber && (
              <div className="row">
                <span className="s">VAT / tax number</span>
                <span>{c.vatNumber}</span>
              </div>
            )}
            <div className="row">
              <span className="s">Preferred aircraft</span>
              <span>{c.preferredJetCategory && c.preferredJetCategory !== "any" ? c.preferredJetCategory : "Any"}</span>
            </div>
          </div>

          <div className="card">
            <div className="row" style={{ paddingTop: 0 }}>
              <b>Preferences</b>
              <button type="button" className="btn sm" onClick={() => setPrefsOpen(true)}>
                Edit
              </button>
            </div>
            {prefsSet.map((f) => (
              <div className="row" key={f.key} style={{ alignItems: "flex-start" }}>
                <span className="s">{f.label}</span>
                <span style={{ textAlign: "right", whiteSpace: "pre-wrap" }}>{c.preferences[f.key]}</span>
              </div>
            ))}
            {c.keyDates.map((d) => (
              <div className="row" key={d.id}>
                <span className="s">{d.label}</span>
                <span>{dayText(d.date)}</span>
              </div>
            ))}
            {prefsSet.length === 0 && c.keyDates.length === 0 && <p className="mu" style={{ margin: "8px 0 0" }}>Catering, cabin, aircraft and airport preferences, and dates worth remembering.</p>}
          </div>
        </div>
      </div>

      {editing && (
        <EditClientModal
          client={c}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            setData(next);
            setEditing(false);
          }}
        />
      )}
      {person && (
        <PersonModal
          client={c}
          person={person}
          onClose={() => setPerson(null)}
          onSaved={(next) => {
            setData(next);
            setPerson(null);
          }}
        />
      )}
      {prefsOpen && (
        <PreferencesModal
          client={c}
          onClose={() => setPrefsOpen(false)}
          onSaved={(next) => {
            setData(next);
            setPrefsOpen(false);
          }}
        />
      )}
    </div>
  );
}

function NotesCard({ client, onChange }: { client: ClientCard; onChange: (res: any) => void }) {
  const [text, setText] = useState("");
  const [kind, setKind] = useState("note");
  const [followUpAt, setFollowUpAt] = useState("");
  const [deskOnly, setDeskOnly] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState<"all" | "open">("all");

  const add = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    try {
      onChange(await api.curator.addClientNote(client.id, { text, kind, followUpAt: followUpAt || undefined, visibility: deskOnly ? "private" : "shared" }));
      setText("");
      setFollowUpAt("");
      setKind("note");
      toast("Note added.");
    } catch (e) {
      err(e, "Could not add the note.");
    } finally {
      setSaving(false);
    }
  };
  const toggle = async (n: Note) => {
    try {
      onChange(await api.curator.updateClientNote(client.id, n.id, { done: !n.doneAt }));
    } catch (e) {
      err(e, "Could not update the note.");
    }
  };
  const remove = async (n: Note) => {
    if (!window.confirm("Remove this note?")) return;
    try {
      onChange(await api.curator.removeClientNote(client.id, n.id));
    } catch (e) {
      err(e, "Could not remove the note.");
    }
  };

  const open = client.notes.filter((n) => n.followUpAt && !n.doneAt);
  const list = filter === "open" ? open : client.notes;
  const t = today();

  return (
    <div className="card">
      <div className="row" style={{ paddingTop: 0 }}>
        <b>Notes and follow-ups</b>
        <div className="seg">
          <button type="button" className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>
            All · {client.notes.length}
          </button>
          <button type="button" className={filter === "open" ? "on" : ""} onClick={() => setFilter("open")}>
            Open follow-ups · {open.length}
          </button>
        </div>
      </div>
      <div style={{ display: "grid", gap: 8, margin: "6px 0 10px" }}>
        <textarea className="in" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Call notes, what they asked for, what to remember next time…" />
        <div className="acts">
          <select className="in" style={{ width: 140 }} value={kind} onChange={(e) => setKind(e.target.value)}>
            {client.noteKinds.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k] || k}
              </option>
            ))}
          </select>
          <label className="s" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            Follow up on
            <input type="date" className="in" style={{ width: 150 }} min={t} value={followUpAt} onChange={(e) => setFollowUpAt(e.target.value)} />
          </label>
          <label className="s" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={deskOnly} onChange={(e) => setDeskOnly(e.target.checked)} /> Only me
          </label>
          <button type="button" className="btn p sm" onClick={add} disabled={!text.trim() || saving} style={{ marginLeft: "auto" }}>
            {saving ? "Saving…" : "Add note"}
          </button>
        </div>
      </div>
      {list.map((n) => {
        const overdue = n.followUpAt && !n.doneAt && n.followUpAt < t;
        return (
          <div className="row" key={n.id} style={{ alignItems: "flex-start" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ whiteSpace: "pre-wrap", textDecoration: n.doneAt ? "line-through" : undefined, color: n.doneAt ? "var(--mute)" : undefined }}>{n.text}</div>
              <div className="mu">
                {KIND_LABEL[n.kind] || n.kind} · {n.by}
                {n.byRole && n.byRole !== "curator" ? " (desk)" : ""} · {dayText(n.at)}
                {n.visibility === "private" ? " · only you" : ""}
                {n.doneAt ? ` · done ${dayText(n.doneAt)}` : ""}
              </div>
            </div>
            <div className="acts">
              {n.followUpAt && <span className={`pill ${n.doneAt ? "gr" : overdue ? "bad" : "warn"}`}>{overdue ? "Overdue · " : "Follow up "}{dayText(n.followUpAt)}</span>}
              {n.followUpAt && (
                <button type="button" className="btn sm ghost" onClick={() => toggle(n)}>
                  {n.doneAt ? "Reopen" : "Done"}
                </button>
              )}
              {n.byEmail && n.byRole !== "desk" && (
                <button type="button" className="btn sm ghost" onClick={() => remove(n)}>
                  Remove
                </button>
              )}
            </div>
          </div>
        );
      })}
      {list.length === 0 && <p className="mu" style={{ margin: 0 }}>{filter === "open" ? "No open follow-ups." : "No notes yet."}</p>}
    </div>
  );
}

function EditClientModal({ client, onClose, onSaved }: { client: ClientCard; onClose: () => void; onSaved: (c: ClientCard) => void }) {
  const [f, setF] = useState({
    type: client.type,
    companyName: client.companyName,
    ownerName: client.ownerName,
    email: client.email,
    whatsapp: client.whatsapp,
    phone: client.phone,
    assistantName: client.assistantName,
    assistantEmail: client.assistantEmail,
    documentsTo: client.documentsTo,
    streetAddress: client.streetAddress,
    cityPostalCountry: client.cityPostalCountry,
    vatNumber: client.vatNumber,
    preferredJetCategory: client.preferredJetCategory || "any",
    tags: (client.tags || []).join(", ")
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f, v: string) => {
    setF((p) => ({ ...p, [k]: v }));
    setError("");
  };
  const save = async () => {
    setSaving(true);
    try {
      const res = await api.curator.updateClient(client.id, { ...f, tags: f.tags.split(",").map((t) => t.trim()).filter(Boolean) });
      toast("Client details saved.");
      onSaved(res.data);
    } catch (e: any) {
      setError(e?.message || "Could not save.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title="Edit client" onClose={onClose} width="max-w-2xl">
      <div style={{ display: "grid", gap: 12 }}>
        <div className="seg" style={{ alignSelf: "start", width: "fit-content" }}>
          {(["company", "person"] as const).map((k) => (
            <button key={k} type="button" className={f.type === k ? "on" : ""} onClick={() => set("type", k)}>
              {k === "company" ? "Company" : "Person"}
            </button>
          ))}
        </div>
        {f.type === "company" && (
          <div>
            <label className="f">Company</label>
            <input className="in" value={f.companyName} onChange={(e) => set("companyName", e.target.value)} />
          </div>
        )}
        <div>
          <span className="f">{f.type === "company" ? "Authorised owner" : "Name"}</span>
          <NameFields value={f.ownerName} onChange={(full) => set("ownerName", full)} inputClassName="in" labelClassName="f" />
        </div>
        <div className="grid3">
          <div>
            <label className="f">Email</label>
            <input type="email" className="in" value={f.email} onChange={(e) => set("email", e.target.value)} />
          </div>
          <div>
            <label className="f">WhatsApp</label>
            <PhoneInput value={f.whatsapp} onChange={(v) => set("whatsapp", v)} />
          </div>
          <div>
            <label className="f">Other phone</label>
            <input className="in" value={f.phone} onChange={(e) => set("phone", e.target.value)} />
          </div>
        </div>
        <div>
          <span className="f">Assistant</span>
          <NameFields value={f.assistantName} onChange={(full) => set("assistantName", full)} inputClassName="in" labelClassName="f" required={false} />
        </div>
        <div className="grid3">
          <div>
            <label className="f">Assistant email</label>
            <input type="email" className="in" value={f.assistantEmail} onChange={(e) => set("assistantEmail", e.target.value)} />
          </div>
          <div>
            <label className="f">Documents go to</label>
            <select className="in" value={f.documentsTo} onChange={(e) => set("documentsTo", e.target.value)}>
              <option value="owner">Owner</option>
              <option value="assistant">Assistant</option>
              <option value="owner and assistant">Owner and assistant</option>
            </select>
          </div>
          <div>
            <label className="f">Preferred aircraft</label>
            <select className="in" value={f.preferredJetCategory} onChange={(e) => set("preferredJetCategory", e.target.value)}>
              {(JET_CATEGORIES.includes(f.preferredJetCategory) ? JET_CATEGORIES : [...JET_CATEGORIES, f.preferredJetCategory]).map((j) => (
                <option key={j} value={j}>
                  {j === "any" ? "Any" : j}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid3">
          <div>
            <label className="f">Street address</label>
            <input className="in" value={f.streetAddress} onChange={(e) => set("streetAddress", e.target.value)} />
          </div>
          <div>
            <label className="f">City, postcode, country</label>
            <input className="in" value={f.cityPostalCountry} onChange={(e) => set("cityPostalCountry", e.target.value)} />
          </div>
          <div>
            <label className="f">VAT / tax number</label>
            <input className="in" value={f.vatNumber} onChange={(e) => set("vatNumber", e.target.value)} />
          </div>
        </div>
        <div>
          <label className="f">Tags (comma separated)</label>
          <input className="in" value={f.tags} onChange={(e) => set("tags", e.target.value)} placeholder="e.g. repeat, family office, summer Med" />
        </div>
        {error && <div className="pill bad" style={{ whiteSpace: "normal" }}>{error}</div>}
        <div className="acts" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn p" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function PersonModal({ client, person, onClose, onSaved }: { client: ClientCard; person: Partial<Person>; onClose: () => void; onSaved: (c: ClientCard) => void }) {
  const [f, setF] = useState({
    name: person.name || "",
    role: person.role || "Assistant",
    email: person.email || "",
    phone: person.phone || "",
    canBook: !!person.canBook,
    canApprove: !!person.canApprove,
    receivesDocuments: !!person.receivesDocuments,
    note: person.note || ""
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f, v: any) => {
    setF((p) => ({ ...p, [k]: v }));
    setError("");
  };
  const save = async () => {
    if (!f.name.trim()) return setError("Add the person’s name.");
    if (!f.email.trim() && !f.phone.trim()) return setError("Add an email or a phone number.");
    setSaving(true);
    try {
      const res = person.id ? await api.curator.updateClientPerson(client.id, person.id, f) : await api.curator.addClientPerson(client.id, f);
      toast(person.id ? `${f.name} updated.` : `${f.name} added to the account.`);
      onSaved(res.data);
    } catch (e: any) {
      setError(e?.message || "Could not save.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={person.id ? "Edit authorised person" : "Add authorised person"} onClose={onClose} width="max-w-xl">
      <div style={{ display: "grid", gap: 12 }}>
        <NameFields value={f.name} onChange={(full) => set("name", full)} inputClassName="in" labelClassName="f" />
        <div className="grid3">
          <div>
            <label className="f">Role</label>
            <select className="in" value={f.role} onChange={(e) => set("role", e.target.value)}>
              {client.personRoles.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="f">Email</label>
            <input type="email" className="in" value={f.email} onChange={(e) => set("email", e.target.value)} />
          </div>
          <div>
            <label className="f">Phone / WhatsApp</label>
            <input className="in" value={f.phone} onChange={(e) => set("phone", e.target.value)} />
          </div>
        </div>
        <div className="acts">
          <label className="s" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={f.canBook} onChange={(e) => set("canBook", e.target.checked)} /> May request and book trips
          </label>
          <label className="s" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={f.canApprove} onChange={(e) => set("canApprove", e.target.checked)} /> May approve quotes and sign
          </label>
          <label className="s" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={f.receivesDocuments} onChange={(e) => set("receivesDocuments", e.target.checked)} /> Receives documents
          </label>
        </div>
        <div>
          <label className="f">Note</label>
          <input className="in" value={f.note} onChange={(e) => set("note", e.target.value)} placeholder="e.g. only for European trips" />
        </div>
        {error && <div className="pill bad" style={{ whiteSpace: "normal" }}>{error}</div>}
        <div className="acts" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn p" onClick={save} disabled={saving}>
            {saving ? "Saving…" : person.id ? "Save" : "Add person"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function PreferencesModal({ client, onClose, onSaved }: { client: ClientCard; onClose: () => void; onSaved: (c: ClientCard) => void }) {
  const [prefs, setPrefs] = useState<Record<string, string>>(() => Object.fromEntries(PREF_FIELDS.map((f) => [f.key, (client.preferences || {})[f.key] || ""])));
  const [dates, setDates] = useState(client.keyDates.length ? client.keyDates : []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    const bad = dates.find((d) => (d.label.trim() && !d.date) || (!d.label.trim() && d.date));
    if (bad) return setError("Each date needs a label and a date.");
    setSaving(true);
    try {
      const res = await api.curator.updateClient(client.id, { preferences: prefs, keyDates: dates.filter((d) => d.label.trim() && d.date) });
      toast("Preferences saved.");
      onSaved(res.data);
    } catch (e: any) {
      setError(e?.message || "Could not save.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title="Preferences and key dates" onClose={onClose} width="max-w-2xl">
      <div style={{ display: "grid", gap: 10 }}>
        {PREF_FIELDS.map((f) => (
          <div key={f.key}>
            <label className="f">{f.label}</label>
            <input className="in" value={prefs[f.key]} placeholder={f.ph} onChange={(e) => setPrefs((p) => ({ ...p, [f.key]: e.target.value }))} />
          </div>
        ))}
        <div>
          <span className="f">Key dates (birthdays, anniversaries, recurring trips)</span>
          {dates.map((d, i) => (
            <div className="acts" key={d.id} style={{ marginBottom: 6 }}>
              <input className="in" style={{ flex: 1 }} value={d.label} placeholder="e.g. Mrs Ade's birthday" onChange={(e) => setDates((l) => l.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <input type="date" className="in" style={{ width: 160 }} value={d.date} onChange={(e) => setDates((l) => l.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} />
              <button type="button" className="btn sm ghost" onClick={() => setDates((l) => l.filter((_, j) => j !== i))}>
                Remove
              </button>
            </div>
          ))}
          <button type="button" className="btn sm" onClick={() => setDates((l) => [...l, { id: `kd-${Date.now().toString(36)}`, label: "", date: "" }])}>
            + Add date
          </button>
        </div>
        {error && <div className="pill bad" style={{ whiteSpace: "normal" }}>{error}</div>}
        <div className="acts" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn p" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
