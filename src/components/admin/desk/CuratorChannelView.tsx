"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, type CuratorChannel, type StaffRow, type IntroScan } from "@/lib/api";
import { IntroCards } from "@/components/ui/IntroCards";
import { useAviation } from "@/lib/aviationContext";
import { toast } from "@/components/ui/Toaster";
import { Ref, inChannel } from "@/components/ui/proto";
import CuratorInboxPanel from "@/components/admin/CuratorInboxPanel";
import { DeskModal, deskBtn, deskGhostBtn, deskField, deskLabel, eur, shortDate } from "./deskUi";

type Tab = "waiting" | "introductions" | "requests" | "quotes" | "trips" | "messages" | "documents" | "earnings";

/**
 * Desk · Curator channel (build pack §8): everything of one Curator in one place.
 * Header with tier, city, owner and stand-in; tabs for what is waiting, their requests, quotes, trips,
 * messages, documents and earnings. Introductions shows for Patrons only.
 */
export default function CuratorChannelView({ id }: { id: string }) {
  const router = useRouter();
  const { role } = useAviation();
  const [data, setData] = useState<CuratorChannel | null>(null);
  const [error, setError] = useState<{ text: string; notYours?: boolean } | null>(null);
  const [tab, setTab] = useState<Tab>("waiting");
  const [editing, setEditing] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [introBusy, setIntroBusy] = useState("");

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
  // Two tiers: a Patron has the card and introductions, a Curator does not
  const founding = Boolean(c?.isPatron || c?.tier === "Patron");

  const tabs = useMemo(() => {
    if (!data) return [];
    const list: { key: Tab; label: string; count?: number; red?: boolean }[] = [
      { key: "waiting", label: "Waiting on you", count: data.waiting.length, red: data.waiting.some((w) => w.tone === "bad") }
    ];
    if (founding) list.push({ key: "introductions", label: "Introductions", count: (data.introductions?.scans || []).filter((x) => x.status === "new").length });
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
      <div className="card">
        {error.text}{" "}
        {!error.notYours && (
          <span className="link" onClick={load}>
            Try again
          </span>
        )}
      </div>
    );
  }
  if (!data || !c) return <p className="mu">Loading…</p>;

  const waitingAction = (href: string) =>
    href === "messages" || href === "introductions" ? go(href as Tab) : router.push(inChannel(href, c.id));
  const setIntroStatus = async (sc: IntroScan, status: IntroScan["status"]) => {
    let ref: string | undefined;
    if (status === "request") {
      const r = window.prompt(`Request reference for ${sc.client} (optional, e.g. REQ-AB1234)`, "");
      if (r === null) return;
      ref = r.trim();
    }
    setIntroBusy(sc.id);
    try {
      await api.curators.introUpdate(sc.id, status, ref);
      toast(status === "contacted" ? `${sc.client} marked contacted.` : status === "request" ? "Marked as a request." : "Introduction closed.");
      load();
    } catch (err: any) {
      toast(err?.message || "Could not save.", "error");
    } finally {
      setIntroBusy("");
    }
  };
  const first = c.name.split(" ")[0];
  const initials = c.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
  const since = c.since ? new Date(c.since).toLocaleDateString("en-GB", { month: "short", year: "numeric" }) : "";
  const active = tabs.some((t) => t.key === tab) ? tab : "waiting";
  // A request that has been quoted leaves Requests and is followed on Quotes (or Trips once booked),
  // so Requests only lists what still needs work. A quoted request whose quote is not listed (older data)
  // stays reachable from the Quotes tab.
  const tokenOfRef = (ref: string) => String(ref || "").split("-")[1] || "";
  const openRequests = data.requests.filter((r) => r.status !== "Quoted");
  const listedTokens = new Set([...data.quotes.map((q) => tokenOfRef(q.ref)), ...data.trips.map((t) => t.token)]);
  const quotedNotListed = data.requests.filter((r) => r.status === "Quoted" && !listedTokens.has(tokenOfRef(r.ref)));

  return (
    <div className="card">
      <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
        <div className="av" style={{ width: 48, height: 48, fontSize: 15 }}>
          {initials}
        </div>
        <div style={{ flex: 1, minWidth: 240 }}>
          <div style={{ fontSize: 20, fontWeight: 600 }}>
            {c.name}{" "}
            {!c.active ? <span className="pill gr">Inactive</span> : c.signed ? null : <span className="pill warn">Practice account · agreement not signed</span>}
          </div>
          <div className="s">
            {[founding ? "Patron" : "Curator", c.city, since ? `since ${since}` : ""].filter(Boolean).join(" · ")}
            {" · owner "}
            {c.owner ? String(c.owner.name).split(" ")[0] : "not assigned"}
            {c.owner?.away ? " (away)" : ""}
            {", stand-in "}
            {c.standin ? String(c.standin.name).split(" ")[0] : "none"}
            {(role === "super_admin" || role === "admin") && (
              <>
                {" · "}
                <span className="link" onClick={() => setEditing(true)}>
                  {role === "super_admin" ? "reassign" : "edit"}
                </span>
              </>
            )}
          </div>
        </div>
        <div className="acts">
          {(role === "super_admin" || role === "admin") && (
            <button type="button" className="btn" onClick={() => setTopUpOpen(true)}>
              Top up tokens
            </button>
          )}
          <button type="button" className="btn" onClick={() => go("messages")}>
            Message
          </button>
          <Link className="btn p" href={`/quotes/new?curator=${encodeURIComponent(c.email)}&curatorName=${encodeURIComponent(c.name)}`}>
            New quote
          </Link>
        </div>
      </div>

      <div className="tabs">
        {tabs.map((t) => (
          <a key={t.key} className={t.key === active ? "on" : ""} href={`#${t.key}`} onClick={(e) => { e.preventDefault(); go(t.key); }}>
            {t.label}
            {t.count ? <span className={t.red ? "b red" : "b"}>{t.count}</span> : null}
          </a>
        ))}
      </div>

      {active === "waiting" &&
        (data.waiting.length ? (
          data.waiting.map((w, i) => (
            <div className="row" key={i}>
              <div style={{ minWidth: 0 }}>
                <span className={`pill ${PILL_TONE[w.tone] || "gr"}`}>{w.kind}</span>
                <div style={{ marginTop: 4 }}>{w.detail}</div>
              </div>
              <button type="button" className="btn p sm" onClick={() => waitingAction(w.href)}>
                {w.action}
              </button>
            </div>
          ))
        ) : (
          <p className="s">Nothing waiting on you from {first}.</p>
        ))}

      {active === "introductions" &&
        (data.introductions ? (
          <IntroCards
            code={data.introductions.code}
            scans={data.introductions.scans}
            onStatus={setIntroStatus}
            busy={introBusy}
            rules={data.introductions.rules || null}
            onSaveRules={async (rules) => {
              const res = await api.curators.update(c.id, { introRules: { window: rules.window, rescan: rules.rescan, goesTo: rules.goesTo } });
              toast(res.data.changed ? `Introduction rules for ${c.name} saved.` : "Nothing changed.", res.data.changed ? "success" : "info");
              load();
            }}
          />
        ) : (
          <p className="s">Introductions are for Patrons.</p>
        ))}

      {active === "requests" &&
        (openRequests.length ? (
          <table>
            <thead>
              <tr>
                <th>Request</th>
                <th>Route</th>
                <th>Dates</th>
                <th>Pax</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {openRequests.map((r) => (
                <tr key={r.ref + r.id} className="cl" onClick={() => router.push(inChannel(r.href, c.id))}>
                  <td><Ref value={r.ref} /></td>
                  <td>{r.route}</td>
                  <td>{r.date}</td>
                  <td>{r.pax || "—"}</td>
                  <td>
                    <span className={`pill ${r.status === "New" ? "inf" : r.status === "Declined" ? "bad" : "gr"}`}>{r.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="s">No open requests. Quoted requests are on the Quotes tab.</p>
        ))}

      {active === "quotes" &&
        (data.quotes.length || quotedNotListed.length ? (
          <table>
            <thead>
              <tr>
                <th>Quote</th>
                <th>Route</th>
                <th>Kind</th>
                <th>Status</th>
                <th style={{ textAlign: "right" }}>From</th>
              </tr>
            </thead>
            <tbody>
              {data.quotes.map((q) => (
                <tr key={q.ref} className="cl" onClick={() => router.push(inChannel(q.href, c.id))}>
                  <td><Ref value={q.ref} /></td>
                  <td>{q.route}</td>
                  <td>{q.kind || "Single"}</td>
                  <td>
                    <span className={`pill ${quoteTone(q.state)}`}>{q.state === "Sent" ? (q.kind && q.kind !== "Single" ? "Sent · awaiting choice" : "Sent") : q.state}</span>
                  </td>
                  <td style={{ textAlign: "right" }}>{eur(q.from ?? q.total, q.currency)}</td>
                </tr>
              ))}
              {quotedNotListed.map((r) => (
                <tr key={`rq-${r.ref}${r.id}`} className="cl" onClick={() => router.push(inChannel(r.href, c.id))}>
                  <td><Ref value={r.ref} /></td>
                  <td>{r.route}</td>
                  <td>—</td>
                  <td>
                    <span className="pill gr">Quoted</span>
                  </td>
                  <td style={{ textAlign: "right" }}>—</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="s">No open quotes.</p>
        ))}

      {active === "trips" &&
        (data.trips.length ? (
          <table>
            <thead>
              <tr>
                <th>Trip</th>
                <th>Route</th>
                <th>First flight</th>
                <th>Status</th>
                <th style={{ textAlign: "right" }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {data.trips.map((t) => (
                <tr key={t.ref} className="cl" onClick={() => router.push(inChannel(t.href, c.id))}>
                  <td><Ref value={t.ref} /></td>
                  <td>{t.route}</td>
                  <td>{t.firstFlight || "—"}</td>
                  <td>
                    <span className={`pill ${tripTone(t.status)}`}>{t.status}</span>
                  </td>
                  <td style={{ textAlign: "right" }}>{eur(t.total, t.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="s">No trips yet.</p>
        ))}

      {active === "messages" && <CuratorInboxPanel onlyEmail={c.email} onUnread={() => undefined} />}

      {active === "documents" &&
        (data.documents.length ? (
          <table>
            <thead>
              <tr>
                <th>Document</th>
                <th>Type</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {data.documents.map((d) => (
                <tr key={d.ref} className="cl" onClick={() => router.push(d.href)}>
                  <td><Ref value={d.ref} /></td>
                  <td>{d.type}</td>
                  <td>{shortDate(d.date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="s">No documents yet.</p>
        ))}

      {active === "earnings" && (
        <div className="grid3">
          <div className="stat">
            <span className="s">Earned this year</span>
            <b>{eur(data.earnings.earnedThisYear, data.earnings.currency)}</b>
          </div>
          <div className="stat">
            <span className="s">Due after flights</span>
            <b>{eur(data.earnings.dueAfterFlights, data.earnings.currency)}</b>
          </div>
          <div className="stat">
            <span className="s">Tokens</span>
            <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
              <b>{c.tokens}</b>
              {(role === "super_admin" || role === "admin") && (
                <button type="button" className="link" style={{ fontSize: 12 }} onClick={() => setTopUpOpen(true)}>
                  Top up
                </button>
              )}
            </div>
          </div>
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

      {topUpOpen && (
        <TopUpTokensModal
          curator={c}
          onClose={() => setTopUpOpen(false)}
          onSaved={() => {
            setTopUpOpen(false);
            load();
          }}
        />
      )}
    </div>
  );
}

const PILL_TONE: Record<string, string> = { bad: "bad", warn: "warn", info: "inf" };
const quoteTone = (state: string) =>
  /recheck|to confirm/i.test(state) ? "bad" : /agreement/i.test(state) ? "warn" : /closed/i.test(state) ? "gr" : /booked/i.test(state) ? "ok" : "inf";
const tripTone = (status: string) => (/^paid|flown/i.test(status) ? "ok" : /cancel|overdue/i.test(status) ? "bad" : /await|part/i.test(status) ? "warn" : "gr");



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
              {["Patron", "Curator"].map((t) => (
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
              <p className="mu col-span-2" style={{ margin: 0 }}>
                Reassigning moves all open work with the Curator. History keeps the names of who did what. The change is logged.
              </p>
            </>
          )}
        </div>
        {error && <div className="s" style={{ color: "var(--red)" }}>{error}</div>}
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

function TopUpTokensModal({
  curator,
  onClose,
  onSaved
}: {
  curator: CuratorChannel["curator"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [tokens, setTokens] = useState("5");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    const n = Math.round(Number(tokens));
    if (!Number.isFinite(n) || n <= 0 || n > 1000) {
      setError("Enter a number between 1 and 1000.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await api.curators.topUp(curator.id, { tokens: n, reason: reason.trim() || undefined });
      toast(`Added ${n} token${n === 1 ? "" : "s"} to ${curator.name} (balance ${res.data?.tokens ?? ""}).`, "success");
      onSaved();
    } catch (err: any) {
      setError(err?.message || "Tokens could not be added.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <DeskModal title={`Top up tokens · ${curator.name}`} onClose={onClose}>
      <div className="space-y-3">
        <p className="mu" style={{ margin: 0 }}>
          Current balance: <b>{curator.tokens}</b> token{curator.tokens === 1 ? "" : "s"}. Added tokens never expire.
        </p>
        <div className="grid grid-cols-1 gap-3">
          <label>
            <span className={deskLabel}>Tokens to add</span>
            <input
              type="number"
              min={1}
              max={1000}
              className={deskField}
              value={tokens}
              onChange={(e) => setTokens(e.target.value)}
            />
          </label>
          <label>
            <span className={deskLabel}>Note (optional)</span>
            <input
              className={deskField}
              placeholder="e.g. Goodwill allowance or onboarding"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        </div>
        {error && <div className="s" style={{ color: "var(--red)" }}>{error}</div>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={deskGhostBtn} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={deskBtn} onClick={submit} disabled={busy}>
            {busy ? "Adding…" : "Add tokens"}
          </button>
        </div>
      </div>
    </DeskModal>
  );
}
