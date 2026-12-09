"use client";

import React, { useState } from "react";
import { useAviation } from "@/lib/aviationContext";
import { CancellationFeeStep, type CuratorTierRow, type CuratorTokenRules } from "@/types/aviation";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";
import { DEFAULT_EXEMPT_WORDINGS } from "@/lib/priceEngine";
import {
  Building2,
  Percent,
  Landmark,
  FileText,
  CalendarX2,
  Coins,
  Clock,
  Bell,
  Users,
  History,
  MessageSquare,
  Check,
  Save,
  Plus,
  Trash2,
  AlertTriangle,
  CreditCard
} from "lucide-react";
import StatusPill from "@/components/ui/StatusPill";
import TaxRulesPanel from "@/components/admin/TaxRulesPanel";
import UsersOwnersPanel from "@/components/admin/desk/UsersOwnersPanel";
import AuditLogView from "@/components/admin/AuditLogView";
import MessagesAutomationsView from "@/components/admin/MessagesAutomationsView";

type SettingsTab =
  | "margin_tiers"
  | "pricing"
  | "company"
  | "bank_accounts"
  | "terms"
  | "cancellation"
  | "taxes"
  | "tokens"
  | "overdue"
  | "notifications"
  | "users"
  | "messages"
  | "activity";

type Section = "quotes" | "margins" | "curators" | "users" | "taxes" | "company" | "messages" | "notifications" | "activity";
const SECTIONS: { id: Section; label: string }[] = [
  { id: "quotes", label: "Quotes and validity" },
  { id: "margins", label: "Margin tiers" },
  { id: "curators", label: "Curators, tiers and tokens" },
  { id: "users", label: "Users, roles and owners" },
  { id: "taxes", label: "Taxes" },
  { id: "company", label: "Company and documents" },
  { id: "messages", label: "Messages and automations" },
  { id: "notifications", label: "Notifications" },
  { id: "activity", label: "Activity log" }
];
const SECTION_OF: Record<SettingsTab, Section> = {
  overdue: "quotes",
  margin_tiers: "margins",
  pricing: "margins",
  tokens: "curators",
  users: "users",
  taxes: "taxes",
  company: "company",
  bank_accounts: "company",
  terms: "company",
  cancellation: "company",
  messages: "messages",
  notifications: "notifications",
  activity: "activity"
};
// Sections with nothing to save (they save themselves)
const SELF_SAVING: Section[] = ["users", "taxes", "messages", "activity"];

const tierRangeLabel = (t: { minCost: number; maxCost: number | null }) => {
  const f = (n: number) => `€ ${Number(n).toLocaleString("en-GB")}`;
  if (t.maxCost === null || t.maxCost === undefined) return `Above ${f(t.minCost)}`;
  if (!t.minCost) return `Under ${f(t.maxCost)}`;
  return `${f(t.minCost)} – ${Number(t.maxCost).toLocaleString("en-GB")}`;
};

