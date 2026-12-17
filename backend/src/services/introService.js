/**
 * Founding Curator introductions (prototype "Introductions" and card scan).
 *   codeFor(user)        the Curator's current card code (made on first use), e.g. OA-7Q4M
 *   rotate(user)         a new code after every scan, so a printed card cannot be replayed
 *   create(...)          records the introduction, rotates the code after a scan, rings the desk and the Curator
 *   view(intro, now)     what the lists show, with the bookings left in the 3-booking window
 */
const crypto = require('crypto');
const Introduction = require('../models/Introduction');
const Booking = require('../models/Booking');
const User = require('../models/User');
const { notifyDesk } = require('./curatorThread');
const { notify } = require('./notificationService');

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const initials = (name) =>
  String(name || 'OC')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 2)
    .padEnd(2, 'X');
const randomPart = () =>
  Array.from(crypto.randomBytes(4))
    .map((b) => ALPHA[b % ALPHA.length])
    .join('');

async function rotate(user) {
  for (let i = 0; i < 5; i += 1) {
    const code = `${initials(user.name)}-${randomPart()}`;
    // eslint-disable-next-line no-await-in-loop
    const clash = await User.exists({ introCode: code });
    if (!clash) {
      await User.updateOne({ _id: user._id }, { $set: { introCode: code, introCodeAt: new Date() } });
      user.introCode = code;
      return code;
    }
  }
  throw new Error('Could not make a card code');
}

async function codeFor(user) {
  if (user.introCode) return user.introCode;
  return rotate(user);
}

async function findByCode(code) {
  const c = String(code || '').toUpperCase().trim();
  if (!/^[A-Z]{2}-[A-Z0-9]{4}$/.test(c)) return null;
  return User.findOne({ introCode: c, role: 'agent' });
}

const clean = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);

async function create(curator, body, { source }) {
  const clientName = clean(body.name, 120);
  const phone = clean(body.phone, 40);
  const email = clean(body.email, 160).toLowerCase();
  const need = clean(body.need, 600);
  if (!clientName) throw Object.assign(new Error('Enter the client’s name.'), { status: 400 });
  if (!phone && !email) throw Object.assign(new Error('Enter a phone number or an email.'), { status: 400 });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Object.assign(new Error('Check the email address.'), { status: 400 });
  const code = curator.introCode || '';
  const rules = require('./introRules').introRulesOf(curator);
  const intro = await Introduction.create({
    windowBookings: rules.window,
    rescanFresh: rules.rescan !== 'continue',
    goesTo: rules.goesTo,
    curatorId: curator._id,
    curatorEmail: String(curator.email || '').toLowerCase(),
    curatorName: curator.name || '',
    source,
    code,
    clientName,
    phone,
    email,
    need
  });
  if (source === 'scan') await rotate(curator).catch(() => undefined);
  const what = source === 'scan' ? 'Card scan' : 'Introduction';
  await notifyDesk({
    title: `${what} · ${clientName} · from ${curator.name || 'a Patron'}`,
    message: `${clientName}${phone ? ` · ${phone}` : ''}${need ? ` · “${need.slice(0, 120)}”` : ''}. Contact the client within the hour.`,
    entityId: `INTRO-${String(intro._id).slice(-6).toUpperCase()}`,
    link: `/curators/${curator._id}#introductions`,
    curatorEmail: curator.email,
    event: 'introduction',
    email: true
  });
  if (source === 'scan') {
    notify(curator, { event: 'card_scan', ref: code, title: `${clientName} scanned your card`, text: `The desk contacts them within the hour. You are credited for their next ${rules.window} booking${rules.window === 1 ? '' : 's'}.`, link: '/agent/introductions', priority: 'medium' }).catch(() => {});
  }
  return intro;
}

/** Bookings left in the window: booked trips for this client (same phone, email or name) after the introduction. */
async function viewAll(intros) {
  if (!intros.length) return [];
  const emails = Array.from(new Set(intros.map((i) => i.curatorEmail)));
  const booked = await Booking.find({ agentEmail: { $in: emails }, isBooked: true, isCancelled: { $ne: true }, isDeleted: { $ne: true } })
    .select('agentEmail client tripId createdAt contractSignedDate')
    .lean()
    .catch(() => []);
  const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9@+]/g, '');
  const ordered = [...intros].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  return ordered
    .map((i, idx) => {
      // A rescan of the same client starts a fresh window (count only up to that rescan), unless the Patron's rule
      // was "continues": then the first window keeps running and the rescan adds none
      const same = (j) => j.curatorEmail === i.curatorEmail && ((norm(j.phone) && norm(j.phone) === norm(i.phone)) || norm(j.clientName) === norm(i.clientName));
      const continuation = i.rescanFresh === false && ordered.slice(0, idx).some(same);
      const next = ordered.slice(idx + 1).find((j) => same(j) && j.rescanFresh !== false);
      const from = new Date(i.createdAt).getTime();
      const to = continuation ? from : next ? new Date(next.createdAt).getTime() : Infinity;
      const trips = new Set(
        booked
          .filter((b) => String(b.agentEmail || '').toLowerCase() === i.curatorEmail)
          .filter((b) => {
            const at = new Date(b.contractSignedDate || b.createdAt || 0).getTime();
            if (at < from || at >= to) return false;
            const c = b.client || {};
            return (norm(i.phone) && norm(c.phone) === norm(i.phone)) || (i.email && norm(c.email) === norm(i.email)) || norm(c.fullName) === norm(i.clientName) || norm(c.companyName) === norm(i.clientName);
          })
          .map((b) => String(b.tripId || b._id))
      );
      const windowN = continuation ? 0 : i.windowBookings || 3;
      const used = Math.min(trips.size, windowN);
      return {
        id: String(i._id),
        at: i.createdAt,
        source: i.source,
        code: i.code,
        client: i.clientName,
        phone: i.phone,
        email: i.email,
        need: i.need,
        status: i.status,
        requestRef: i.requestRef,
        handledBy: i.handledBy,
        curatorId: String(i.curatorId),
        curatorName: i.curatorName,
        bookingsLeft: Math.max(0, windowN - used),
        bookingsUsed: used,
        windowBookings: windowN
      };
    })
    .sort((a, b) => new Date(b.at) - new Date(a.at));
}

module.exports = { codeFor, rotate, findByCode, create, viewAll };
