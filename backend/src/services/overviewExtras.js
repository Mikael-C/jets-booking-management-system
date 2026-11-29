/**
 * Overview "Waiting on you" extras (build pack §10, prototype tasks()).
 *
 * The overview service builds the trip and request tasks. This adds the three kinds that live elsewhere, and
 * tags every task with who it is for, so the desk can open the Curator channel straight from the task:
 *   Unanswered message      the newest unread Curator message per Curator (thread, request or trip)
 *   Payout to authorise     payouts that are ready (7 days after the last flight, paid in full) · MD only
 *   Direct request          a request with no Curator (website), with the deposit when one was paid
 * Nothing here writes; it only reads what the lists already read, inside the same scope.
 */
const AgentRequest = require('../models/AgentRequest');
const Booking = require('../models/Booking');
const ThreadMessage = require('../models/ThreadMessage');
const { scopeFilter, curatorEmailsFor, seesDirect, loadPeople } = require('./scopeService');
const { payoutOf } = require('./payoutService');
const Introduction = require('../models/Introduction');

const DESK = new Set(['super_admin', 'admin', 'finance', 'operations', 'system']);
const HEAVY = '-signedDocuments -wetSignature.file -signOtp -contractSignature.signatureImage -documentSnapshot -builderState';

const ago = (at, now) => {
  const m = Math.max(0, Math.round((now - new Date(at).getTime()) / 60000));
  if (m < 1) return 'now';
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440)} d`;
};

const clip = (t, n = 60) => {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
};

async function unansweredMessages(user, curatorsByEmail, now) {
  const scope = await scopeFilter(user);
  const scoped = (q) => (scope ? { $and: [q, scope] } : q);
  const emails = await curatorEmailsFor(user);
  const [requests, trips, general] = await Promise.all([
    AgentRequest.find(scoped({ isDeleted: { $ne: true }, messages: { $elemMatch: { senderRole: 'agent', readByDeskAt: null } } }))
      .select('agentEmail messages id requestNumber')
      .lean()
      .catch(() => []),
    Booking.find(scoped({ isDeleted: { $ne: true }, 'curatorMessages.0': { $exists: true } }))
      .select('agentEmail curatorMessages tripId')
      .lean()
      .catch(() => []),
    ThreadMessage.find({ senderRole: 'agent', readByDeskAt: null, ...(emails ? { threadKey: { $in: emails } } : {}) })
      .sort({ timestamp: -1 })
      .limit(300)
      .lean()
      .catch(() => [])
  ]);
  // Newest unread message per Curator
  const latest = new Map();
  const consider = (email, m, ref) => {
    const key = String(email || '').toLowerCase();
    if (!key || !m || DESK.has(m.senderRole) || m.readByDeskAt) return;
    const at = new Date(m.timestamp || m.createdAt || 0).getTime();
    const cur = latest.get(key);
    if (cur) cur.count += 1;
    if (!cur || at > cur.at) latest.set(key, { at, text: m.message || m.text || '', ref: ref || m.refTag || 'General', count: cur ? cur.count : 1 });
  };
  requests.forEach((r) => (r.messages || []).forEach((m) => consider(r.agentEmail, m, `REQ-${String(r.requestNumber || r.id || '').replace(/^REQ-?/i, '')}`)));
  trips.forEach((b) => (b.curatorMessages || []).forEach((m) => consider(b.agentEmail, m, b.tripId || '')));
  general.forEach((m) => consider(m.threadKey, m, m.refTag));
  return Array.from(latest.entries()).map(([email, v]) => {
    const c = curatorsByEmail.get(email);
    return {
      id: `na-msg-${email}`,
      kind: 'Unanswered message',
      sev: 'inf',
      title: `“${clip(v.text)}”`,
      detail: v.count > 1 ? `${v.count} unread · ${v.ref}` : v.ref,
      code: v.ref,
      ago: ago(v.at, now),
      linkText: 'Reply',
      linkUrl: `/curators/${encodeURIComponent(c ? String(c._id) : email)}#messages`,
      category: 'message',
      agentEmail: email,
      isMine: false,
      dueAt: new Date(v.at).toISOString()
    };
  });
}

async function newIntroductions(user, now) {
  const emails = await curatorEmailsFor(user);
  const list = await Introduction.find({ status: 'new', ...(emails ? { curatorEmail: { $in: emails } } : {}) })
    .sort({ createdAt: 1 })
    .limit(100)
    .lean()
    .catch(() => []);
  return list.map((x) => ({
    id: `na-intro-${x._id}`,
    kind: x.source === 'scan' ? 'Card scan · call the client' : 'Introduction · call the client',
    sev: 'warn',
    title: [x.clientName, x.phone, x.need ? `“${clip(x.need, 50)}”` : ''].filter(Boolean).join(' · '),
    code: '',
    ago: ago(x.createdAt, now),
    linkText: 'Open',
    linkUrl: `/curators/${x.curatorId}#introductions`,
    category: 'introduction',
    agentEmail: x.curatorEmail,
    isMine: false,
    dueAt: new Date(x.createdAt).toISOString()
  }));
}

