const User = require('../models/User');
const { getSettings } = require('./settingsService');

/**
 * Roles and scope (build pack §2, §13).
 *
 *  Stored role   Shown as          Sees
 *  super_admin   Super admin (MD)  everything
 *  admin         Account manager   only Curators they own, plus those they stand in for while the owner is away;
 *                                  direct clients when on the duty rota (Settings; empty rota = every manager)
 *  operations    Operations        every live and upcoming trip (no buying prices or margins)
 *  finance       Finance           all money
 *  agent         Curator           only their own records
 *
 * Every list, count, badge and task is filtered with this before it is shown.
 */

const ROLE_LABEL = {
  super_admin: 'Super admin',
  admin: 'Account manager',
  operations: 'Operations',
  finance: 'Finance',
  agent: 'Curator'
};

/** True when a staff member has an absence period covering `when`. */
function isAway(staff, when = new Date()) {
  const t = when.getTime();
  return (Array.isArray(staff && staff.absences) ? staff.absences : []).some((a) => {
    const from = a && a.from ? new Date(a.from).getTime() : NaN;
    const to = a && a.to ? new Date(a.to).getTime() + 24 * 3600 * 1000 - 1 : NaN; // "to" day included
    return !isNaN(from) && !isNaN(to) && t >= from && t <= to;
  });
}

let cache = { at: 0, curators: null, staff: null };
async function loadPeople() {
  if (cache.curators && Date.now() - cache.at < 15000) return cache;
  const [curators, staff] = await Promise.all([
    User.find({ role: 'agent' }).select('_id email name curatorTier ownerStaffId standinStaffId').lean(),
    User.find({ role: { $ne: 'agent' } }).select('_id email name role absences').lean()
  ]);
  cache = { at: Date.now(), curators, staff };
  return cache;
}
const clearScopeCache = () => {
  cache = { at: 0, curators: null, staff: null };
};

/**
 * Curator emails the user may see, or null for "all". An account manager sees the Curators they own, those
 * they stand in for while the owner is away, and Curators nobody owns yet (so no work is hidden).
 */
async function curatorEmailsFor(user) {
  if (!user) return [];
  if (user.role !== 'admin') return null;
  const { curators, staff } = await loadPeople();
  const me = String(user._id || user.id);
  const staffById = new Map(staff.map((s) => [String(s._id), s]));
  return curators
    .filter((c) => {
      const owner = c.ownerStaffId ? String(c.ownerStaffId) : '';
      const standin = c.standinStaffId ? String(c.standinStaffId) : '';
      if (!owner) return true;
      if (owner === me) return true;
      return standin === me && isAway(staffById.get(owner));
    })
    .map((c) => String(c.email || '').toLowerCase())
    .filter(Boolean);
}

/** Whether the user sees direct clients (website requests without a Curator). */
async function seesDirect(user) {
  if (!user) return false;
  if (user.role !== 'admin') return user.role !== 'agent';
  const s = await getSettings();
  const rota = Array.isArray(s.directDutyRota) ? s.directDutyRota.map(String) : [];
  return rota.length === 0 || rota.includes(String(user._id || user.id));
}

const esc = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exact = (emails) => emails.map((e) => new RegExp(`^${esc(e)}$`, 'i'));

/** Every Curator email (lower case). A record whose agentEmail is none of these is a direct-client record. */
async function allCuratorEmails() {
  const { curators } = await loadPeople();
  return curators.map((c) => String(c.email || '').toLowerCase()).filter(Boolean);
}

/**
 * A Mongo condition on `agentEmail` for records the user may see, or null for "everything".
 * Combine with $and so it never collides with a search $or.
 *   own Curators' records  +  direct-client records (no Curator) when on the duty rota  +  records the user made
 */
async function scopeFilter(user, field = 'agentEmail') {
  const emails = await curatorEmailsFor(user);
  if (emails === null) return null;
  const or = [];
  if (emails.length) or.push({ [field]: { $in: exact(emails) } });
  if (user && user.email) or.push({ [field]: { $in: exact([String(user.email).toLowerCase()]) } });
  if (await seesDirect(user)) {
    const every = await allCuratorEmails();
    or.push({ [field]: { $nin: exact(every) } });
  }
  return or.length ? { $or: or } : { _id: null };
}

/** The same rule for one record already loaded. */
async function canSee(user, record, field = 'agentEmail') {
  const emails = await curatorEmailsFor(user);
  if (emails === null) return true;
  const e = String((record && record[field]) || '').toLowerCase();
  if (e && emails.includes(e)) return true;
  if (e && user && String(user.email || '').toLowerCase() === e) return true;
  const every = await allCuratorEmails();
  if (!e || !every.includes(e)) return seesDirect(user);
  return false;
}

module.exports = { ROLE_LABEL, isAway, curatorEmailsFor, allCuratorEmails, seesDirect, scopeFilter, canSee, clearScopeCache, loadPeople };
