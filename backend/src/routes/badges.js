const express = require('express');
const router = express.Router();
const AgentRequest = require('../models/AgentRequest');
const Booking = require('../models/Booking');
const ThreadMessage = require('../models/ThreadMessage');
const Notification = require('../models/Notification');
const { buildOverview } = require('../services/overviewService');
const { scopeFilter, curatorEmailsFor, allCuratorEmails } = require('../services/scopeService');
const { notify, deskFor, usersByRole } = require('../services/notificationService');

/**
 * Menu badges (build pack §10), only for things that need someone:
 *   Curators (tasks with a Curator) · Direct clients (new / recheck) · Requests (new) · Quotes (recheck)
 *   Payments (overdue, red) · Inbox (unread Curator messages)
 * Gold badge; `red` when something is overdue. Scoped like every list (scopeService).
 *
 * The same pass raises the two time-based bell events once each:
 *   a request not handled in 30 minutes (owner + Super admin), a payment overdue (owner + Finance).
 */

const DESK = new Set(['super_admin', 'admin', 'finance', 'operations', 'system']);
const HOUR = 3600 * 1000;

async function unreadInbox(user) {
  const scope = await scopeFilter(user);
  const scoped = (q) => (scope ? { $and: [q, scope] } : q);
  const emails = await curatorEmailsFor(user);
  const unreadIn = (list) => (list || []).filter((m) => m && !DESK.has(m.senderRole) && !m.readByDeskAt).length;
  const [requests, trips, general] = await Promise.all([
    AgentRequest.find(scoped({ isDeleted: { $ne: true }, messages: { $elemMatch: { senderRole: 'agent', readByDeskAt: null } } }))
      .select('messages')
      .lean()
      .catch(() => []),
    Booking.find(scoped({ isDeleted: { $ne: true }, 'curatorMessages.0': { $exists: true } }))
      .select('curatorMessages')
      .lean()
      .catch(() => []),
    ThreadMessage.countDocuments({ senderRole: 'agent', readByDeskAt: null, ...(emails ? { threadKey: { $in: emails } } : {}) }).catch(() => 0)
  ]);
  return requests.reduce((n, r) => n + unreadIn(r.messages), 0) + trips.reduce((n, b) => n + unreadIn(b.curatorMessages), 0) + general;
}

/** Raises a time-based event once per record (the bell entry itself is the marker). */
async function once(event, ref, people, payload) {
  if (!ref || (await Notification.exists({ event, ref }))) return;
  await notify(people, { event, ref, ...payload });
}

async function timeEvents(all, now) {
  const supers = await usersByRole(['super_admin']);
  const finance = await usersByRole(['finance']);
  // Requests not handled in 30 minutes (only recent ones, so old data does not flood the bell)
  const lateRequests = all.needsAction.filter(
    (i) => i.category === 'request' && new Date(i.dueAt).getTime() < now && now - new Date(i.requestCreatedAt || i.dueAt).getTime() < 24 * HOUR
  );
  for (const i of lateRequests.slice(0, 20)) {
    const owners = await deskFor(i.agentEmail);
    await once('request_overdue', i.code, [...owners, ...supers], {
      title: `Request not handled in 30 minutes · ${i.code}`,
      text: `${i.code} from ${i.curator} is still waiting for sourcing.`,
      link: i.linkUrl,
      priority: 'urgent'
    });
  }
  // Payouts ready for the MD (build pack §7 F13): 7 days after the last flight and paid in full
  try {
    const { bookedTrips } = require('./payouts');
    const { payoutOf } = require('../services/payoutService');
    const ready = (await bookedTrips(null)).map((b) => payoutOf(b, now)).filter((p) => p && p.status === 'ready');
    for (const p of ready.slice(0, 20)) {
      await once('payout_ready', p.id, supers, {
        title: `Payout to authorise · ${p.trip}`,
        text: `${p.curatorName || p.curatorEmail}: ${p.currency} ${p.amount.toLocaleString('en-GB', { minimumFractionDigits: 2 })} (Curator mark-up on ${p.agreement}).`,
        link: '/payments?tab=payouts',
        priority: 'high'
      });
    }
  } catch {
    // payouts are checked again on the next pass
  }

  // Payments overdue (due 48 h before the first flight)
  for (const b of (all.overdueTrips || []).slice(0, 20)) {
    const token = String(b.tripId || '').replace(/^TRI-/i, '');
    if (!token) continue;
    const owners = b.agentEmail ? await deskFor(b.agentEmail) : [];
    await once('payment_overdue', `TRI-${token}`, [...owners, ...finance], {
      title: `Payment overdue · TRI-${token}`,
      text: `The balance for TRI-${token} was due 48 hours before the first flight.`,
      link: `/trips/${token}/accounting`,
      priority: 'urgent'
    });
  }
}

let lastTimeEvents = 0;

router.get('/', async (req, res) => {
  if (req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Not available' });
  const scope = await scopeFilter(req.user);
  const ov = await buildOverview({ userEmail: String(req.user.email || '').toLowerCase(), scope, withAll: true });
  const all = (ov && ov.all) || { needsAction: [], overdueTrips: [] };
  const curatorEmails = new Set(await allCuratorEmails());
  const isCurator = (i) => Boolean(i.agentEmail && curatorEmails.has(i.agentEmail));
  const isRecheck = (i) => i.shortBadge === 'confirmed · send agreement' || i.shortBadge === 'replacement needed';
  const red = (list) => list.some((i) => i.badgeVariant === 'rose');

  // A new request stops counting once someone at the desk has opened it (it stays on the Overview until handled)
  const open = all.needsAction.filter((i) => !(i.category === 'request' && i.deskOpenedAt));
  const requests = open.filter((i) => i.category === 'request');
  const rechecks = open.filter(isRecheck);
  const curatorTasks = open.filter(isCurator);
  // Direct clients: what the Direct clients page lists (new direct requests); rechecks count under Quotes (P2-15)
  const directTasks = open.filter((i) => !isCurator(i) && i.category === 'request');
  const role = req.user.role;
  const sales = role === 'super_admin' || role === 'admin';

  const data = {
    curators: sales ? { count: curatorTasks.length, red: red(curatorTasks) } : { count: 0, red: false },
    direct: sales ? { count: directTasks.length, red: red(directTasks) } : { count: 0, red: false },
    requests: sales ? { count: requests.length, red: red(requests) } : { count: 0, red: false },
    quotes: sales ? { count: rechecks.length, red: false } : { count: 0, red: false },
    payments: role === 'operations' ? { count: 0, red: false } : { count: (all.overdueTrips || []).length, red: (all.overdueTrips || []).length > 0 },
    inbox: { count: await unreadInbox(req.user), red: false }
  };

  // Time-based bell events: at most once a minute for the whole server, on the full (unscoped) picture
  const now = Date.now();
  if (now - lastTimeEvents > 60 * 1000) {
    lastTimeEvents = now;
    (async () => {
      const full = scope ? await buildOverview({ withAll: true }) : ov;
      await timeEvents((full && full.all) || { needsAction: [], overdueTrips: [] }, now);
    })().catch(() => {});
  }

  res.json({ success: true, data });
});

module.exports = router;
