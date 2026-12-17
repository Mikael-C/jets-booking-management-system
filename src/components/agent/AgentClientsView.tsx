"use client";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "@/components/ui/Toaster";
import { api } from "@/lib/api";
import { Badge, GoldButton, LoadState, Modal, PageTitle, cardCls, fieldCls, goldLinkCls, labelCls, tdCls, thCls, useLoad } from "./curatorUi";
import NameFields from "@/components/ui/NameFields";
import PhoneInput from "@/components/ui/PhoneInput";

export interface CuratorClient {
  id: string;
  name: string;
  type: "Company" | "Person";
  authorisedPerson: string;
  assistant: string;
  email: string;
  whatsapp: string;
  documentsTo: string;
  trips: number;
  requests: number;
  lastTrip: string;
  missingPassports: number;
  linked: boolean;
  people?: number;
  followUps?: number;
}

/** Add client: company or person, authorised owner, assistant (optional), email, WhatsApp. */
export function AddClientModal({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const [type, setType] = useState<"company" | "person">("company");
  const [form, setForm] = useState({ companyName: "", ownerName: "", assistantName: "", assistantEmail: "", email: "", whatsapp: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existing, setExisting] = useState<{ id: string; name: string } | null>(null);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await api.curator.addClient({ type, ...form });
      toast(`${type === "company" ? form.companyName : form.ownerName} added to your clients.`);
      onSaved(res.data.id);
    } catch (err: any) {
      if (err?.code === "EXISTS" && err?.data?.client) setExisting(err.data.client);
      else if (err?.code === "ALREADY_YOURS" && err?.data?.client) onSaved(err.data.client.id);
      else setError(err?.message || "The client could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const link = async () => {
    if (!existing) return;
    setSaving(true);
    try {
      await api.curator.linkClient(existing.id);
      toast(`${existing.name} linked to your clients.`);
      onSaved(existing.id);
    } catch (err: any) {
      setError(err?.message || "The client could not be linked.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Add client" onClose={onClose} width="max-w-xl">
      {existing ? (
        <div className="space-y-4">
          <p className="text-[15px] text-white m-0">
            The desk already has <strong>{existing.name}</strong> with this email. Link them to your list instead of creating a copy.
          </p>
          <div className="flex gap-3 justify-end">
            <button type="button" onClick={() => setExisting(null)} className="text-[15px] text-[#93A1B5] hover:text-white px-3">
              Back
            </button>
            <GoldButton onClick={link} disabled={saving}>
              {saving ? "Linking…" : "Link to my clients"}
            </GoldButton>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex gap-2">
            {(["company", "person"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setType(k)}
                className={`px-4 py-2 rounded-full text-[14px] font-semibold border ${
                  type === k ? "bg-[#C9A24A] border-[#C9A24A] text-[#0B121C]" : "border-[#2A3749] text-[#D5DCE5]"
                }`}
              >
                {k === "company" ? "Company" : "Person"}
              </button>
            ))}
          </div>
          {type === "company" && (
            <div>
              <label className={labelCls}>Company</label>
              <input className={fieldCls} value={form.companyName} onChange={(e) => set("companyName", e.target.value)} />
            </div>
          )}
          <div>
            {type === "company" && <div className={labelCls}>Authorised owner</div>}
            <NameFields value={form.ownerName} onChange={(full) => set("ownerName", full)} inputClassName={fieldCls} labelClassName={labelCls} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Email</label>
              <input type="email" className={fieldCls} value={form.email} onChange={(e) => set("email", e.target.value)} />
            </div>
            <div>
              <label className={labelCls}>WhatsApp</label>
              <PhoneInput className={fieldCls} value={form.whatsapp} onChange={(v) => set("whatsapp", v)} />
            </div>
          </div>
          <div>
            <div className={labelCls}>Assistant (optional)</div>
            <NameFields value={form.assistantName} onChange={(full) => set("assistantName", full)} inputClassName={fieldCls} labelClassName={labelCls} required={false} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Assistant email (optional)</label>
              <input type="email" className={fieldCls} value={form.assistantEmail} onChange={(e) => set("assistantEmail", e.target.value)} />
            </div>
          </div>
          {error && <div className="text-[14px] text-[#F08C8C]">{error}</div>}
          <div className="flex justify-end">
            <GoldButton onClick={save} disabled={saving}>
              {saving ? "Saving…" : "Add client"}
            </GoldButton>
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function AgentClientsView() {
  const { data, error, loading, reload } = useLoad<CuratorClient[]>(() => api.curator.clients(), []);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data || []).filter((c) => !q || [c.name, c.authorisedPerson, c.assistant, c.email].some((v) => String(v || "").toLowerCase().includes(q)));
  }, [data, search]);

  return (
    <div>
      <div className="ph">
        <h1>Clients</h1>
        <div className="acts">
          <input className="in" style={{ width: 220 }} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search clients" />
          <button type="button" className="btn p" onClick={() => setAdding(true)}>
            Add client
          </button>
        </div>
      </div>

      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : (
        <div className="card" style={{ padding: "4px 8px" }}>
          <table>
            <thead>
              <tr>
                <th>Client</th>
                <th>Authorised person</th>
                <th>Trips</th>
                <th>Passports</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="s">
                    {search ? "No client matches." : "No clients yet. Add your first client."}
                  </td>
                </tr>
              )}
              {rows.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/agent/clients/${encodeURIComponent(c.id)}`} className="link">
                      {c.name}
                    </Link>
                    <div className="mu">{[c.type, c.lastTrip && c.lastTrip !== "—" ? `last trip ${c.lastTrip}` : ""].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td>
                    {c.authorisedPerson}
                    {c.people ? <div className="mu">+{c.people} authorised</div> : null}
                  </td>
                  <td>{c.trips}</td>
                  <td>{c.missingPassports ? <span className="pill warn">{c.missingPassports} missing</span> : <span className="pill ok">Complete</span>}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {c.followUps ? <span className="pill warn" style={{ marginRight: 10 }}>{c.followUps} follow-up{c.followUps === 1 ? "" : "s"}</span> : null}
                    <Link href={`/agent/clients/${encodeURIComponent(c.id)}`} className="link" style={{ marginRight: 12 }}>
                      Open
                    </Link>
                    <Link href={`/agent/requests/new?client=${encodeURIComponent(c.id)}`} className="link">
                      New request
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mu">Open a client to edit their details, add authorised persons, notes, follow-ups and preferences. Adding a client creates the account and its authorised person once. If the desk already has them, you are asked to link instead of creating a copy.</p>

      {adding && (
        <AddClientModal
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            reload();
          }}
        />
      )}
    </div>
  );
}