export default function SettingsView() {
  const { settings, updateSettings, users } = useAviation();
  const [section, setSection] = useState<Section>("quotes");
  React.useEffect(() => {
    const h = window.location.hash.replace("#", "");
    const legacy: Record<string, Section> = { tokens: "curators", margin_tiers: "margins", overdue: "quotes", pricing: "company", bank_accounts: "company", terms: "company", cancellation: "company" };
    if (SECTIONS.some((x) => x.id === h)) setSection(h as Section);
    else if (legacy[h]) setSection(legacy[h]);
  }, []);
  const go = (id: Section) => {
    setSection(id);
    try {
      window.history.replaceState(null, "", `#${id}`);
    } catch {
      // address stays
    }
  };
  // Each part of the old settings page now sits in one of the prototype's nine sections
  const inSec = (tab: SettingsTab) => SECTION_OF[tab] === section;
  const [localSettings, setLocalSettings] = useState(settings);
  const [isSaved, setIsSaved] = useState(false);

  // Sync if global settings change
  React.useEffect(() => {
    setLocalSettings(settings);
  }, [settings]);

  const quotes = { singleValidityHours: 48, optionsValidityHours: 24, maxOptions: 4, freeChangesBeforeSigning: 2, ...((localSettings as any).quotes || {}) };
  const setQuotes = (patch: Partial<typeof quotes>) => setLocalSettings({ ...(localSettings as any), quotes: { ...quotes, ...patch } });

  // Settings → Taxes · wordings for "Exempt this quote from all taxes"
  const [exemptDraft, setExemptDraft] = useState<string>(() => (((settings as any)?.taxExemptWordings as string[]) || DEFAULT_EXEMPT_WORDINGS).join("\n"));

  // Curator tier rules (same store as the Tier rules page)
  const [tierRows, setTierRows] = useState<CuratorTierRow[] | null>(null);
  const [tokenRules, setTokenRules] = useState<CuratorTokenRules | null>(null);
  const [tiersDirty, setTiersDirty] = useState(false);
  React.useEffect(() => {
    if (section !== "curators" || tierRows) return;
    api.curatorTiers
      .get()
      .then((r) => {
        setTierRows((r?.data?.tiers as CuratorTierRow[]) || []);
        setTokenRules((r?.data?.tokenRules as CuratorTokenRules) || null);
      })
      .catch(() => setTierRows([]));
  }, [section, tierRows]);
  const setTierRow = (i: number, patch: Partial<CuratorTierRow>) => {
    setTierRows((rows) => (rows || []).map((r, j) => (j === i ? { ...r, ...patch } : r)));
    setTiersDirty(true);
  };
  const setTokenRulesDirty = (v: CuratorTokenRules) => {
    setTokenRules(v);
    setTiersDirty(true);
  };

  const handleSave = () => {
    if (tiersDirty && tierRows) {
      api.curatorTiers
        .update({ tiers: tierRows, ...(tokenRules ? { tokenRules } : {}) })
        .then(() => setTiersDirty(false))
        .catch((err: any) => toast(err?.message || "The tier rules could not be saved.", "error"));
    }
    updateSettings(localSettings);
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2500);
  };

  return (
    <>
      <div className="ph">
        <h1>Settings</h1>
        <div className="acts">
          {!SELF_SAVING.includes(section) && (
            <button type="button" className="btn p" onClick={handleSave}>
              {isSaved ? "Saved" : "Save"}
            </button>
          )}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "240px minmax(0,1fr)", gap: 16, alignItems: "start" }}>
        <div className="card" style={{ padding: 8 }}>
          {SECTIONS.map((x) => (
            <div
              key={x.id}
              role="button"
              tabIndex={0}
              onClick={() => go(x.id)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && go(x.id)}
              style={{ padding: "9px 10px", borderRadius: 8, cursor: "pointer", background: section === x.id ? "#eef1f4" : undefined, fontWeight: section === x.id ? 500 : 400 }}
            >
              {x.label}
            </div>
          ))}
        </div>

        <div className="card settings-body">
          {section === "quotes" && (
            <>
              <h2>Quotes and validity</h2>
              <div className="grid3">
                <div>
                  <label className="f">Single quote valid for (hours)</label>
                  <input className="in" type="number" min={1} value={quotes.singleValidityHours} onChange={(e) => setQuotes({ singleValidityHours: Math.max(1, Number(e.target.value) || 48) })} />
                </div>
                <div>
                  <label className="f">Options quote valid for (hours)</label>
                  <input className="in" type="number" min={1} value={quotes.optionsValidityHours} onChange={(e) => setQuotes({ optionsValidityHours: Math.max(1, Number(e.target.value) || 24) })} />
                </div>
                <div>
                  <label className="f">Most options per quote</label>
                  <input className="in" type="number" min={2} max={6} value={quotes.maxOptions} onChange={(e) => setQuotes({ maxOptions: Math.max(2, Math.min(6, Number(e.target.value) || 4)) })} />
                </div>
              </div>
              <div className="row" style={{ marginTop: 12 }}>
                <span>When a client chooses an option</span>
                <span style={{ textAlign: "right" }}>Create next version with that option · task &ldquo;Recheck availability&rdquo; · agreement only after recheck</span>
              </div>
              <div className="row">
                <span>Free changes before signing</span>
                <input className="in" type="number" min={0} style={{ width: 90 }} value={quotes.freeChangesBeforeSigning} onChange={(e) => setQuotes({ freeChangesBeforeSigning: Math.max(0, Number(e.target.value) || 0) })} />
              </div>
            </>
          )}

          {section === "curators" && (
            <>
              <h2>Curators, tiers and tokens</h2>
              <table>
                <thead>
                  <tr>
                    <th>Tier</th>
                    <th>Requests go to</th>
                    <th>Mark-up range</th>
                    <th>Monthly tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {(tierRows || []).map((t, i) => (
                    <tr key={t.tier}>
                      <td>{t.tier}</td>
                      <td>
                        <input className="in" value={t.requestsRoutedTo} onChange={(e) => setTierRow(i, { requestsRoutedTo: e.target.value })} />
                      </td>
                      <td>
                        <input className="in" style={{ width: 110 }} value={t.markupRange} onChange={(e) => setTierRow(i, { markupRange: e.target.value })} />
                      </td>
                      <td>
                        <input className="in" type="number" min={0} style={{ width: 90 }} value={t.monthlyTokens} onChange={(e) => setTierRow(i, { monthlyTokens: Math.max(0, Number(e.target.value) || 0) })} />
                      </td>
                    </tr>
                  ))}
                  {!tierRows && (
                    <tr>
                      <td colSpan={4} className="s">
                        Loading the tier rules…
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              <div className="grid3" style={{ marginTop: 12 }}>
                <div>
                  <label className="f">Token price</label>
                  <input
                    className="in"
                    value={tokenRules ? `$${tokenRules.pricePerToken}` : ""}
                    onChange={(e) => tokenRules && setTokenRulesDirty({ ...tokenRules, pricePerToken: Number(e.target.value.replace(/[^0-9.]/g, "")) || 0 })}
                  />
                </div>
                <div>
                  <label className="f">Tokens per leg requested</label>
                  <input
                    className="in"
                    type="number"
                    min={0}
                    value={tokenRules ? parseInt(String(tokenRules.perRequest), 10) || 1 : ""}
                    onChange={(e) => {
                      const n = Math.max(0, Number(e.target.value) || 0);
                      if (tokenRules) setTokenRulesDirty({ ...tokenRules, perRequest: `${n} token${n === 1 ? "" : "s"} per leg` });
                    }}
                  />
                </div>
                <div>
                  <label className="f">Login access</label>
                  <input className="in" readOnly value="Only after the Curator agreement is signed" />
                </div>
              </div>
              <p className="s">
                Before signing, a Curator can get a practice account: sample data only, no real requests. Full tier rules, bundles and top-ups are on{" "}
                <a className="link" href="/curators/tiers">
                  Tier rules
                </a>
                .
              </p>
            </>
          )}

          {/* 1. Margin Tiers */}
          {section === "margins" && (
            <>
              <h2>Company margin tiers</h2>
              <div className="grid3">
                {localSettings.marginTiers.map((tier, idx) => (
                  <div key={tier.id}>
                    <label className="f">{tierRangeLabel(tier)}</label>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <input
                        className="in"
                        type="number"
                        min={0}
                        step={0.5}
                        value={tier.marginPercent}
                        onChange={(e) => {
                          const updated = [...localSettings.marginTiers];
                          updated[idx] = { ...tier, marginPercent: parseFloat(e.target.value) || 0 };
                          setLocalSettings({ ...localSettings, marginTiers: updated });
                        }}
                      />
                      <span className="s">%</span>
                    </div>
                  </div>
                ))}
              </div>
              <p className="s">Overrides on a quote are open to Super admin, Account manager and Finance. Every override is logged.</p>
            </>
          )}

          {/* Pricing & Card Fees */}
          {section === "margins" && (
            <details style={{ marginTop: 14 }}>
              <summary className="s" style={{ cursor: "pointer" }}>
                More · card fee and default currency
              </summary>
              <div style={{ marginTop: 12 }}>
                {inSec("pricing") && (
            <div className="space-y-5">
              <div>
                <h3 className="text-lg font-bold font-display text-[var(--ink)] m-0">
                  Payment Processing & Commercial Rules
                </h3>
                <p className="text-xs text-[var(--muted)]">
                  Payment gateway surcharges, credit card fees, and default accounting currency.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2 p-4 bg-[var(--paper)] border border-[var(--line)] rounded-lg flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <label className="block text-xs font-mono font-bold text-[var(--ink)]">
                      Card surcharge mode (pending legal review)
                    </label>
                    <p className="text-[12px] text-[var(--muted)] m-0 mt-1">
                      Off by default: no card surcharge. Client documents show one Charter price (bank transfer price + 3 %, rounded up to the next 100) and a lower Bank transfer price if full funds arrive within 48 hours of signature.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-mono font-bold text-[var(--ink)]">
                    <input
                      type="checkbox"
                      checked={Boolean(localSettings.pricing?.cardSurchargeMode)}
                      onChange={(e) => {
                        setLocalSettings({
                          ...localSettings,
                          pricing: {
                            ...(localSettings.pricing || { cardFeePercent: 3.5, defaultCurrency: "EUR" }),
                            cardSurchargeMode: e.target.checked
                          }
                        });
                      }}
                    />
                    {localSettings.pricing?.cardSurchargeMode ? "On · card surcharge" : "Off · Charter vs 48 h transfer price"}
                  </label>
                </div>

                <div className="p-4 bg-[var(--paper)] border border-[var(--line)] rounded-lg space-y-2">
                  <label className="block text-xs font-mono font-bold text-[var(--ink)]">
                    Credit Card Surcharge Fee (%)
                  </label>
                  <p className="text-[12px] text-[var(--muted)]">
                    Only used when Card surcharge mode is switched on above.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      step="0.1"
                      disabled={!localSettings.pricing?.cardSurchargeMode}
                      value={localSettings.pricing?.cardFeePercent ?? 3.5}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value) || 0;
                        setLocalSettings({
                          ...localSettings,
                          pricing: {
                            ...(localSettings.pricing || { defaultCurrency: "EUR" }),
                            cardFeePercent: val
                          }
                        });
                      }}
                      className="w-24 text-right font-mono text-base font-bold bg-[var(--card)] border border-[var(--line)] rounded p-2 text-[var(--ink)] disabled:opacity-50"
                    />
                    <span className="font-mono text-sm font-bold text-[var(--muted)]">% surcharge</span>
                  </div>
                </div>

                <div className="p-4 bg-[var(--paper)] border border-[var(--line)] rounded-lg space-y-2">
                  <label className="block text-xs font-mono font-bold text-[var(--ink)]">
                    Default Flight Currency
                  </label>
                  <p className="text-[12px] text-[var(--muted)]">
                    Primary operational currency for quotation pricing and accounting reconciliation.
                  </p>
                  <div className="pt-1">
                    <select
                      value={localSettings.pricing?.defaultCurrency ?? "EUR"}
                      onChange={(e) => {
                        const val = e.target.value as "EUR" | "USD" | "GBP" | "CHF";
                        setLocalSettings({
                          ...localSettings,
                          pricing: {
                            ...(localSettings.pricing || { cardFeePercent: 3.5 }),
                            defaultCurrency: val
                          }
                        });
                      }}
                      className="bg-[var(--card)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-mono font-bold text-[var(--ink)]"
                    >
                      <option value="EUR">EUR (€) - Euro</option>
                      <option value="USD">USD ($) - US Dollar</option>
                      <option value="GBP">GBP (£) - British Pound</option>
                      <option value="CHF">CHF (Fr) - Swiss Franc</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}
              </div>
            </details>
          )}

          {/* 2. Company & Documents */}
          {inSec("taxes") && <TaxRulesPanel />}
          {inSec("taxes") && (
            <div className="card" style={{ marginTop: 14 }}>
              <h2>Exemption wordings</h2>
              <p className="s" style={{ marginTop: 0 }}>
                When a quote is switched to “Exempt this quote from all taxes”, the desk picks one of these; it prints on the agreement and the invoice. One per line.
              </p>
              <textarea
                className="in"
                rows={5}
                value={exemptDraft}
                onChange={(e) => setExemptDraft(e.target.value)}
                placeholder={DEFAULT_EXEMPT_WORDINGS.join("\n")}
              />
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
                <button
                  type="button"
                  className="btn p"
                  onClick={() => {
                    const list = exemptDraft
                      .split("\n")
                      .map((x) => x.trim())
                      .filter(Boolean)
                      .slice(0, 30);
                    updateSettings({ ...localSettings, taxExemptWordings: list } as any);
                    toast("Exemption wordings saved.");
                  }}
                >
                  Save wordings
                </button>
              </div>
            </div>
          )}

          {section === "company" && (
            <>
              <h2>Company and documents</h2>
              <div className="grid3">
                <div>
                  <label className="f">Legal name</label>
                  <input className="in" value={localSettings.company.legalEntity} onChange={(e) => setLocalSettings({ ...localSettings, company: { ...localSettings.company, legalEntity: e.target.value } })} />
                </div>
                <div>
                  <label className="f">Seat</label>
                  <input
                    className="in"
                    value={(localSettings.company as any).seat ?? localSettings.company.address ?? ""}
                    onChange={(e) => setLocalSettings({ ...localSettings, company: { ...localSettings.company, seat: e.target.value } as any })}
                  />
                </div>
                <div>
                  <label className="f">Name clients see</label>
                  <select
                    className="in"
                    value={String((localSettings.company as any).clientName || "")}
                    onChange={(e) => setLocalSettings({ ...localSettings, company: { ...localSettings.company, clientName: e.target.value } as any })}
                  >
                    <option value="">To decide: ORBELO or OrbAero</option>
                    <option value="ORBELO">ORBELO</option>
                    <option value="OrbAero">OrbAero</option>
                  </select>
                </div>
              </div>
              <details style={{ marginTop: 14 }}>
                <summary className="s" style={{ cursor: "pointer" }}>
                  More · registry and VAT, bank accounts, terms and cancellation wording
                </summary>
                <div style={{ marginTop: 12 }} className="space-y-8">
                  {inSec("company") && (
            <div className="space-y-5">
              <div>
                <h3 className="text-lg font-bold font-display text-[var(--ink)] m-0">
                  Company & Document Specifications
                </h3>
                <p className="text-xs text-[var(--muted)]">
                  Legal entity details, registries, and VAT terms printed on Quotes, Invoices, and Contracts.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Trading Name
                  </label>
                  <input
                    type="text"
                    value={localSettings.company.name}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, name: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Legal Registered Entity
                  </label>
                  <input
                    type="text"
                    value={localSettings.company.legalEntity}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, legalEntity: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Authorized Representative
                  </label>
                  <input
                    type="text"
                    value={localSettings.company.representativeName}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, representativeName: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Signatory Title
                  </label>
                  <input
                    type="text"
                    value={localSettings.company.signatoryTitle || ""}
                    placeholder="e.g. Managing Director"
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, signatoryTitle: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Office Phone
                  </label>
                  <input
                    type="text"
                    value={localSettings.company.phone}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, phone: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    24/7 Operations Desk Phone
                  </label>
                  <input
                    type="text"
                    value={localSettings.company.phone24_7 || ""}
                    placeholder="+43 1 7007 22100"
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, phone24_7: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Primary Contact Email
                  </label>
                  <input
                    type="email"
                    value={localSettings.company.email}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, email: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Commercial Registry Number
                  </label>
                  <input
                    type="text"
                    value={localSettings.company.registrationNumber || ""}
                    placeholder="FN 482910 b"
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, registrationNumber: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Primary VAT Number
                  </label>
                  <input
                    type="text"
                    value={localSettings.company.vatNumber}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, vatNumber: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Court of Jurisdiction
                  </label>
                  <input
                    type="text"
                    value={localSettings.company.courtOfJurisdiction}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, courtOfJurisdiction: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Registered Operating Address
                  </label>
                  <input
                    type="text"
                    value={localSettings.company.address}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, address: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Commercial Registry & AOC
                  </label>
                  <input
                    type="text"
                    value={localSettings.company.commercialRegistry}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, commercialRegistry: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Standard VAT Clause / Wording (Charter Agreement & Invoices)
                  </label>
                  <input
                    type="text"
                    value={localSettings.company.vatWording || ""}
                    placeholder="Zero-rated international passenger air transportation per Art. 148 EU VAT Directive"
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, vatWording: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    VAT Exemption Notice (Prints on Invoices)
                  </label>
                  <textarea
                    rows={2}
                    value={localSettings.company.vatExemptionClause}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        company: { ...localSettings.company, vatExemptionClause: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg p-3 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Payment Terms (Prints on Charter Agreements)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 100 % on signature, and in all cases before departure"
                    value={localSettings.documents?.paymentTerms || ""}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        documents: { ...(localSettings.documents || {}), paymentTerms: e.target.value }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">First invoice due (days after signing)</label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={Number(localSettings.documents?.firstInvoiceDueDays) || 0}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        documents: { ...(localSettings.documents || {}), firstInvoiceDueDays: Math.max(0, Math.min(60, Number(e.target.value) || 0)) }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <p className="text-[12px] text-[var(--muted)] mt-1 mb-0">0 = due on the signing day (100 % on signature). Later invoices are due on issue.</p>
                </div>

                <div>
                  <label className="block text-xs font-mono font-bold text-[var(--muted)] mb-1">
                    Passenger Documents Deadline (hours before departure)
                  </label>
                  <input
                    type="number"
                    min={0}
                    placeholder="48"
                    value={localSettings.documents?.passengerDocsDeadlineHours ?? ""}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        documents: {
                          ...(localSettings.documents || {}),
                          passengerDocsDeadlineHours: e.target.value === "" ? undefined : Number(e.target.value)
                        }
                      })
                    }
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-lg px-3 py-2 text-xs font-sans text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 3. Bank Accounts */}
          {inSec("bank_accounts") && (
            <div className="space-y-5">
              <div>
                <h3 className="text-lg font-bold font-display text-[var(--ink)] m-0">
                  Bank Accounts per Currency
                </h3>
                <p className="text-xs text-[var(--muted)]">
                  Wire settlement accounts printed on Invoices and Charter Agreements based on flight currency.
                </p>
              </div>

              <div className="space-y-4">
                {localSettings.bankAccounts.map((account, idx) => (
                  <div key={account.id} className="border border-[var(--line)] rounded-lg p-4 bg-[var(--paper)] space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <select
                        value={account.currency}
                        onChange={(e) => {
                          const updated = [...localSettings.bankAccounts];
                          updated[idx] = { ...account, currency: e.target.value as any };
                          setLocalSettings({ ...localSettings, bankAccounts: updated });
                        }}
                        className="bg-[var(--card)] border border-[var(--line)] rounded px-2 py-1 text-xs"
                      >
                        {["EUR", "USD", "GBP", "CHF"].map((c) => (
                          <option key={c} value={c}>
                            {c} account
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setLocalSettings({ ...localSettings, bankAccounts: localSettings.bankAccounts.filter((_, i) => i !== idx) })
                        }
                        className="text-xs text-[#9b2c25] hover:underline"
                      >
                        Remove
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="block text-[12px] font-mono text-[var(--muted)] mb-0.5">Bank Name</label>
                        <input
                          type="text"
                          value={account.bankName}
                          onChange={(e) => {
                            const updated = [...localSettings.bankAccounts];
                            updated[idx] = { ...account, bankName: e.target.value };
                            setLocalSettings({ ...localSettings, bankAccounts: updated });
                          }}
                          className="w-full bg-[var(--card)] border border-[var(--line)] rounded px-2.5 py-1.5 font-sans"
                        />
                      </div>

                      <div>
                        <label className="block text-[12px] font-mono text-[var(--muted)] mb-0.5">Account Beneficiary</label>
                        <input
                          type="text"
                          value={account.accountHolder}
                          onChange={(e) => {
                            const updated = [...localSettings.bankAccounts];
                            updated[idx] = { ...account, accountHolder: e.target.value };
                            setLocalSettings({ ...localSettings, bankAccounts: updated });
                          }}
                          className="w-full bg-[var(--card)] border border-[var(--line)] rounded px-2.5 py-1.5 font-sans"
                        />
                      </div>

                      <div>
                        <label className="block text-[12px] font-mono text-[var(--muted)] mb-0.5">IBAN</label>
                        <input
                          type="text"
                          value={account.iban}
                          onChange={(e) => {
                            const updated = [...localSettings.bankAccounts];
                            updated[idx] = { ...account, iban: e.target.value };
                            setLocalSettings({ ...localSettings, bankAccounts: updated });
                          }}
                          className="w-full bg-[var(--card)] border border-[var(--line)] rounded px-2.5 py-1.5 font-mono"
                        />
                      </div>

                      <div>
                        <label className="block text-[12px] font-mono text-[var(--muted)] mb-0.5">BIC / SWIFT</label>
                        <input
                          type="text"
                          value={account.bic}
                          onChange={(e) => {
                            const updated = [...localSettings.bankAccounts];
                            updated[idx] = { ...account, bic: e.target.value };
                            setLocalSettings({ ...localSettings, bankAccounts: updated });
                          }}
                          className="w-full bg-[var(--card)] border border-[var(--line)] rounded px-2.5 py-1.5 font-mono"
                        />
                      </div>
                    </div>
                  </div>
                ))}
                {localSettings.bankAccounts.length === 0 && (
                  <p className="text-xs text-[var(--muted)]">No bank account yet. Invoices print the account for their currency.</p>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setLocalSettings({
                      ...localSettings,
                      bankAccounts: [
                        ...localSettings.bankAccounts,
                        { id: `bank-${Date.now()}`, currency: "EUR", bankName: "", accountHolder: localSettings.company.legalEntity || "", iban: "", bic: "", isDefault: localSettings.bankAccounts.length === 0 }
                      ]
                    })
                  }
                  className="btn-secondary text-xs"
                >
                  Add bank account
                </button>
              </div>
            </div>
          )}

          {/* 4. Terms Versions */}
          {inSec("terms") && (
            <div className="space-y-5">
              <div>
                <h3 className="text-lg font-bold font-display text-[var(--ink)] m-0">
                  Legal Terms & Agreement Versions
                </h3>
                <p className="text-xs text-[var(--muted)]">
                  Active terms automatically stamp newly generated Charter Agreements.
                </p>
              </div>

              <div className="space-y-4">
                {localSettings.termsVersions.map((tv) => (
                  <div
                    key={tv.id}
                    className={`border rounded-lg p-4 transition-all ${
                      tv.isActive
                        ? "border-[var(--green)] bg-[var(--green-soft)]/20"
                        : "border-[var(--line)] bg-[var(--paper)] opacity-70"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-sm text-[var(--ink)]">{tv.version}</span>
                        <span className="font-sans font-semibold text-xs text-[var(--ink)]">{tv.title}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusPill
                          label={tv.isActive ? "ACTIVE DEFAULT" : "ARCHIVED"}
                          variant={tv.isActive ? "green" : "grey"}
                        />
                        {!tv.isActive && (
                          <button
                            type="button"
                            onClick={() => {
                              const updated = localSettings.termsVersions.map((t) => ({
                                ...t,
                                isActive: t.id === tv.id
                              }));
                              setLocalSettings({ ...localSettings, termsVersions: updated });
                            }}
                            className="text-[12px] font-mono font-semibold px-2.5 py-1 rounded border border-[var(--line)] bg-[var(--card)] hover:border-[var(--accent)] text-[var(--ink)] transition-colors cursor-pointer"
                          >
                            Set Active
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-[var(--muted)] mb-2 font-mono">
                      Effective: {tv.effectiveDate} • {tv.summary}
                    </p>
                    <div className="bg-[var(--card)] p-3 rounded border border-[var(--line)] text-xs font-mono whitespace-pre-line text-[var(--ink)] max-h-36 overflow-y-auto">
                      {tv.fullText}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Taxes (R-091): saved straight to the server, row by row */}

          {/* 5. Cancellation Policy */}
          {inSec("cancellation") && (
            <div className="space-y-5">
              <div>
                <h3 className="text-lg font-bold font-display text-[var(--ink)] m-0">
                  Cancellation Fee Schedule
                </h3>
                <p className="text-xs text-[var(--muted)]">
                  Automated penalty fee computation for charter cancellations and credit notes.
                </p>
              </div>

              <div className="space-y-3">
                {localSettings.cancellationPolicy.map((step, idx) => (
                  <div
                    key={step.id}
                    className="p-3.5 border border-[var(--line)] rounded-lg bg-[var(--paper)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex-1">
                      <label className="block text-[12px] font-mono text-[var(--muted)] mb-1">Notice Window / Description</label>
                      <input
                        type="text"
                        value={step.description}
                        onChange={(e) => {
                          const updated = [...localSettings.cancellationPolicy];
                          updated[idx] = { ...step, description: e.target.value };
                          setLocalSettings({ ...localSettings, cancellationPolicy: updated });
                        }}
                        className="w-full bg-[var(--card)] border border-[var(--line)] rounded px-2.5 py-1.5 text-xs font-sans text-[var(--ink)]"
                      />
                    </div>
                    <div className="flex items-center gap-3">
                      <div>
                        <label className="block text-[12px] font-mono text-[var(--muted)] mb-1">Penalty</label>
                        <div className="flex items-center gap-1 bg-[var(--card)] border border-[var(--line)] rounded px-2 py-1">
                          <input
                            type="number"
                            value={step.feePercentage}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value) || 0;
                              const updated = [...localSettings.cancellationPolicy];
                              updated[idx] = { ...step, feePercentage: val };
                              setLocalSettings({ ...localSettings, cancellationPolicy: updated });
                            }}
                            className="w-14 text-right font-mono text-xs font-bold bg-transparent outline-none text-[var(--red)]"
                          />
                          <span className="font-mono text-xs font-bold text-[var(--muted)]">%</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const updated = localSettings.cancellationPolicy.filter((_, i) => i !== idx);
                          setLocalSettings({ ...localSettings, cancellationPolicy: updated });
                        }}
                        className="text-[var(--muted)] hover:text-[var(--red)] p-1.5 rounded transition-colors self-end mb-0.5 cursor-pointer"
                        title="Delete tier"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() => {
                    const newStep: CancellationFeeStep = {
                      id: `cancel_${Date.now()}`,
                      description: "New cancellation tier",
                      feePercentage: 50,
                      daysPriorMin: 0,
                      daysPriorMax: 7
                    };
                    setLocalSettings({
                      ...localSettings,
                      cancellationPolicy: [...localSettings.cancellationPolicy, newStep]
                    });
                  }}
                  className="btn-secondary text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Cancellation Tier</span>
                </button>
              </div>
            </div>
          )}
                </div>
              </details>
            </>
          )}

          {/* 6. Tokens & Pricing Rules */}
          {section === "curators" && (
            <details style={{ marginTop: 14 }}>
              <summary className="s" style={{ cursor: "pointer" }}>
                More · token bundles, free tokens, price estimate mark-up
              </summary>
              <div style={{ marginTop: 12 }}>
                {inSec("tokens") && (
            <div className="space-y-5">
              <div>
                <h3 className="text-lg font-bold font-display text-[var(--ink)] m-0">
                  Orbelo Token Rules &amp; Bundles
                </h3>
                <p className="text-xs text-[var(--muted)]">
                  Tokens deducted on Curator request submissions (1 token per leg) and € bundle top-up prices.
                </p>
              </div>

              <div className="bg-[var(--paper)] border border-[var(--line)] rounded-lg p-4 flex items-center justify-between gap-4">
                <div>
                  <span className="font-bold text-sm text-[var(--ink)]">Price estimate · OrbAero mark-up</span>
                  <p className="text-[12px] text-[var(--muted)] m-0">Added to the public market rate on the Curator price estimate (build pack F1a).</p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={Number((localSettings as any).estimateMarkupPercent ?? 15)}
                    onChange={(e) => setLocalSettings({ ...(localSettings as any), estimateMarkupPercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
                    className="w-20 text-center font-mono text-base font-bold bg-[var(--card)] border border-[var(--line)] rounded p-1.5"
                  />
                  <span className="font-mono text-xs font-semibold text-[var(--muted)]">%</span>
                </div>
              </div>

              <div className="bg-[var(--paper)] border border-[var(--line)] rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="font-display font-bold text-sm text-[var(--ink)]">
                      Free tokens for a new Curator
                    </label>
                    <p className="text-xs text-[var(--muted)]">Tokens given once when a Curator agreement is signed.</p>
                  </div>
                  <input
                    type="number"
                    value={localSettings.tokens.freeTokensOnSignup}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        tokens: {
                          ...localSettings.tokens,
                          freeTokensOnSignup: parseInt(e.target.value, 10) || 0
                        }
                      })
                    }
                    className="w-20 text-center font-mono text-base font-bold bg-[var(--card)] border border-[var(--line)] rounded p-1.5"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="font-display font-bold text-sm text-[var(--ink)] m-0">Top-Up Bundles</h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {localSettings.tokens.bundles.map((bundle) => (
                    <div
                      key={bundle.id}
                      className="border border-[var(--line)] rounded-xl p-4 bg-[var(--paper)] text-center space-y-1"
                    >
                      <span className="font-display text-xl font-black text-[var(--ink)]">
                        {bundle.tokens} Tokens
                      </span>
                      <div className="font-mono text-base font-bold text-[var(--accent)]">
                        €{bundle.price}
                      </div>
                      <span className="text-[12px] text-[var(--muted)] font-mono block">
                        (€{(bundle.price / bundle.tokens).toFixed(2)} / token)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
              </div>
            </details>
          )}

          {/* 7. Request Overdue SLA */}
          {/* 8. Notifications */}
          {section === "notifications" && (
            <>
              <h2>Notifications</h2>
              <div className="row">
                <span>Menu badges</span>
                <span>Only items that need someone</span>
              </div>
              <div className="row">
                <span>Request overdue after</span>
                <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    className="in"
                    type="number"
                    min={5}
                    style={{ width: 80 }}
                    value={localSettings.requestOverdueMinutes}
                    onChange={(e) => setLocalSettings({ ...localSettings, requestOverdueMinutes: parseInt(e.target.value, 10) || 30 })}
                  />
                  minutes
                </span>
              </div>
              <div className="row">
                <span>Payment alert before departure</span>
                <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    className="in"
                    type="number"
                    min={1}
                    style={{ width: 80 }}
                    value={localSettings.notifications.urgentTripHours}
                    onChange={(e) => {
                      const h = parseInt(e.target.value, 10) || 72;
                      setLocalSettings({ ...(localSettings as any), paymentAlertHours: h, notifications: { ...localSettings.notifications, urgentTripHours: h } });
                    }}
                  />
                  hours
                </span>
              </div>
            </>
          )}

          {/* 9. Users, roles and owners */}
          {inSec("users") && <UsersOwnersPanel />}

          {/* Messages and automations: templates and queues (moved here from the menu, build pack §12) */}
          {inSec("messages") && <MessagesAutomationsView mode="automations" />}

          {/* 10. Activity log (moved here from the menu) */}
          {inSec("activity") && <AuditLogView />}
        </div>
      </div>
    </>
  );
}