async function payoutsToAuthorise(user, now) {
  if (user.role !== 'super_admin') return [];
  const list = await Booking.find({ isDeleted: { $ne: true }, isBooked: true, agentEmail: { $nin: ['', null] } })
    .select(HEAVY)
    .lean()
    .catch(() => []);
  const byTrip = new Map();
  list.forEach((b) => {
    const k = String(b.tripId || b._id);
    const cur = byTrip.get(k);
    const better =
      !cur ||
      (cur.isCancelled && !b.isCancelled) ||
      (Boolean(cur.isCancelled) === Boolean(b.isCancelled) && (Number(b.quoteVersion) || 1) > (Number(cur.quoteVersion) || 1));
    if (better) byTrip.set(k, b);
  });
  const money = (n, cur) => `${cur === 'USD' ? '$' : cur === 'GBP' ? '£' : '€'} ${Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return Array.from(byTrip.values())
    .map((b) => payoutOf(b, now))
    .filter((p) => p && p.status === 'ready')
    .map((p) => ({
      id: `na-po-${p.id}`,
      kind: 'Payout to authorise',
      sev: 'warn',
      title: `${p.id} · ${p.curatorName || 'Curator'} · ${money(p.amount, p.currency)}`,
      detail: 'For you as MD · per Curator agreement',
      code: p.id,
      ago: p.readyAt ? `due ${new Date(p.readyAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}` : '',
      linkText: 'Review',
      linkUrl: '/payments?tab=payouts',
      category: 'payout',
      agentEmail: '',
      forMd: true,
      isMine: true,
      dueAt: p.readyAt || new Date(now).toISOString()
    }));
}

/**
 * Adds the extra tasks and tags every task with its Curator (name, tier, channel link) or "direct".
 * `items` are the overview tasks (already scoped). Returns a new list, most urgent first.
 */
async function withExtras(user, items) {
  const now = Date.now();
  const { curators } = await loadPeople();
  const curatorsByEmail = new Map(curators.map((c) => [String(c.email || '').toLowerCase(), c]));
  const [messages, payouts, direct, intros] = await Promise.all([
    unansweredMessages(user, curatorsByEmail, now).catch(() => []),
    payoutsToAuthorise(user, now).catch(() => []),
    seesDirect(user).catch(() => false),
    newIntroductions(user, now).catch(() => [])
  ]);

  // Deposits on direct requests (website)
  const directReqIds = items
    .filter((i) => i.category === 'request' && !curatorsByEmail.has(String(i.agentEmail || '').toLowerCase()))
    .map((i) => String(i.code || '').replace(/^REQ-/i, ''))
    .filter(Boolean);
  const deposits = new Map();
  if (directReqIds.length) {
    const rows = await AgentRequest.find({ $or: [{ requestNumber: { $in: directReqIds } }, { id: { $in: directReqIds } }, { requestNumber: { $in: directReqIds.map((x) => `REQ-${x}`) } }] })
      .select('id requestNumber depositAmount deposit clientName companyName source')
      .lean()
      .catch(() => []);
    rows.forEach((r) => {
      const key = String(r.requestNumber || r.id || '').replace(/^REQ-?/i, '');
      deposits.set(key, { amount: Number(r.depositAmount || (r.deposit && r.deposit.amount) || 0) || 0, client: r.clientName || r.companyName || '', source: r.source || '' });
    });
  }

  const tag = (i) => {
    const email = String(i.agentEmail || '').toLowerCase();
    const c = email ? curatorsByEmail.get(email) : null;
    const out = { ...i };
    if (c) {
      out.curatorName = c.name || i.curator || 'Curator';
      out.curatorTier = c.curatorTier || '';
      out.curatorId = String(c._id);
      if (i.category === 'message' || i.category === 'introduction') out.isMine = String(c.ownerStaffId || '') === String(user._id || user.id);
    } else if (!i.forMd) {
      out.direct = true;
    }
    if (out.direct && i.category === 'request') {
      const d = deposits.get(String(i.code || '').replace(/^REQ-/i, ''));
      if (!direct) return null;
      out.kind = d && d.amount > 0 ? 'Direct request · deposit paid' : 'Direct request';
      out.sev = 'gold';
      out.linkUrl = `/direct/${encodeURIComponent(String(i.code || ''))}`;
      if (d && d.client) out.detail = [d.client, i.detail].filter(Boolean).join(' · ');
    }
    return out;
  };

  return [...items, ...messages, ...intros, ...payouts]
    .map(tag)
    .filter(Boolean)
    .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
}

module.exports = { withExtras };
