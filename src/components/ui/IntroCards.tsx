"use client";

import React, { useEffect, useState } from "react";
import type { IntroRules, IntroScan } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";

/**
 * Patron introductions (prototype introTab): the card with its code, the Patron's introduction rules, and the scan
 * log with bookings left in each window. Used on the Patron's Introductions page and in the desk's Curator channel
 * (where `onStatus` lets the desk mark an introduction handled and `onSaveRules` changes the rules for this Patron).
 */
const DEFAULT_RULES: IntroRules = { window: 3, rescan: "fresh", goesTo: "desk" };
const rulesText = (r: IntroRules) => ({
  window: r.windowText || `First ${r.window} booking${r.window === 1 ? "" : "s"} per introduced client`,
  rescan: r.rescanText || (r.rescan === "continue" ? "Continues the same window" : `Starts a fresh ${r.window}`),
  goesTo: r.goesToText || (r.goesTo === "curator" ? "The Patron" : "The desk")
});

export function IntroCards({
  code,
  scans,
  onStatus,
  busy,
  rules,
  onSaveRules
}: {
  code: string;
  scans: IntroScan[];
  onStatus?: (s: IntroScan, status: IntroScan["status"]) => void;
  busy?: string;
  rules?: IntroRules | null;
  onSaveRules?: (r: IntroRules) => Promise<void>;
}) {
  const current: IntroRules = { ...DEFAULT_RULES, ...(rules || {}) };
  const text = rulesText(current);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<IntroRules>(current);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!editing) setDraft({ window: current.window, rescan: current.rescan, goesTo: current.goesTo });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, current.window, current.rescan, current.goesTo]);
  const saveRules = async () => {
    if (!onSaveRules) return;
    const n = Math.floor(Number(draft.window));
    if (!(n >= 1 && n <= 50)) {
      toast("The commission window is between 1 and 50 bookings.", "error");
      return;
    }
    setSaving(true);
    try {
      await onSaveRules({ window: n, rescan: draft.rescan, goesTo: draft.goesTo });
      setEditing(false);
    } catch (err: any) {
      toast(err?.message || "The rules could not be saved.", "error");
    } finally {
      setSaving(false);
    }
  };
  const link = typeof window !== "undefined" && code ? `${window.location.origin}/scan/${code}` : code ? `/scan/${code}` : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast("Scan link copied.");
    } catch {
      toast("Copy did not work. Select the link and copy it.", "error");
    }
  };
  const when = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const today = new Date();
    return d.toDateString() === today.toDateString()
      ? `Today ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
      : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  };
  const outcome = (s: IntroScan) =>
    s.status === "new" ? (
      <span className="pill warn">{s.source === "scan" ? "Scanned · desk to call" : "Introduced · desk to call"}</span>
    ) : s.status === "contacted" ? (
      <span className="pill inf">Contacted</span>
    ) : s.status === "request" ? (
      <span className="pill ok">Request made</span>
    ) : (
      <span className="pill gr">Closed</span>
    );

  return (
    <>
      <div className="grid2">
        <div className="card">
          <h2>Card and code</h2>
          <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
            <div
              aria-hidden
              style={{ width: 110, height: 110, flex: "none", background: "repeating-linear-gradient(45deg,#16202b 0 6px,#fff 6px 12px)", borderRadius: 8, border: "1px solid var(--line)" }}
            />
            <div style={{ minWidth: 0 }}>
              <div className="m" style={{ fontSize: 18 }}>
                {code || "—"}
              </div>
              <div className="mu">Code refreshes after every scan</div>
              <div className="mu">Scan opens the &ldquo;send me to the desk&rdquo; page</div>
              {code && (
                <div style={{ marginTop: 6, display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <span className="link" onClick={copy}>
                    Copy scan link
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <h2 style={{ margin: 0 }}>Introduction rules</h2>
            {onSaveRules && !editing ? (
              <button type="button" className="btn sm" onClick={() => setEditing(true)}>
                Edit
              </button>
            ) : null}
          </div>
          {editing ? (
            <div style={{ marginTop: 10 }}>
              <div className="row" style={{ alignItems: "center" }}>
                <span>Commission window</span>
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  First
                  <input
                    className="in"
                    type="number"
                    min={1}
                    max={50}
                    value={draft.window}
                    onChange={(e) => setDraft((d) => ({ ...d, window: Number(e.target.value) }))}
                    style={{ width: 70 }}
                  />
                  bookings per client
                </span>
              </div>
              <div className="row" style={{ alignItems: "center" }}>
                <span>Rescan</span>
                <select className="in" style={{ width: "auto" }} value={draft.rescan} onChange={(e) => setDraft((d) => ({ ...d, rescan: e.target.value as IntroRules["rescan"] }))}>
                  <option value="fresh">Starts a fresh window</option>
                  <option value="continue">Continues the same window</option>
                </select>
              </div>
              <div className="row" style={{ alignItems: "center" }}>
                <span>Requests go to</span>
                <select className="in" style={{ width: "auto" }} value={draft.goesTo} onChange={(e) => setDraft((d) => ({ ...d, goesTo: e.target.value as IntroRules["goesTo"] }))}>
                  <option value="desk">The desk</option>
                  <option value="curator">The Patron</option>
                </select>
              </div>
              <div className="mu" style={{ margin: "6px 0 10px" }}>
                The terms agreed with this Patron. New introductions follow them; earlier ones keep the rules they were made under.
              </div>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button type="button" className="btn sm" onClick={() => setEditing(false)} disabled={saving}>
                  Cancel
                </button>
                <button type="button" className="btn p sm" onClick={saveRules} disabled={saving}>
                  {saving ? "Saving…" : "Save rules"}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="row">
                <span>Commission window</span>
                <span>{text.window}</span>
              </div>
              <div className="row">
                <span>Rescan</span>
                <span>{text.rescan}</span>
              </div>
              <div className="row">
                <span>Requests go to</span>
                <span>{text.goesTo}</span>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="card">
        <h2>Card scans and introductions</h2>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Client</th>
              <th>Outcome</th>
              <th>Reference</th>
              <th>Window</th>
              {onStatus ? <th /> : null}
            </tr>
          </thead>
          <tbody>
            {scans.length === 0 && (
              <tr>
                <td colSpan={onStatus ? 6 : 5} className="s">
                  No scans or introductions yet.
                </td>
              </tr>
            )}
            {scans.map((s) => (
              <tr key={s.id}>
                <td>{when(s.at)}</td>
                <td>
                  {s.client}
                  <div className="mu">{[s.phone, s.email, s.need ? `“${s.need}”` : ""].filter(Boolean).join(" · ")}</div>
                </td>
                <td>{outcome(s)}</td>
                <td className="m">{s.requestRef || s.code || "—"}</td>
                <td>
                  {s.bookingsLeft} of 3 bookings left
                </td>
                {onStatus ? (
                  <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                    {s.status === "new" && (
                      <button type="button" className="btn p sm" disabled={busy === s.id} onClick={() => onStatus(s, "contacted")}>
                        Contacted
                      </button>
                    )}
                    {s.status === "contacted" && (
                      <span style={{ display: "inline-flex", gap: 6 }}>
                        <button type="button" className="btn sm" disabled={busy === s.id} onClick={() => onStatus(s, "request")}>
                          Request made
                        </button>
                        <button type="button" className="btn sm ghost" disabled={busy === s.id} onClick={() => onStatus(s, "closed")}>
                          Close
                        </button>
                      </span>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
