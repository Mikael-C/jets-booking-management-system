const AppSetting = require('../models/AppSetting');

/**
 * Defaults used until the Super admin saves Settings. Only what the build pack decides is filled in
 * (OrbAero GmbH, Linz; token $10). Registry numbers, VAT numbers and bank accounts are left empty so
 * nothing invented is ever printed on a document.
 */
const DEFAULTS = {
  company: {
    name: 'OrbAero',
    legalEntity: 'OrbAero GmbH',
    address: 'Linz, Austria',
    seat: 'Linz, Austria',
  },
  quotes: { singleValidityHours: 48, optionsValidityHours: 24, maxOptions: 4, freeChangesBeforeSigning: 2 },
  marginTiers: [
    { id: 'tier-1', label: 'Under €10,000', minCost: 0, maxCost: 10000, marginPercent: 15 },
    { id: 'tier-2', label: '€10,000 – €35,000', minCost: 10000, maxCost: 35000, marginPercent: 10 },
    { id: 'tier-3', label: 'Above €35,000', minCost: 35000, maxCost: null, marginPercent: 8 },
  ],
  tokenPriceUsd: 10,
  requestOverdueMinutes: 30,
  paymentAlertHours: 72,
  estimateMarkupPercent: 15,
  pricing: { cardFeePercent: 3.5, cardSurchargeMode: false, defaultCurrency: 'EUR' },
};

let cache = null;
let cacheAt = 0;

function merge(base, over) {
  if (Array.isArray(over)) return over;
  if (!over || typeof over !== 'object') return over === undefined ? base : over;
  const out = { ...(base && typeof base === 'object' && !Array.isArray(base) ? base : {}) };
  Object.keys(over).forEach((k) => {
    out[k] = merge(out[k], over[k]);
  });
  return out;
}

/**
 * Obi's decision (6 Dec 2026): the cancellation boundary is 72 hours, not 48. Applied once to the stored
 * policy (a later change in Settings is kept): a 2-day (48 h) boundary becomes 3 days (72 h).
 */
async function applyCancellation72h(doc) {
  const v = (doc && doc.value) || null;
  if (!v || (v.migrations && v.migrations.cancellation72h) || !Array.isArray(v.cancellationPolicy)) return doc;
  const policy = v.cancellationPolicy.map((st) => {
    if (!st || typeof st !== 'object') return st;
    const out = { ...st };
    if (Number(out.daysPriorMin) === 2) out.daysPriorMin = 3;
    if (Number(out.daysPriorMax) === 2) out.daysPriorMax = 3;
    if (typeof out.description === 'string') out.description = out.description.replace(/48 hours to 7 days/i, '7 days to 72 hours').replace(/48 hours/gi, '72 hours');
    return out;
  });
  const value = { ...v, cancellationPolicy: policy, migrations: { ...(v.migrations || {}), cancellation72h: new Date().toISOString() } };
  await AppSetting.updateOne({ key: 'app' }, { $set: { value } }).catch(() => {});
  return { ...doc, value };
}

/** OrbAero rename: a company name still saved as the old brand becomes OrbAero (once; a later change is kept). */
async function applyBrandRename(doc) {
  const v = (doc && doc.value) || null;
  if (!v || (v.migrations && v.migrations.brandOrbAero) || !v.company || typeof v.company !== 'object') return doc;
  const company = { ...v.company };
  ['name', 'clientName'].forEach((k) => {
    if (typeof company[k] === 'string' && /^\s*orbelo\s*$/i.test(company[k])) company[k] = 'OrbAero';
  });
  const value = { ...v, company, migrations: { ...(v.migrations || {}), brandOrbAero: new Date().toISOString() } };
  await AppSetting.updateOne({ key: 'app' }, { $set: { value } }).catch(() => {});
  return { ...doc, value };
}

async function getSettings() {
  if (cache && Date.now() - cacheAt < 30000) return cache;
  const doc = await applyBrandRename(await applyCancellation72h(await AppSetting.findOne({ key: 'app' }).lean()));
  cache = merge(DEFAULTS, (doc && doc.value) || {});
  cacheAt = Date.now();
  return cache;
}

async function saveSettings(value, email) {
  const incoming = value && typeof value === 'object' ? value : {};
  // Keep stored keys the sender did not include (e.g. the duty rota, saved from its own screen)
  const doc = await AppSetting.findOne({ key: 'app' }).lean();
  const clean = { ...((doc && doc.value) || {}), ...incoming };
  await AppSetting.findOneAndUpdate(
    { key: 'app' },
    { $set: { value: clean, updatedByEmail: email || '' } },
    { upsert: true, new: true }
  );
  cache = null;
  return getSettings();
}

/** Margin tier % for a buying value, from Settings (build pack §11). */
async function marginTierFor(value) {
  const s = await getSettings();
  const tiers = Array.isArray(s.marginTiers) ? s.marginTiers : DEFAULTS.marginTiers;
  const v = Number(value) || 0;
  const t = tiers.find((x) => v >= (Number(x.minCost) || 0) && (x.maxCost === null || x.maxCost === undefined || v < Number(x.maxCost)));
  return t || tiers[tiers.length - 1];
}

module.exports = { getSettings, saveSettings, marginTierFor, DEFAULTS };
